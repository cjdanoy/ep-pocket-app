package com.danoy.eepyears;

import android.annotation.SuppressLint;
import android.content.Context;
import android.media.*;
import android.media.audiofx.NoiseSuppressor;
import android.media.projection.MediaProjection;
import android.os.Build;
import java.io.File;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/** Everything live: input → effects → file and/or an output of your choice, plus playback. One instance, kept alive by RecService. */
final class Engine {
  interface Host { void changed(); void said(String s); void grabbed(String n); }
  static final Engine I = new Engine();
  volatile Host host; File dir; Context app;
  JSONObject cfg = new JSONObject();
  static volatile MediaProjection proj;

  /* ---------- live input ---------- */
  private Thread in; private volatile boolean live; private volatile int gen;
  private volatile String err = "";
  volatile boolean rec, paused, mon, waiting;                      // waiting = auto-record is armed and it's quiet
  private volatile boolean wantStop, wantRec, wantMark, wantGrab; private volatile Dsp dsp;
  private volatile float pkL, pkR; private volatile boolean clip; private volatile double gr;
  private Wav.Writer w; private File wf; private final ArrayList<Long> marks = new ArrayList<>();
  volatile long recFrames; volatile int rate = 48000, ch = 2;
  private float[] ring; private int rw; private long rn;                // the last few seconds, for "catch what just happened"
  private final float[] env = new float[2048]; private volatile int en;  // recent loudness, one per 25 ms, for the moving waveform
  volatile String routedIn = "", routedOut = "";

  synchronized String start() {
    if (live) return "ok";
    err = ""; String src = cfg.optString("src", "mic"); int r = cfg.optInt("rate", 48000), c = cfg.optInt("ch", 2);
    AudioRecord a = open(src, r, c); if (a == null && c == 2) a = open(src, r, c = 1);
    if (a == null && r != 48000) a = open(src, r = 48000, c);
    if (a == null) return err.isEmpty() ? "That input didn't open" : err;
    try { a.startRecording(); } catch (Exception e) { a.release(); return "That input didn't start"; }
    if (a.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) { a.release(); return "Another app is using that input"; }
    rate = r; ch = c; live = true; final int g = ++gen; final AudioRecord ar = a;
    int pre = cfg.optInt("pre", 10); ring = null; for (int p = pre; p > 0 && ring == null; p /= 2) try { ring = new float[p * rate * ch]; } catch (OutOfMemoryError e) { } rw = 0; rn = 0; dsp = new Dsp(rate, ch, set(cfg.optJSONObject("live")));
    in = new Thread(() -> loop(ar, g), "ears-in"); in.setPriority(Thread.MAX_PRIORITY); in.start(); RecService.sync(app); return "ok";
  }
  @SuppressLint("MissingPermission") private AudioRecord open(String src, int r, int c) {
    int mask = c == 2 ? AudioFormat.CHANNEL_IN_STEREO : AudioFormat.CHANNEL_IN_MONO;
    for (int enc : new int[] {AudioFormat.ENCODING_PCM_FLOAT, AudioFormat.ENCODING_PCM_16BIT}) try {
      int min = AudioRecord.getMinBufferSize(r, mask, enc); if (min <= 0) continue;
      AudioRecord.Builder b = new AudioRecord.Builder().setAudioFormat(new AudioFormat.Builder().setEncoding(enc).setSampleRate(r).setChannelMask(mask).build()).setBufferSizeInBytes(Math.max(min * 2, 2 * r * c * (enc == AudioFormat.ENCODING_PCM_FLOAT ? 4 : 2)));   // two full seconds, so a slow file write never costs sound
      if (src.equals("apps")) {
        if (Build.VERSION.SDK_INT < 29 || proj == null) { err = "noproj"; return null; }
        b.setAudioPlaybackCaptureConfig(new AudioPlaybackCaptureConfiguration.Builder(proj).addMatchingUsage(AudioAttributes.USAGE_MEDIA).addMatchingUsage(AudioAttributes.USAGE_GAME).addMatchingUsage(AudioAttributes.USAGE_UNKNOWN).excludeUid(android.os.Process.myUid()).build());
      } else {
        String m = cfg.optString("mode", "raw");
        b.setAudioSource(m.equals("raw") ? MediaRecorder.AudioSource.UNPROCESSED : m.equals("clean") ? MediaRecorder.AudioSource.VOICE_COMMUNICATION : MediaRecorder.AudioSource.MIC);
      }
      AudioRecord a = b.build(); if (a.getState() != AudioRecord.STATE_INITIALIZED) { a.release(); continue; }
      if (!src.equals("apps")) { AudioDeviceInfo d = dev(src, true); if (d != null) a.setPreferredDevice(d); if (cfg.optString("mode").equals("clean") && NoiseSuppressor.isAvailable()) try { NoiseSuppressor.create(a.getAudioSessionId()).setEnabled(true); } catch (Exception ignored) { } }
      return a;
    } catch (Exception e) { err = "Couldn't open it: " + e.getMessage(); }
    return null;
  }
  private void loop(AudioRecord a, int g) {
    boolean flt = a.getAudioFormat() == AudioFormat.ENCODING_PCM_FLOAT; int n = rate / 100; float[] d = new float[n * ch]; short[] s = new short[n * ch];
    AudioTrack out = null; int outOf = -1; float eMax = 0; int eN = 0; long quiet = 0; int dead = 0, tick = 0; float[] m2 = null;
    android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_URGENT_AUDIO);
    try {
      while (live && g == gen) {
        int got = flt ? a.read(d, 0, d.length, AudioRecord.READ_BLOCKING) : a.read(s, 0, s.length);
        if (got <= 0) { if (got < 0 || ++dead > 200) { say("The input went away"); break; } continue; } dead = 0;
        if (!flt) for (int i = 0; i < got; i++) d[i] = s[i] / 32768f;
        int f = got / ch; Dsp x = dsp; for (int i = 0; i < got; i++) if (Math.abs(d[i]) >= .999f) clip = true;      // clipped on the way in
        x.run(d, 0, f); gr = Math.max(gr * .9, x.grDb);
        float l = 0, r = 0; for (int i = 0; i < f; i++) { l = Math.max(l, Math.abs(d[i * ch])); r = Math.max(r, Math.abs(d[i * ch + ch - 1])); }
        pkL = Math.max(l, pkL * .93f); pkR = Math.max(r, pkR * .93f); float top = Math.max(l, r);
        eMax = Math.max(eMax, top); eN += f; if (eN >= rate / 40) { env[en % env.length] = rec && !paused ? eMax : -eMax; en++; eMax = 0; eN = 0; }
        if (++tick % 100 == 1) { AudioDeviceInfo rd = a.getRoutedDevice(); routedIn = rd == null ? "" : label(rd); }
        /* auto-record: starts on sound (keeping the seconds before it) and stops after it has been quiet for a while */
        boolean auto = cfg.optBoolean("auto") && (waiting || rec); double th = Dsp.db(cfg.optDouble("autoDb", -35)); quiet = top >= th ? 0 : quiet + f;
        if (waiting && top >= th) { waiting = false; wantRec = true; }
        if (wantRec) { wantRec = false; begin(); }
        if (rec) {
          if (!paused) { w.write(d, 0, f); recFrames = w.frames; }
          if (wantMark) { wantMark = false; synchronized (marks) { marks.add(w.frames); } changed(); }
          boolean part = !wantStop && (w.bytes() > 3_900_000_000L || cfg.optInt("split") > 0 && w.frames >= cfg.optInt("split") * 60L * rate), hush = auto && !paused && quiet > cfg.optInt("autoSec", 4) * (long) rate;
          if (wantStop || part || hush) { wantStop = false; end(); if (part) begin(); else if (hush) waiting = true; changed(); }
          if (w != null && tick % 500 == 0 && dir.getUsableSpace() < 60_000_000L) { end(); say("Storage is full: the recording was saved and stopped"); }
        } else { wantMark = wantStop = false; }
        if (ring != null && (!rec || paused)) { for (int i = 0; i < got; i++) { ring[rw] = d[i]; rw = rw + 1 == ring.length ? 0 : rw + 1; } rn = Math.min(ring.length, rn + got); }
        if (wantGrab) { wantGrab = false; if (ring != null && rn > rate * ch / 10) { float[] c = new float[(int) rn]; int st = (int) ((rw - rn + ring.length) % ring.length), k = Math.min(c.length, ring.length - st); System.arraycopy(ring, st, c, 0, k); System.arraycopy(ring, 0, c, k, c.length - k); keep(c, rate, ch); } else say("Nothing heard yet"); }
        /* send it on, live */
        if (mon) {
          int id = cfg.optString("out", "").hashCode();
          if (out == null || outOf != id) { close(out); out = track(rate, 2, true); outOf = id; m2 = new float[n * 2]; if (out == null) { mon = false; say("That output didn't open"); changed(); } }
          if (out != null) { for (int i = 0; i < f; i++) { m2[i * 2] = d[i * ch]; m2[i * 2 + 1] = d[i * ch + ch - 1]; } out.write(m2, 0, f * 2, AudioTrack.WRITE_NON_BLOCKING); if (tick % 100 == 50) { AudioDeviceInfo o = out.getRoutedDevice(); routedOut = o == null ? "" : label(o); } }
        } else if (out != null) { close(out); out = null; routedOut = ""; }
      }
    } catch (Exception e) { say("Recording stopped: " + e.getMessage()); }
    finally {
      if (rec) try { end(); } catch (Exception ignored) { }
      try { a.stop(); } catch (Exception ignored) { } a.release(); close(out);
      if (g == gen) { boolean retry = live && always(); live = false; waiting = false; mon = false; pkL = pkR = 0; if (retry) again(g, 0); } changed();
    }
  }
  /** Always listening, and the input dropped out (unplugged, or another app grabbed it): try again for a while. */
  private void again(int g, int n) { if (n > 20) return; Thread t = new Thread(() -> { try { Thread.sleep(3000); } catch (InterruptedException e) { return; } if (g == gen && !live && always() && !start().equals("ok")) again(g, n + 1); }, "ears-retry"); t.setDaemon(true); t.start(); }
  /** Always listening: the input stays open off screen. What it hears lives in "ring", in memory, and nowhere else until it is grabbed. */
  boolean always() { return cfg.optBoolean("always"); }
  /** Save the last seconds as a clip and carry on listening. */
  String grab() { if (rec) return "It's already recording"; if (!live) return "Not listening right now"; if (ring == null) return "Turn on the memory first"; wantGrab = true; return "ok"; }
  private void keep(float[] c, int r, int k) {
    new Thread(() -> {
      try {
        String t = "Heard " + new SimpleDateFormat("yyyy-MM-dd HH.mm.ss", Locale.US).format(new Date()); File f = new File(dir, t + ".wav"); for (int i = 2; f.exists(); i++) f = new File(dir, t + " " + i + ".wav");
        Wav.Writer o = new Wav.Writer(f, r, k, cfg.optInt("bits", 24)); boolean ok = false; try { for (int i = 0; i < c.length / k; i += 4096) o.write(c, i * k, Math.min(4096, c.length / k - i)); ok = true; } finally { o.close(null); if (!ok) f.delete(); }
        last = f.getName(); Host h = host; if (h != null) h.grabbed(last); changed();
      } catch (Exception e) { say("Couldn't save it: " + e.getMessage()); }
    }, "ears-grab").start();
  }
  private void begin() throws java.io.IOException {
    String t = new SimpleDateFormat("yyyy-MM-dd HH.mm.ss", Locale.US).format(new Date()); File f = new File(dir, t + ".wav"); for (int i = 2; f.exists(); i++) f = new File(dir, t + " " + i + ".wav");
    w = new Wav.Writer(f, rate, ch, cfg.optInt("bits", 24)); wf = f; synchronized (marks) { marks.clear(); }
    if (ring != null && rn > 0) { int st = (int) ((rw - rn + ring.length) % ring.length), a = (int) Math.min(rn, ring.length - st); w.write(ring, st, a / ch); if (rn > a) w.write(ring, 0, (int) (rn - a) / ch); rn = 0; rw = 0; }
    recFrames = w.frames; paused = false; rec = true; changed();
  }
  private void end() throws java.io.IOException { long[] m; synchronized (marks) { m = new long[marks.size()]; for (int i = 0; i < m.length; i++) m[i] = marks.get(i); } rec = paused = false; Wav.Writer x = w; w = null; if (x != null) x.close(m); last = wf == null ? "" : wf.getName(); }
  volatile String last = "";

  String record() { if (rec) return "ok"; String r = start(); if (!r.equals("ok")) return r; if (cfg.optBoolean("auto") && !waiting) waiting = true; else { waiting = false; wantRec = true; } changed(); return "ok"; }
  void stopRec() { waiting = false; if (rec) wantStop = true; changed(); }
  void pause() { if (rec) { paused = !paused; changed(); } }
  void mark() { if (rec) wantMark = true; }
  String monitor(boolean on) { if (on) { String r = start(); if (!r.equals("ok")) return r; } mon = on; changed(); return "ok"; }
  /** Let go of the input. Never while recording. */
  void idle() { if (rec) return; Thread t = in; live = false; gen++; waiting = mon = false; pkL = pkR = 0; if (t != null && t != Thread.currentThread()) try { t.join(600); } catch (InterruptedException ignored) { } in = null; changed(); }
  /** The input, format or pre-record length changed: reopen with the new settings. */
  String again() { if (rec) return "Stop recording first"; boolean on = live, m = mon; idle(); if (!on) return "ok"; String r = start(); if (r.equals("ok") && m) mon = true; return r; }
  void retune() { if (live) dsp = new Dsp(rate, ch, set(cfg.optJSONObject("live"))); }
  /** Android took back the permission to hear other apps (locking the phone can do that): save what there is. */
  void lost() { boolean r = rec; live = false; if (r) say("Android ended the capture, so the recording was saved and stopped"); }
  boolean isLive() { return live; } boolean busy() { return rec || waiting || mon; }

  /* ---------- outputs and inputs ---------- */
  AudioTrack track(int r, int c, boolean low) {
    int mask = c == 2 ? AudioFormat.CHANNEL_OUT_STEREO : AudioFormat.CHANNEL_OUT_MONO;
    try {
      int min = AudioTrack.getMinBufferSize(r, mask, AudioFormat.ENCODING_PCM_FLOAT);
      AudioTrack t = new AudioTrack.Builder().setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
          .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setSampleRate(r).setChannelMask(mask).build()).setBufferSizeInBytes(low ? Math.max(min, r / 25 * c * 4) : Math.max(min * 2, r / 6 * c * 4))
          .setTransferMode(AudioTrack.MODE_STREAM).setPerformanceMode(low ? AudioTrack.PERFORMANCE_MODE_LOW_LATENCY : AudioTrack.PERFORMANCE_MODE_NONE).build();
      AudioDeviceInfo d = dev(cfg.optString("out", ""), false); if (d != null) t.setPreferredDevice(d); t.play(); return t;
    } catch (Exception e) { return null; }
  }
  private static void close(AudioTrack t) { if (t != null) { try { t.pause(); t.flush(); t.stop(); } catch (Exception ignored) { } t.release(); } }
  /** Devices are remembered by kind and name, so "K.O. II" is still the K.O. II after re-plugging. */
  static String key(AudioDeviceInfo d) { return d.getType() + "|" + d.getProductName() + (d.getType() == AudioDeviceInfo.TYPE_BUILTIN_MIC ? "|" + d.getAddress() : ""); }
  static boolean ep(AudioDeviceInfo d) { return usb(d) && String.valueOf(d.getProductName()).matches("(?i).*(EP.?(133|40|1320)|K\\.?O\\.?.?II).*"); }
  static boolean usb(AudioDeviceInfo d) { int t = d.getType(); return t == AudioDeviceInfo.TYPE_USB_DEVICE || t == AudioDeviceInfo.TYPE_USB_HEADSET || t == AudioDeviceInfo.TYPE_USB_ACCESSORY; }
  static String label(AudioDeviceInfo d) {
    int t = d.getType(); String n = String.valueOf(d.getProductName()).replaceFirst("(?i)^usb[- ]audio ?[-–] ?", "");
    if (ep(d)) return "K.O. II"; if (usb(d)) return n;
    if (t == AudioDeviceInfo.TYPE_BUILTIN_MIC) { String a = d.getAddress(); return "back".equals(a) ? "Back mic" : "Built-in mic"; }
    if (t == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) return "Speaker"; if (t == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) return "Earpiece";
    if (t == AudioDeviceInfo.TYPE_WIRED_HEADSET || t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES) return "Headphones"; return n;
  }
  AudioDeviceInfo dev(String k, boolean input) { if (k.isEmpty() || k.equals("mic")) return null; for (AudioDeviceInfo d : app.getSystemService(AudioManager.class).getDevices(input ? AudioManager.GET_DEVICES_INPUTS : AudioManager.GET_DEVICES_OUTPUTS)) if (key(d).equals(k)) return d; return null; }
  JSONObject devices() {
    try {
      JSONObject o = new JSONObject();
      for (int k = 0; k < 2; k++) {
        JSONArray a = new JSONArray(); java.util.HashSet<String> seen = new java.util.HashSet<>();
        for (AudioDeviceInfo d : app.getSystemService(AudioManager.class).getDevices(k == 0 ? AudioManager.GET_DEVICES_INPUTS : AudioManager.GET_DEVICES_OUTPUTS)) {
          int t = d.getType(); if (t == AudioDeviceInfo.TYPE_TELEPHONY || t == AudioDeviceInfo.TYPE_FM_TUNER || t == AudioDeviceInfo.TYPE_REMOTE_SUBMIX || t == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE || t == 24 || t == 28 || t == 25 || k == 1 && t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) continue;     // 24 safe speaker, 28 echo reference
          if (seen.add(key(d))) a.put(new JSONObject().put("k", key(d)).put("n", label(d)).put("ep", ep(d)).put("spk", t == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER).put("mic", t == AudioDeviceInfo.TYPE_BUILTIN_MIC));
        }
        o.put(k == 0 ? "in" : "out", a);
      }
      return o.put("proj", proj != null);
    } catch (Exception e) { return new JSONObject(); }
  }

  /* ---------- holding the K.O. II open ----------
     The K.O. II only takes sound from the R1 while something is reading its USB input. This reads it (and throws it away),
     from a service, so Suno, Spotify or anything else can play into it with Eepy Ears in the background. */
  volatile boolean holding; private Thread hold;
  synchronized void hold(boolean on) {
    if (!on) { holding = false; Thread t = hold; hold = null; if (t != null) try { t.join(400); } catch (InterruptedException ignored) { } RecService.sync(app); return; }
    if (hold != null) return; holding = true;
    hold = new Thread(() -> {
      while (holding) {
        AudioDeviceInfo d = null; for (AudioDeviceInfo x : app.getSystemService(AudioManager.class).getDevices(AudioManager.GET_DEVICES_INPUTS)) if (ep(x)) d = x;
        AudioRecord a = null;
        if (d != null && !(live && routedIn.equals("K.O. II"))) a = drain(d);
        if (a == null) { if (!kept()) RecService.sync(app); epOpen = d != null && live && routedIn.equals("K.O. II"); try { Thread.sleep(1500); } catch (InterruptedException e) { return; } continue; }
        try { short[] b = new short[1920]; a.startRecording(); epOpen = true; RecService.sync(app); while (holding && a.read(b, 0, b.length) > 0) { } } catch (Exception ignored) { } finally { epOpen = false; epAt = android.os.SystemClock.elapsedRealtime(); try { a.stop(); } catch (Exception ignored) { } a.release(); }
        try { Thread.sleep(500); } catch (InterruptedException e) { return; }
      }
      epOpen = false;
    }, "ears-ep"); hold.setDaemon(true); hold.start(); RecService.sync(app);
  }
  volatile boolean epOpen; private volatile long epAt = -1_000_000;
  /** True while the K.O. II is really being kept open, and for a minute after it goes, in case it is being re-plugged. */
  boolean kept() { return holding && (epOpen || android.os.SystemClock.elapsedRealtime() - epAt < 60_000); }
  @SuppressLint("MissingPermission") private static AudioRecord drain(AudioDeviceInfo d) {
    for (int m : new int[] {AudioFormat.CHANNEL_IN_STEREO, AudioFormat.CHANNEL_IN_MONO}) try { AudioRecord a = new AudioRecord.Builder().setAudioSource(MediaRecorder.AudioSource.UNPROCESSED).setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(48000).setChannelMask(m).build()).setBufferSizeInBytes(38400).build(); if (a.getState() == AudioRecord.STATE_INITIALIZED) { a.setPreferredDevice(d); return a; } a.release(); } catch (Exception ignored) { }
    return null;
  }

  /* ---------- playback ---------- */
  private volatile int pgen; volatile String playing = ""; volatile long ppos; private volatile Dsp.Set pfx; private volatile boolean pnew; volatile boolean loop; private volatile long seek = -1;
  void play(File f, long a, long b, boolean lp, Dsp.Set fx) { play(f, a, b, lp, fx, false); }
  void play(File f, long a, long b, boolean lp, Dsp.Set fx, boolean pad) {
    final int g = ++pgen; loop = lp; pfx = fx; pnew = false; seek = -1; playing = f.getName(); ppos = a;
    Thread t = new Thread(() -> {
      Wav.Reader r = null; AudioTrack o = null;
      try {
        r = new Wav.Reader(f); long end = b > a ? Math.min(b, r.frames) : r.frames, p = Math.min(a, r.frames); int c = Math.min(2, r.ch), n = r.rate / (pad ? 200 : 50); float[] d = new float[n * r.ch], q = new float[n * c];
        o = track(r.rate, c, pad); if (o == null) { say("That output didn't open"); return; } Dsp x = pfx == null ? null : new Dsp(r.rate, c, pfx); long wrote = 0, base = p; int tail = x != null && pfx.rev > 0 ? 75 : 0;
        while (g == pgen) {
          if (seek >= 0) { p = Math.min(seek, end); seek = -1; o.pause(); o.flush(); o.play(); }
          if (pnew) { pnew = false; x = pfx == null ? null : new Dsp(r.rate, c, pfx); }
          int k = p < end ? r.read(p, d, 0, (int) Math.min(n, end - p)) : 0;
          if (k == 0) { if (loop) { p = a; continue; } if (tail-- <= 0) break; java.util.Arrays.fill(d, 0); k = n; } else p += k;
          for (int i = 0; i < k; i++) for (int j = 0; j < c; j++) q[i * c + j] = d[i * r.ch + j];
          if (x != null) x.run(q, 0, k); if (o.write(q, 0, k * c, AudioTrack.WRITE_BLOCKING) < 0) break;
          ppos = Math.max(a, p - o.getBufferSizeInFrames());
        }
        if (g == pgen) { o.stop(); Thread.sleep(200); }
      } catch (Exception e) { say("Couldn't play it: " + e.getMessage()); }
      finally { if (r != null) r.close(); if (o != null) { try { o.pause(); o.flush(); } catch (Exception ignored) { } o.release(); } if (g == pgen) { playing = ""; changed(); } }
    }, "ears-play"); t.start(); RecService.sync(app); changed();
  }
  void playFx(Dsp.Set s) { pfx = s; pnew = true; }
  void seekTo(long p) { seek = p; ppos = p; }
  void stopPlay() { pgen++; playing = ""; changed(); }

  /* ---------- what the screen needs, many times a second ---------- */
  private int sent;
  String state() {
    try {
      JSONObject o = new JSONObject().put("live", live).put("rec", rec).put("paused", paused).put("wait", waiting).put("mon", mon).put("l", pkL).put("r", pkR).put("clip", clip).put("gr", gr).put("t", rec ? recFrames / (double) rate : 0).put("rate", rate).put("ch", ch)
          .put("marks", marks.size()).put("play", playing).put("pos", ppos).put("in", routedIn).put("out", routedOut).put("hold", holding).put("ep", epOpen).put("preS", ring == null ? 0 : rn / (double) (rate * ch)).put("free", dir == null ? 0 : dir.getUsableSpace());
      int e = en, from = Math.max(sent, e - 400); JSONArray a = new JSONArray(); for (int i = from; i < e; i++) a.put(Math.round(env[i % env.length] * 1000) / 1000.0); sent = e; clip = false; return o.put("env", a).toString();
    } catch (Exception x) { return "{}"; }
  }
  static Dsp.Set set(JSONObject j) {
    Dsp.Set s = new Dsp.Set(); if (j == null) return s; s.gain = j.optDouble("gain", 0); s.hp = j.optDouble("hp", 0); s.hum = j.optDouble("hum", 0); s.gate = j.optDouble("gate", -90); s.lo = j.optDouble("lo", 0); s.mid = j.optDouble("mid", 0); s.midF = j.optDouble("midF", 1500); s.hi = j.optDouble("hi", 0);
    s.thr = j.optDouble("thr", 0); s.ratio = Math.max(1, j.optDouble("ratio", 1)); s.mk = j.optDouble("mk", 0); s.rev = j.optDouble("rev", 0); s.revSize = j.optDouble("size", .6); s.lim = j.optBoolean("lim", false); return s;
  }
  private void changed() { Host h = host; if (h != null) h.changed(); if (app != null) RecService.sync(app); }
  private void say(String s) { Host h = host; if (h != null) h.said(s); }
}

package com.danoy.eppocket;

import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.os.Process;
import java.io.File;
import java.io.RandomAccessFile;
import org.json.JSONObject;

/** Ableton Link Audio receiver: up to 4 channels at once, each on its own track with volume, pan, mono, EQ, compressor,
 *  saturation, delay and reverb, mixed to one live monitor. Each track can be recorded (dry) at the same time.
 *  The native part is only in builds that include liblinkaudio.so. */
public class LinkAudioBridge {
  static final boolean AVAILABLE;
  static {
    boolean ok;
    try { System.loadLibrary("linkaudio"); ok = true; } catch (Throwable t) { ok = false; }
    AVAILABLE = ok;
  }
  static final int SLOTS = 4;
  static native boolean nStart(String name);
  static native void nStop();
  static native String nChannels();
  static native int nPeers();
  static native boolean nListen(int slot, String id);
  static native void nWait(int ms);
  static native int nRead(int slot, short[] buf);
  static native int nRate(int slot);
  static native double nTempo();
  static native int nBuffered(int slot);
  static native double[] nClock(double q);
  static native void nSetTempo(double bpm);
  static native void nPlay(boolean play, double q);
  static native void nStartStopSync(boolean on);

  interface Listener { void onLevel(String peaksJson, int rate, double tempo); void onRecDone(int slot, String name, String err); }

  /* ---------------- per-track effects ---------------- */
  static final class Biquad {
    double b0 = 1, b1, b2, a1, a2, z1L, z2L, z1R, z2R;
    void set(String type, double f, double gainDb, double q, double sr) {
      double A = Math.pow(10, gainDb / 40), w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * q);
      double B0, B1, B2, A0, A1, A2;
      if ("low".equals(type)) { double s2 = 2 * Math.sqrt(A) * al;
        B0 = A * ((A + 1) - (A - 1) * cs + s2); B1 = 2 * A * ((A - 1) - (A + 1) * cs); B2 = A * ((A + 1) - (A - 1) * cs - s2);
        A0 = (A + 1) + (A - 1) * cs + s2; A1 = -2 * ((A - 1) + (A + 1) * cs); A2 = (A + 1) + (A - 1) * cs - s2; }
      else if ("high".equals(type)) { double s2 = 2 * Math.sqrt(A) * al;
        B0 = A * ((A + 1) + (A - 1) * cs + s2); B1 = -2 * A * ((A - 1) + (A + 1) * cs); B2 = A * ((A + 1) + (A - 1) * cs - s2);
        A0 = (A + 1) - (A - 1) * cs + s2; A1 = 2 * ((A - 1) - (A + 1) * cs); A2 = (A + 1) - (A - 1) * cs - s2; }
      else { B0 = 1 + al * A; B1 = -2 * cs; B2 = 1 - al * A; A0 = 1 + al / A; A1 = -2 * cs; A2 = 1 - al / A; }
      b0 = B0 / A0; b1 = B1 / A0; b2 = B2 / A0; a1 = A1 / A0; a2 = A2 / A0;
    }
    double L(double x) { double y = b0 * x + z1L; z1L = b1 * x - a1 * y + z2L; z2L = b2 * x - a2 * y; return y; }
    double R(double x) { double y = b0 * x + z1R; z1R = b1 * x - a1 * y + z2R; z2R = b2 * x - a2 * y; return y; }
  }
  static final class Comb { final float[] b; int i; float st; Comb(int n) { b = new float[n]; }
    float run(float x, float fb, float damp) { float y = b[i]; st = y * (1 - damp) + st * damp; b[i] = x + st * fb; if (++i >= b.length) i = 0; return y; } }
  static final class AllPass { final float[] b; int i; AllPass(int n) { b = new float[n]; }
    float run(float x) { float y = b[i]; b[i] = x + y * 0.5f; if (++i >= b.length) i = 0; return y - x; } }

  static final class Track {
    volatile boolean on, mute, solo, monitor = true;
    volatile double vol = 0.8, pan = 0; volatile boolean mono;
    volatile double lo, mid, hi;                     // EQ dB
    volatile double comp;                            // 0..1 amount
    volatile double sat;                             // 0..1 drive
    volatile double dly, dlyTime = 0.375, dlyFb = 0.35;   // mix, seconds, feedback
    volatile double rev, revSize = 0.6;              // mix, size
    volatile boolean dirty = true;
    final Biquad eqL = new Biquad(), eqM = new Biquad(), eqH = new Biquad();
    double env = 0;
    float[] dl = new float[48000 * 2 * 2]; int dw;
    Comb[] cL, cR; AllPass[] aL, aR; double builtSize = -1;
    // queue of incoming frames (stereo float)
    float[] q = new float[48000 * 2]; int qn;        // up to 0.5 s
    int peak; long lastData;
    RandomAccessFile rec; File recFile; long recBytes; int recRate;

    void build(int sr) {
      eqL.set("low", 200, lo, 0.7, sr); eqM.set("peak", 1000, mid, 0.9, sr); eqH.set("high", 5000, hi, 0.7, sr);
      if (revSize != builtSize) {
        double sz = 0.6 + revSize * 0.8; int[] cl = {1116, 1188, 1277, 1356}; int[] al = {556, 441};
        cL = new Comb[4]; cR = new Comb[4]; aL = new AllPass[2]; aR = new AllPass[2];
        for (int i = 0; i < 4; i++) { cL[i] = new Comb((int) (cl[i] * sz * sr / 44100)); cR[i] = new Comb((int) ((cl[i] + 23) * sz * sr / 44100)); }
        for (int i = 0; i < 2; i++) { aL[i] = new AllPass((int) (al[i] * sr / 44100)); aR[i] = new AllPass((int) ((al[i] + 23) * sr / 44100)); }
        builtSize = revSize;
      }
      dirty = false;
    }
    /** process n frames from buf (interleaved stereo float) in place */
    void process(float[] b, int n, int sr) {
      if (dirty) build(sr);
      boolean eq = lo != 0 || mid != 0 || hi != 0;
      double thr = 1 - comp * 0.85, ratio = 1 + comp * 7, att = Math.exp(-1 / (0.003 * sr)), rel = Math.exp(-1 / (0.12 * sr)), make = 1 + comp * 1.2;
      double drive = 1 + sat * 12, satN = Math.tanh(drive);
      int dlen = Math.max(1, Math.min(dl.length / 2 - 1, (int) (dlyTime * sr)));
      double pl = Math.cos((pan + 1) * Math.PI / 4) * Math.sqrt(2), pr = Math.sin((pan + 1) * Math.PI / 4) * Math.sqrt(2);
      for (int i = 0; i < n; i++) {
        double l = b[2 * i], r = b[2 * i + 1];
        if (mono) { double m = (l + r) * 0.5; l = m; r = m; }
        if (eq) { l = eqH.L(eqM.L(eqL.L(l))); r = eqH.R(eqM.R(eqL.R(r))); }
        if (comp > 0) {
          double lvl = Math.max(Math.abs(l), Math.abs(r));
          env = lvl > env ? att * env + (1 - att) * lvl : rel * env + (1 - rel) * lvl;
          double g = env > thr ? Math.pow(env / thr, 1 / ratio - 1) : 1; g *= make; l *= g; r *= g;
        }
        if (sat > 0) { l = Math.tanh(l * drive) / satN; r = Math.tanh(r * drive) / satN; }
        if (dly > 0) {
          int rd = (dw - dlen * 2 + dl.length) % dl.length;
          double dL = dl[rd], dR = dl[rd + 1];
          dl[dw] = (float) (l + dR * dlyFb); dl[dw + 1] = (float) (r + dL * dlyFb);      // ping-pong
          dw = (dw + 2) % dl.length; l += dL * dly; r += dR * dly;
        }
        if (rev > 0) {
          float in = (float) ((l + r) * 0.015), wl = 0, wr = 0; float fb = (float) (0.7 + revSize * 0.26);
          for (int c = 0; c < 4; c++) { wl += cL[c].run(in, fb, 0.3f); wr += cR[c].run(in, fb, 0.3f); }
          for (int c = 0; c < 2; c++) { wl = aL[c].run(wl); wr = aR[c].run(wr); }
          l += wl * rev * 3; r += wr * rev * 3;
        }
        b[2 * i] = (float) (l * vol * pl); b[2 * i + 1] = (float) (r * vol * pr);
      }
    }
    void set(JSONObject o) {
      if (o.has("vol")) vol = o.optDouble("vol", vol); if (o.has("pan")) pan = o.optDouble("pan", pan);
      if (o.has("mono")) mono = o.optBoolean("mono"); if (o.has("mute")) mute = o.optBoolean("mute"); if (o.has("solo")) solo = o.optBoolean("solo");
      if (o.has("monitor")) monitor = o.optBoolean("monitor");
      if (o.has("lo")) lo = o.optDouble("lo"); if (o.has("mid")) mid = o.optDouble("mid"); if (o.has("hi")) hi = o.optDouble("hi");
      if (o.has("comp")) comp = o.optDouble("comp"); if (o.has("sat")) sat = o.optDouble("sat");
      if (o.has("dly")) dly = o.optDouble("dly"); if (o.has("dlyTime")) dlyTime = o.optDouble("dlyTime"); if (o.has("dlyFb")) dlyFb = o.optDouble("dlyFb");
      if (o.has("rev")) rev = o.optDouble("rev"); if (o.has("revSize")) revSize = o.optDouble("revSize");
      dirty = true;
    }
  }

  final Track[] tracks = new Track[SLOTS];
  private Thread pump;
  private volatile boolean running, monitor = true;
  private volatile float master = 1f;      // follows the R1 volume (the pinned output isn't on the media volume)
  void setMaster(float g) { master = Math.max(0f, Math.min(1f, g)); }
  private volatile android.media.AudioDeviceInfo outDev, out2Dev; private volatile boolean outChanged;
  private final Listener l;
  LinkAudioBridge(Listener l) { this.l = l; for (int i = 0; i < SLOTS; i++) tracks[i] = new Track(); }

  boolean start(String name) {
    if (!AVAILABLE) return false;
    if (!nStart(name)) return false;
    if (pump == null) { running = true; pump = new Thread(this::loop, "link-audio"); pump.start(); }
    return true;
  }
  void stop() {
    running = false;
    Thread t = pump; pump = null;
    if (t != null) try { t.join(500); } catch (InterruptedException ignored) {}
    for (int i = 0; i < SLOTS; i++) { stopRec(i); tracks[i].on = false; }
    if (AVAILABLE) nStop();
  }
  void setMonitor(boolean on) { monitor = on; }
  void setOut(android.media.AudioDeviceInfo d) { setOut(d, null); }
  /** main output + an optional second copy (e.g. the K.O. II over USB and the R1 speaker at once) */
  void setOut(android.media.AudioDeviceInfo d, android.media.AudioDeviceInfo d2) { outDev = d; out2Dev = d2; outChanged = true; }
  boolean listen(int slot, String id) {
    if (slot < 0 || slot >= SLOTS) return false;
    Track t = tracks[slot];
    boolean ok = id != null && !id.isEmpty() && nListen(slot, id);
    if (!ok) nListen(slot, "");
    synchronized (t) { t.qn = 0; }
    t.on = ok; return ok;
  }
  void setFx(int slot, String json) { try { if (slot >= 0 && slot < SLOTS) tracks[slot].set(new JSONObject(json)); } catch (Exception ignored) {} }

  synchronized boolean startRec(int slot, File f) {
    Track t = tracks[slot];
    if (t.rec != null) return false;
    try { RandomAccessFile r = new RandomAccessFile(f, "rw"); r.setLength(0); Clips.header(r, 0, 48000, 2); t.recBytes = 0; t.recRate = 0; t.recFile = f; t.rec = r; return true; }
    catch (Exception e) { return false; }
  }
  synchronized String stopRec(int slot) {
    Track t = tracks[slot];
    RandomAccessFile r = t.rec; t.rec = null; if (r == null) return null;
    String name = t.recFile.getName();
    try { Clips.header(r, t.recBytes, t.recRate > 0 ? t.recRate : 48000, 2); r.close(); } catch (Exception ignored) {}
    if (t.recBytes == 0) { t.recFile.delete(); return null; }
    return name;
  }
  /* old single-channel API: slot 0 */
  boolean startRec(File f) { return startRec(0, f); }
  String stopRec() { return stopRec(0); }

  /** A track pinned to one output. On the R1, Android only honours the pin (e.g. to the K.O. II over USB) for a non-media
   *  stream, the same way EP Pocket's own USB copy reaches the EP, so pinned tracks use that kind; unpinned ones stay media. */
  private static AudioTrack makeTrack(int rate, android.media.AudioDeviceInfo dev) {
    int min = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_16BIT);
    AudioTrack t = new AudioTrack.Builder()
        .setAudioAttributes(new AudioAttributes.Builder().setUsage(dev != null ? AudioAttributes.USAGE_ASSISTANCE_SONIFICATION : AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
        .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build())
        .setBufferSizeInBytes(Math.max(min * 2, rate / 10 * 4)).setTransferMode(AudioTrack.MODE_STREAM).build();
    if (dev != null) try { t.setPreferredDevice(dev); } catch (Exception ignored) {}
    t.play();
    return t;
  }
  private void loop() {
    Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO);
    short[] in = new short[4096];
    final int B = 256;
    float[] mix = new float[B * 2], tb = new float[B * 2]; short[] outS = new short[B * 2];
    AudioTrack track = null, track2 = null; int trackRate = 0; long lastLvl = 0;
    while (running) {
      boolean any = false; int rate = 0;
      for (int s = 0; s < SLOTS; s++) {
        Track t = tracks[s]; if (!t.on) continue;
        int fr = nRead(s, in); int r = nRate(s); if (r > 0 && rate == 0) rate = r;
        if (fr <= 0) continue;
        any = true; t.lastData = System.currentTimeMillis();
        synchronized (this) {
          if (t.rec != null) {
            try { if (t.recRate == 0) t.recRate = r; byte[] bb = new byte[fr * 4]; for (int i = 0; i < fr * 2; i++) { bb[2 * i] = (byte) in[i]; bb[2 * i + 1] = (byte) (in[i] >> 8); } t.rec.write(bb); t.recBytes += bb.length; }
            catch (Exception e) { l.onRecDone(s, stopRec(s), "Writing failed"); }
          }
        }
        synchronized (t) {
          int room = t.q.length / 2 - t.qn; if (fr > room) { int drop = fr - room; System.arraycopy(t.q, drop * 2, t.q, 0, (t.qn - drop) * 2); t.qn -= drop; }
          for (int i = 0; i < fr * 2; i++) { t.q[t.qn * 2 + i] = in[i] / 32768f; int a = Math.abs(in[i]); if (a > t.peak) t.peak = a; }
          t.qn += fr;
        }
      }
      if (rate <= 0) { nWait(20); continue; }
      if (track == null || rate != trackRate) {
        if (track != null) track.release();
        if (track2 != null) { track2.release(); track2 = null; }
        trackRate = rate;
        track = null; outChanged = true;
      }
      if (outChanged) {
        outChanged = false;
        if (track != null) { try { track.stop(); } catch (Exception ignored) {} track.release(); }
        if (track2 != null) { try { track2.stop(); } catch (Exception ignored) {} track2.release(); track2 = null; }
        track = makeTrack(rate, outDev);
        if (out2Dev != null) track2 = makeTrack(rate, out2Dev);
      }
      // mix blocks while every live track has a block ready (a track that stalls for 60 ms is skipped, not waited on)
      long now = System.currentTimeMillis();
      boolean soloOn = false; for (Track t : tracks) if (t.on && t.solo) soloOn = true;
      while (true) {
        boolean ready = false, wait = false;
        for (Track t : tracks) { if (!t.on) continue; if (t.qn >= B) ready = true; else if (now - t.lastData < 60) wait = true; }
        if (!ready || wait) break;
        java.util.Arrays.fill(mix, 0);
        for (Track t : tracks) {
          if (!t.on) continue;
          synchronized (t) {
            int n = Math.min(B, t.qn);
            System.arraycopy(t.q, 0, tb, 0, n * 2); if (n < B) java.util.Arrays.fill(tb, n * 2, B * 2, 0);
            System.arraycopy(t.q, n * 2, t.q, 0, (t.qn - n) * 2); t.qn -= n;
          }
          t.process(tb, B, rate);
          if (t.mute || !t.monitor || (soloOn && !t.solo)) continue;
          for (int i = 0; i < B * 2; i++) mix[i] += tb[i];
        }
        final float mg = master;
        for (int i = 0; i < B * 2; i++) { float v = mix[i] * mg; v = v > 1 ? 1 : v < -1 ? -1 : v; outS[i] = (short) (v * 32767); }
        if (monitor && track != null) { track.write(outS, 0, B * 2); if (track2 != null) track2.write(outS, 0, B * 2, AudioTrack.WRITE_NON_BLOCKING); }
      }
      if (!any) nWait(10);
      if (now - lastLvl > 150) {
        StringBuilder sb = new StringBuilder("[");
        for (int s = 0; s < SLOTS; s++) { if (s > 0) sb.append(','); sb.append(tracks[s].on ? tracks[s].peak : -1); tracks[s].peak = 0; }
        l.onLevel(sb.append(']').toString(), rate, nTempo()); lastLvl = now;
      }
    }
    if (track != null) { try { track.stop(); } catch (Exception ignored) {} track.release(); }
    if (track2 != null) { try { track2.stop(); } catch (Exception ignored) {} track2.release(); }
  }
}

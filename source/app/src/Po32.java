package com.danoy.eppocket;

import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioTrack;
import org.json.JSONArray;
import org.json.JSONObject;

/** PO-32 Tonic: builds a transfer (drum sounds, patterns, tempo) with libpo32 and plays the transfer tone out, either
 *  into the K.O. II over USB (EP out → Tonic line in) or out of the R1 speaker (Tonic mic). Also previews a drum sound. */
class Po32 {
  static final boolean AVAILABLE;
  static {
    boolean ok;
    try { System.loadLibrary("po32"); ok = true; } catch (Throwable t) { ok = false; }
    AVAILABLE = ok;
  }
  static final int RATE = 44100, P = 21;
  static native float[] nTransfer(int[] slots, float[] left, float[] right, int[] pitch, int[] morph, int[] pats, int[] steps, int[] acc, int tempo, int swing12, boolean sendState);
  static native float[] nRender(float[] params, int vel, float seconds);
  static native float[] nParseMtdrum(String text);

  interface Listener { void progress(double sec, double total); void done(String err); void route(String where); }
  private volatile AudioTrack playing;
  private volatile java.util.concurrent.atomic.AtomicBoolean cancelNow;

  /** Build from JSON and return the tone (or null). */
  static float[] build(String json) throws Exception {
    JSONObject o = new JSONObject(json);
    JSONArray snd = o.optJSONArray("sounds"), pts = o.optJSONArray("patterns");
    int n = snd == null ? 0 : snd.length(), m = pts == null ? 0 : pts.length();
    int[] slots = new int[n], pitch = new int[n], morph = new int[n];
    float[] L = new float[n * P], R = new float[n * P];
    for (int i = 0; i < n; i++) {
      JSONObject s = snd.getJSONObject(i);
      slots[i] = s.getInt("slot");
      JSONArray l = s.getJSONArray("L"), r = s.optJSONArray("R");
      for (int k = 0; k < P; k++) { L[i * P + k] = (float) l.getDouble(k); R[i * P + k] = (float) (r != null ? r.getDouble(k) : l.getDouble(k)); }
      pitch[i] = s.optInt("pitch", -1); morph[i] = s.optInt("morph", -1);
    }
    int[] pats = new int[m], steps = new int[m * 64], acc = new int[m * 16];
    for (int j = 0; j < m; j++) {
      JSONObject p = pts.getJSONObject(j);
      pats[j] = p.getInt("n");
      JSONArray lanes = p.getJSONArray("lanes");                  // 4 lanes x 16 steps of instrument numbers (0 = none)
      for (int ln = 0; ln < 4 && ln < lanes.length(); ln++) { JSONArray st = lanes.getJSONArray(ln); for (int s = 0; s < 16 && s < st.length(); s++) steps[(j * 4 + ln) * 16 + s] = st.getInt(s); }
      JSONArray a = p.optJSONArray("acc"); if (a != null) for (int s = 0; s < 16 && s < a.length(); s++) acc[j * 16 + s] = a.getInt(s);
    }
    return nTransfer(slots, L, R, pitch, morph, pats, steps, acc, o.optInt("tempo", 120), o.optInt("swing", 0), m > 0 && o.optBoolean("state", true));
  }

  /** Play the transfer tone; out = the K.O. II over USB, or the speaker when null. level 0..1. */
  void send(String json, AudioDeviceInfo out, double level, Listener l) {
    stop();
    final java.util.concurrent.atomic.AtomicBoolean cancel = new java.util.concurrent.atomic.AtomicBoolean();   // each send has its own stop
    cancelNow = cancel;
    new Thread(() -> {
      float[] a;
      try { a = build(json); } catch (Exception e) { l.done("Couldn't build the transfer: " + e.getMessage()); return; }
      if (a == null) { l.done("Couldn't build the transfer"); return; }
      // 0.4 s of silence first so the Tonic's input settles, then the tone
      int lead = RATE * 2 / 5; short[] pcm = new short[lead + a.length];
      float g = (float) Math.max(0.05, Math.min(1, level));
      for (int i = 0; i < a.length; i++) { float v = a[i] * g; v = v > 1 ? 1 : v < -1 ? -1 : v; pcm[lead + i] = (short) (v * 32767); }
      AudioTrack t;
      try {
        t = Route.open(RATE, false, out, "PO-32 transfer"); l.route(Route.last);
        if (t == null) throw new IllegalStateException("no output");
      } catch (Exception e) { l.done("Audio didn't start: " + e.getMessage()); return; }
      playing = t;
      double total = pcm.length / (double) RATE; int pos = 0, chunk = RATE / 10; long last = 0;
      while (pos < pcm.length && !cancel.get()) {
        int n = Math.min(chunk, pcm.length - pos);
        int w = t.write(pcm, pos, n);
        if (w <= 0) break;
        pos += w;
        long now = System.currentTimeMillis(); if (now - last > 200) { l.progress(pos / (double) RATE, total); last = now; }
      }
      if (!cancel.get()) { try { Thread.sleep(300); } catch (InterruptedException ignored) {} }
      try { t.stop(); } catch (Exception ignored) {} t.release(); if (playing == t) playing = null;
      l.done(cancel.get() ? "stopped" : null);
    }, "po32-send").start();
  }
  void stop() { java.util.concurrent.atomic.AtomicBoolean c = cancelNow; if (c != null) c.set(true); AudioTrack t = playing; if (t != null) try { t.pause(); t.flush(); } catch (Exception ignored) {} }

  /** Preview one drum hit (plays wherever media goes). */
  static void preview(String paramsJson, int vel) {
    new Thread(() -> {
      try {
        JSONArray a = new JSONArray(paramsJson); float[] p = new float[P]; for (int k = 0; k < P; k++) p[k] = (float) a.getDouble(k);
        float[] s = nRender(p, vel, 2.0f); if (s == null) return;
        short[] pcm = new short[s.length]; for (int i = 0; i < s.length; i++) { float v = s[i]; v = v > 1 ? 1 : v < -1 ? -1 : v; pcm[i] = (short) (v * 32767); }
        AudioTrack t = new AudioTrack.Builder()
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
            .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(RATE).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
            .setBufferSizeInBytes(pcm.length * 2).setTransferMode(AudioTrack.MODE_STATIC).build();
        t.write(pcm, 0, pcm.length); t.play();
        Thread.sleep((long) (pcm.length * 1000L / RATE) + 200); t.release();
      } catch (Exception ignored) { }
    }, "po32-preview").start();
  }
  static String mtdrum(String text) {
    float[] p = nParseMtdrum(text); if (p == null) return "";
    StringBuilder b = new StringBuilder("["); for (int k = 0; k < p.length; k++) { if (k > 0) b.append(','); b.append(p[k]); } return b.append(']').toString();
  }
}

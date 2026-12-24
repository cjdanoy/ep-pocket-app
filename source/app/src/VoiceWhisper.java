package com.danoy.eppocket;

import android.annotation.SuppressLint;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import org.json.JSONArray;

/** The built-in offline voice engine: listens on the mic, cuts out each spoken phrase with a simple
 *  voice-activity gate, and runs it through whisper.cpp's tiny English model. No account, no network after
 *  the one-time model download. Text goes to the same listener the Android engine uses. */
class VoiceWhisper {
  static final String MODEL_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en.bin";
  static final String MODEL_SHA = "921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f";
  static final String PROMPT = "Hi computer. Bye computer. Play. Stop. Scene three. Next scene. Previous scene. Tempo 120. Faster. Slower. "
      + "Glitch. Glitch off. New groove. Mutate. Mute the hats. Unmute kick. Resample four bars. Record. Grab. Key of D minor. Hold. Arp. Gyro. Show pads. Panic.";
  static boolean libOk;
  static { try { System.loadLibrary("voice"); libOk = true; } catch (Throwable t) { libOk = false; } }
  static native boolean nLoad(String path);
  static native void nFree();
  static native String nRun(float[] pcm, String prompt);

  interface Progress { void on(String state, double frac, String detail); }

  static android.content.Context ctx;
  private final File model;
  private final Voice.Listener l;
  private volatile boolean on, downloading;
  private Thread th;

  VoiceWhisper(File dir, Voice.Listener l) { model = new File(dir, "ggml-tiny.en.bin"); this.l = l; }

  boolean haveModel() { return model.isFile() && model.length() > 70_000_000L; }
  boolean running() { return on; }

  /** One-time model download (about 78 MB), checked against its published SHA-256. Runs on its own thread. */
  void download(Progress p) {
    if (downloading) return;
    downloading = true;
    new Thread(() -> {
      File tmp = new File(model.getPath() + ".part");
      try {
        model.getParentFile().mkdirs();
        HttpURLConnection c = null; String u = MODEL_URL;
        for (int hop = 0; hop < 6; hop++) {
          c = (HttpURLConnection) new URL(u).openConnection(); c.setInstanceFollowRedirects(false);
          c.setConnectTimeout(20000); c.setReadTimeout(60000); c.setRequestProperty("User-Agent", "EPPocket/2 (Android)");
          int code = c.getResponseCode();
          if (code >= 300 && code < 400 && c.getHeaderField("Location") != null) { u = new URL(new URL(u), c.getHeaderField("Location")).toString(); c.disconnect(); continue; }
          if (code != 200) throw new Exception("HTTP " + code);
          break;
        }
        long total = c.getContentLengthLong(), got = 0; long lastT = 0;
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(tmp)) {
          byte[] b = new byte[1 << 16]; int r;
          while ((r = in.read(b)) > 0) {
            out.write(b, 0, r); md.update(b, 0, r); got += r;
            long t = System.currentTimeMillis();
            if (t - lastT > 400) { lastT = t; p.on("download", total > 0 ? (double) got / total : 0, ""); }
          }
        }
        StringBuilder hx = new StringBuilder(); for (byte x : md.digest()) hx.append(String.format("%02x", x));
        if (!MODEL_SHA.equals(hx.toString())) { tmp.delete(); throw new Exception("the download didn't match (checksum)"); }
        if (!tmp.renameTo(model)) throw new Exception("couldn't save it");
        p.on("ready", 1, "");
      } catch (Exception e) { tmp.delete(); p.on("error", 0, e.getMessage() == null ? "download failed" : e.getMessage()); }
      downloading = false;
    }).start();
  }

  @SuppressLint("MissingPermission")
  String start() {
    if (!libOk) return "nolib";
    if (!haveModel()) return "nomodel";
    if (on) return "builtin";
    on = true;
    th = new Thread(this::loop, "voice"); th.start();
    return "builtin";
  }
  void stop() { on = false; Thread t = th; th = null; if (t != null) try { t.join(1500); } catch (InterruptedException ignored) { } }

  @SuppressLint("MissingPermission")
  private void loop() {
    if (!nLoad(model.getPath())) { on = false; l.onState("error", "the voice model wouldn't load"); return; }
    final int SR = 16000, FR = 480;                                  // 30 ms frames
    int min = AudioRecord.getMinBufferSize(SR, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
    AudioRecord ar;
    try {
      ar = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, SR, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min, SR));
      if (ar.getState() != AudioRecord.STATE_INITIALIZED) throw new IllegalStateException();
      try {                                                     // always the R1's own mic: never hold the EP's USB audio open
        if (ctx != null) for (android.media.AudioDeviceInfo d : ((android.media.AudioManager) ctx.getSystemService(android.content.Context.AUDIO_SERVICE)).getDevices(android.media.AudioManager.GET_DEVICES_INPUTS))
          if (d.getType() == android.media.AudioDeviceInfo.TYPE_BUILTIN_MIC) { ar.setPreferredDevice(d); break; }
      } catch (Exception ignored) { }
      ar.startRecording();
    } catch (Exception e) { on = false; l.onState("error", "mic"); return; }
    l.onState("ready", "");
    short[] fr = new short[FR];
    float[] pre = new float[SR / 3]; int preN = 0;                   // ~0.33 s kept from before speech starts
    float[] buf = new float[SR * 7]; int n = 0;
    float floor = 300; int loud = 0, quiet = 0; boolean inSpeech = false;
    while (on && Thread.currentThread() == th) {                     // off and on again quickly: the old listener bows out
      int r = ar.read(fr, 0, FR); if (r <= 0) continue;
      double e = 0; for (int i = 0; i < r; i++) e += (double) fr[i] * fr[i];
      float rms = (float) Math.sqrt(e / r);
      if (!inSpeech) floor = floor * 0.97f + Math.min(rms, floor * 2) * 0.03f;   // track the room's noise (and the music under it)
      boolean voice = rms > Math.max(500, floor * 2.6f);
      if (!inSpeech) {
        for (int i = 0; i < r; i++) { pre[preN % pre.length] = fr[i] / 32768f; preN++; }
        loud = voice ? loud + 1 : 0;
        if (loud >= 3) {                                               // ~90 ms of voice: a phrase has started
          inSpeech = true; quiet = 0; n = 0; l.onState("hearing", "");
          int keep = Math.min(preN, pre.length);
          for (int i = 0; i < keep; i++) buf[n++] = pre[(preN - keep + i) % pre.length];
        }
      } else {
        for (int i = 0; i < r && n < buf.length; i++) buf[n++] = fr[i] / 32768f;
        quiet = voice ? 0 : quiet + 1;
        if (quiet >= 20 || n >= buf.length) {                          // 0.6 s of quiet (or 7 s): the phrase is over
          inSpeech = false; loud = 0; preN = 0;
          if (n > SR * 0.35) {
            float[] ph = new float[Math.max(n, SR)];                  // whisper wants at least 1 s
            System.arraycopy(buf, 0, ph, 0, n);
            String t = nRun(ph, PROMPT).trim();
            if (!t.isEmpty() && !t.startsWith("[") && !t.startsWith("(")) l.onText(new JSONArray().put(t).toString(), true);
          }
          l.onState("ready", "");
        }
      }
    }
    try { ar.stop(); } catch (Exception ignored) { }
    ar.release();
    Thread now = th;
    if (now == null || now == Thread.currentThread()) { nFree(); l.onState("off", ""); }
  }
}

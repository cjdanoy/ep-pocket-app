package com.danoy.eppocket;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONObject;

/** On-device stem splitting (demucs.cpp running Hybrid Transformer Demucs v4). */
public class Stems {
  static final boolean AVAILABLE;
  static {
    boolean ok;
    try { System.loadLibrary("stems"); ok = true; } catch (Throwable t) { ok = false; }
    AVAILABLE = ok;
  }
  static native String nRun(String model, String in, String outBase, int threads);
  static native void nCancel();
  static native float nProgress();
  static native String nStatus();
  static native void nUnload();

  static final String MODEL = "ggml-model-htdemucs-4s-f16.bin";
  static final String URL_ = "https://huggingface.co/datasets/Retrobear/demucs.cpp/resolve/main/" + MODEL;
  static final long MIN_SIZE = 83994361L;  // exact size of the pinned model
  static final String SHA256 = "72b17c42d308982ddb5069bc3bf48b81a5aac4cb6516e4366c0fa7cef6df0064";

  interface Listener { void event(String json); }

  final File modelFile;
  private final Listener l;
  private volatile Thread job;
  private volatile boolean dlCancel;
  private volatile String phase = "idle";
  private volatile float dlProg;
  private volatile long started;

  Stems(File filesDir, Listener l) {
    File d = new File(filesDir, "models"); d.mkdirs();
    modelFile = new File(d, MODEL); this.l = l;
  }

  boolean haveModel() { return modelFile.length() == MIN_SIZE; }
  boolean busy() { return job != null; }

  String state() {
    try {
      JSONObject o = new JSONObject().put("lib", AVAILABLE).put("model", haveModel()).put("modelMB", modelFile.length() / 1048576)
          .put("phase", phase).put("cores", Runtime.getRuntime().availableProcessors());
      if ("download".equals(phase)) o.put("progress", dlProg);
      if ("split".equals(phase)) o.put("progress", nProgress()).put("status", nStatus()).put("elapsed", (System.currentTimeMillis() - started) / 1000);
      return o.toString();
    } catch (Exception e) { return "{}"; }
  }

  private void emit(JSONObject o) { l.event(o.toString()); }
  private void emit(String ev, String k, Object v) { try { JSONObject o = new JSONObject().put("ev", ev); if (k != null) o.put(k, v); emit(o); } catch (Exception ignored) {} }

  synchronized boolean download() {
    if (job != null) return false;
    dlCancel = false; phase = "download"; dlProg = 0;
    job = new Thread(() -> {
      File part = new File(modelFile.getPath() + ".part");
      String err = null;
      try {
        String u = URL_; HttpURLConnection c = null;
        for (int hop = 0; hop < 6; hop++) {
          c = (HttpURLConnection) new URL(u).openConnection();
          c.setInstanceFollowRedirects(false); c.setConnectTimeout(15000); c.setReadTimeout(30000);
          c.setRequestProperty("User-Agent", "RabbitPunch");
          int code = c.getResponseCode();
          if (code >= 300 && code < 400) { u = new URL(new URL(u), c.getHeaderField("Location")).toString(); c.disconnect(); continue; }
          if (code != 200) throw new Exception("Server said " + code);
          break;
        }
        long total = c.getContentLengthLong(), got = 0; long last = 0;
        try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(part)) {
          byte[] b = new byte[1 << 16]; int n;
          while ((n = in.read(b)) > 0) {
            if (dlCancel) throw new InterruptedException();
            out.write(b, 0, n); got += n;
            dlProg = total > 0 ? (float) got / total : 0;
            long t = System.currentTimeMillis();
            if (t - last > 400) { last = t; emit("dl", "progress", dlProg); }
          }
        }
        if (total > 0 && got != total) throw new Exception("Download was cut off");
        if (got != MIN_SIZE) throw new Exception("Downloaded file is the wrong size");
        emit("dl", "progress", 1.0);
        java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
        try (InputStream in = new java.io.FileInputStream(part)) { byte[] b = new byte[1 << 16]; int n; while ((n = in.read(b)) > 0) md.update(b, 0, n); }
        StringBuilder hex = new StringBuilder(); for (byte x : md.digest()) hex.append(String.format("%02x", x));
        if (!SHA256.equals(hex.toString())) throw new Exception("Downloaded file didn't check out");
        if (!part.renameTo(modelFile)) throw new Exception("Couldn't save the model");
      } catch (InterruptedException e) { err = "cancelled"; }
      catch (Exception e) { err = e.getMessage() == null ? e.toString() : e.getMessage(); }
      if (err != null) part.delete();
      phase = "idle"; job = null;
      emit("dlDone", "error", err == null ? "" : err);
    }, "stem-model");
    job.start();
    return true;
  }
  void cancelDownload() { dlCancel = true; }

  synchronized boolean split(File in, File outBase, int threads, Runnable before, Runnable after) {
    if (job != null || !AVAILABLE || !haveModel()) return false;
    phase = "split"; started = System.currentTimeMillis();
    job = new Thread(() -> {
      android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND + android.os.Process.THREAD_PRIORITY_MORE_FAVORABLE);
      before.run();
      String r;
      try { r = nRun(modelFile.getPath(), in.getPath(), outBase.getPath(), threads); }
      catch (Throwable t) { r = "{\"ok\":false,\"error\":\"" + t.toString().replace("\"", "'") + "\"}"; }
      long secs = (System.currentTimeMillis() - started) / 1000;
      phase = "idle"; job = null;
      after.run();
      try { emit(new JSONObject(r).put("ev", "done").put("seconds", secs)); } catch (Exception e) { emit("done", "error", "Bad result"); }
    }, "stem-split");
    job.start();
    return true;
  }
  void cancel() { if ("split".equals(phase)) nCancel(); else cancelDownload(); }
  boolean deleteModel() { if (job != null) return false; if (AVAILABLE) nUnload(); return modelFile.delete(); }
}

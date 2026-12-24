package com.danoy.eppocket;

import android.Manifest;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.projection.MediaProjection;
import android.os.Build;
import android.os.Process;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/** Clip files: 16-bit stereo 48 kHz WAVs kept in the app's own storage. */
public class Clips {
  static final int RATE = 48000, CH = 2, MAX_SEC = 300;
  final File dir;
  Clips(File base) { dir = new File(base, "clips"); dir.mkdirs(); }

  static String stamp() { return new SimpleDateFormat("MMdd-HHmmss", Locale.US).format(new Date()); }
  static String clean(String n) {
    String s = n == null ? "" : n.replaceAll("[^A-Za-z0-9 ._-]", "_").trim();
    if (s.isEmpty()) s = "clip-" + stamp();
    if (s.length() > 60) s = s.substring(0, 60);
    return s.toLowerCase(Locale.US).endsWith(".wav") ? s : s + ".wav";
  }
  File file(String name) {
    if (name != null && !name.isEmpty() && name.indexOf('/') < 0 && name.indexOf('\\') < 0 && name.toLowerCase(Locale.US).endsWith(".wav")) {
      File x = new File(dir, name);                          // an existing clip is always found by its exact name, however long
      if (x.isFile()) return x;
    }
    File f = new File(dir, clean(name));
    return f.getParentFile().equals(dir) ? f : null;
  }
  File unique(String name) {
    String base = clean(name).replaceAll("(?i)\\.wav$", "");
    if (base.length() > 45) base = base.substring(0, 45).trim();   // room for "-vocals", "-2"… inside the 60-letter limit
    File f = new File(dir, base + ".wav");
    for (int i = 2; f.exists(); i++) f = new File(dir, base + "-" + i + ".wav");
    return f;
  }

  static void header(RandomAccessFile f, long dataBytes, int rate, int ch) throws IOException {
    byte[] h = new byte[44];
    put(h, 0, "RIFF"); le32(h, 4, 36 + dataBytes); put(h, 8, "WAVEfmt "); le32(h, 16, 16); le16(h, 20, 1); le16(h, 22, ch);
    le32(h, 24, rate); le32(h, 28, (long) rate * ch * 2); le16(h, 32, ch * 2); le16(h, 34, 16); put(h, 36, "data"); le32(h, 40, dataBytes);
    f.seek(0); f.write(h);
  }
  static void put(byte[] b, int o, String s) { for (int i = 0; i < s.length(); i++) b[o + i] = (byte) s.charAt(i); }
  static void le16(byte[] b, int o, int v) { b[o] = (byte) v; b[o + 1] = (byte) (v >> 8); }
  static void le32(byte[] b, int o, long v) { for (int i = 0; i < 4; i++) b[o + i] = (byte) (v >> (8 * i)); }

  /** Info from a 16-bit PCM WAV we wrote: [rate, channels, dataOffset, dataBytes] or null. */
  static long[] info(File f) {
    try (RandomAccessFile r = new RandomAccessFile(f, "r")) {
      byte[] h = new byte[12]; r.readFully(h);
      if (h[0] != 'R' || h[8] != 'W') return null;
      long rate = 0, ch = 0;
      while (r.getFilePointer() + 8 <= r.length()) {
        byte[] c = new byte[8]; r.readFully(c);
        long len = (c[4] & 255) | (c[5] & 255) << 8 | (c[6] & 255) << 16 | (long) (c[7] & 255) << 24;
        String id = new String(c, 0, 4, "US-ASCII");
        if (id.equals("fmt ")) { byte[] fm = new byte[16]; r.readFully(fm); ch = (fm[2] & 255) | (fm[3] & 255) << 8; rate = (fm[4] & 255) | (fm[5] & 255) << 8 | (fm[6] & 255) << 16 | (long) (fm[7] & 255) << 24; r.seek(r.getFilePointer() + len - 16 + (len & 1)); }
        else if (id.equals("data")) { long off = r.getFilePointer(); return new long[] {rate, ch, off, Math.min(len, r.length() - off)}; }
        else r.seek(r.getFilePointer() + len + (len & 1));
      }
    } catch (IOException ignored) {}
    return null;
  }

  String list() {
    JSONArray a = new JSONArray();
    File[] fs = dir.listFiles();
    if (fs == null) return "[]";
    Arrays.sort(fs, (x, y) -> Long.compare(y.lastModified(), x.lastModified()));
    for (File f : fs) {
      if (!f.getName().toLowerCase(Locale.US).endsWith(".wav")) continue;
      long[] i = info(f);
      try {
        JSONObject o = new JSONObject().put("name", f.getName()).put("size", f.length()).put("mtime", f.lastModified());
        if (i != null && i[0] > 0 && i[1] > 0) o.put("rate", i[0]).put("ch", i[1]).put("sec", i[3] / (2.0 * i[1] * i[0]));
        a.put(o);
      } catch (Exception ignored) {}
    }
    return a.toString();
  }

  /** Copy frames [a, b) of a clip into a new clip. Returns the new name or null. */
  String trim(String name, long a, long b, String newName) {
    File src = file(name); if (src == null || !src.exists()) return null;
    long[] i = info(src); if (i == null) return null;
    long fb = 2 * i[1], frames = i[3] / fb;
    a = Math.max(0, Math.min(a, frames)); b = Math.max(a, Math.min(b, frames));
    File dst = unique(newName == null || newName.isEmpty() ? name.replaceAll("(?i)\\.wav$", "") + "-cut" : newName);
    try (RandomAccessFile in = new RandomAccessFile(src, "r"); RandomAccessFile out = new RandomAccessFile(dst, "rw")) {
      out.setLength(0); header(out, (b - a) * fb, (int) i[0], (int) i[1]);
      in.seek(i[2] + a * fb);
      byte[] buf = new byte[65536]; long left = (b - a) * fb;
      while (left > 0) { int n = in.read(buf, 0, (int) Math.min(buf.length, left)); if (n <= 0) break; out.write(buf, 0, n); left -= n; }
      return dst.getName();
    } catch (IOException e) { dst.delete(); return null; }
  }

  boolean delete(String name) { File f = file(name); return f != null && f.delete(); }
  String rename(String from, String to) {
    File a = file(from); if (a == null || !a.exists()) return null;
    File b = unique(to); return a.renameTo(b) ? b.getName() : null;
  }
  InputStream open(String name) throws IOException { File f = file(name); if (f == null) throw new IOException("bad name"); return new FileInputStream(f); }

  /* ---------- recording the app's own playback ---------- */
  interface RecListener { void onLevel(double sec, int peak); void onDone(String name, String err); }

  class Rec extends Thread {
    final MediaProjection proj; final RecListener l; final File out;
    volatile boolean stop;
    Rec(MediaProjection p, RecListener l) { proj = p; this.l = l; out = unique("clip-" + stamp()); }
    @Override public void run() {
      Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO);
      AudioRecord ar = null; RandomAccessFile f = null; long bytes = 0; String err = null;
      try {
        AudioPlaybackCaptureConfiguration cfg = new AudioPlaybackCaptureConfiguration.Builder(proj)
            .addMatchingUid(Process.myUid())
            .addMatchingUsage(AudioAttributes.USAGE_MEDIA).addMatchingUsage(AudioAttributes.USAGE_GAME).addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
            .build();
        AudioFormat fmt = new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(RATE).setChannelMask(AudioFormat.CHANNEL_IN_STEREO).build();
        int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_STEREO, AudioFormat.ENCODING_PCM_16BIT);
        ar = new AudioRecord.Builder().setAudioFormat(fmt).setBufferSizeInBytes(Math.max(min * 4, 48000)).setAudioPlaybackCaptureConfig(cfg).build();
        if (ar.getState() != AudioRecord.STATE_INITIALIZED) throw new IllegalStateException("The recorder didn't start");
        f = new RandomAccessFile(out, "rw"); f.setLength(0); header(f, 0, RATE, CH);
        ar.startRecording();
        short[] buf = new short[RATE / 10 * CH]; byte[] bb = new byte[buf.length * 2];
        long maxBytes = (long) MAX_SEC * RATE * CH * 2;
        while (!stop && bytes < maxBytes) {
          int n = ar.read(buf, 0, buf.length);
          if (n < 0) throw new IllegalStateException("Recorder error " + n);
          int peak = 0;
          for (int i = 0; i < n; i++) { short s = buf[i]; bb[2 * i] = (byte) s; bb[2 * i + 1] = (byte) (s >> 8); int a = s < 0 ? -s : s; if (a > peak) peak = a; }
          f.write(bb, 0, n * 2); bytes += n * 2;
          l.onLevel(bytes / (2.0 * CH * RATE), peak);
        }
        if (bytes >= maxBytes) err = "max";
      } catch (Exception e) { err = e.getMessage() == null ? e.toString() : e.getMessage(); }
      finally {
        try { if (ar != null) { if (ar.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) ar.stop(); ar.release(); } } catch (Exception ignored) {}
        try { if (f != null) { header(f, bytes, RATE, CH); f.close(); } } catch (IOException ignored) {}
      }
      if (bytes < RATE / 10 * CH * 2) { out.delete(); l.onDone(null, err == null || "max".equals(err) ? "Nothing was recorded" : err); }
      else l.onDone(out.getName(), "max".equals(err) ? "Stopped at " + MAX_SEC / 60 + " minutes" : err);
    }
  }
}

package com.danoy.eppocket;

import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.os.Process;
import java.io.File;
import java.io.RandomAccessFile;

/** Ableton Link Audio receiver. The native part is only in builds that include liblinkaudio.so. */
public class LinkAudioBridge {
  static final boolean AVAILABLE;
  static {
    boolean ok;
    try { System.loadLibrary("linkaudio"); ok = true; } catch (Throwable t) { ok = false; }
    AVAILABLE = ok;
  }
  static native boolean nStart(String name);
  static native void nStop();
  static native String nChannels();
  static native int nPeers();
  static native boolean nListen(String id);
  static native int nRead(short[] buf);
  static native int nRate();
  static native double nTempo();
  static native int nBuffered();
  static native double[] nClock(double q);
  static native void nSetTempo(double bpm);
  static native void nPlay(boolean play, double q);
  static native void nStartStopSync(boolean on);

  interface Listener { void onLevel(int peak, int rate, double tempo); void onRecDone(String name, String err); }

  private Thread pump;
  private volatile boolean running, monitor = true;
  private volatile RandomAccessFile rec; private volatile File recFile; private long recBytes; private int recRate;
  private final Listener l;
  LinkAudioBridge(Listener l) { this.l = l; }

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
    stopRec();
    if (AVAILABLE) nStop();
  }
  void setMonitor(boolean on) { monitor = on; }
  private volatile android.media.AudioDeviceInfo outDev; private volatile boolean outChanged;
  /** where monitoring plays: null = wherever Android sends media */
  void setOut(android.media.AudioDeviceInfo d) { outDev = d; outChanged = true; }

  synchronized boolean startRec(File f) {
    if (rec != null) return false;
    try { RandomAccessFile r = new RandomAccessFile(f, "rw"); r.setLength(0); Clips.header(r, 0, 48000, 2); recBytes = 0; recRate = 0; recFile = f; rec = r; return true; }
    catch (Exception e) { return false; }
  }
  synchronized String stopRec() {
    RandomAccessFile r = rec; rec = null; if (r == null) return null;
    String name = recFile.getName();
    try { Clips.header(r, recBytes, recRate > 0 ? recRate : 48000, 2); r.close(); } catch (Exception ignored) {}
    if (recBytes == 0) { recFile.delete(); return null; }
    return name;
  }
  boolean recording() { return rec != null; }

  private void loop() {
    Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO);
    short[] buf = new short[2048];
    AudioTrack track = null; int trackRate = 0; long lastLvl = 0; int peak = 0;
    while (running) {
      int frames = nRead(buf);
      int rate = nRate();
      if (frames <= 0 || rate <= 0) continue;
      if (track == null || rate != trackRate) {
        if (track != null) track.release();
        trackRate = rate;
        int min = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_16BIT);
        track = new AudioTrack.Builder()
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
            .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build())
            .setBufferSizeInBytes(Math.max(min * 2, rate / 10 * 4)).setTransferMode(AudioTrack.MODE_STREAM).build();
        track.play(); outChanged = true;
      }
      if (outChanged) { outChanged = false; try { track.setPreferredDevice(outDev); } catch (Exception ignored) {} }
      for (int i = 0; i < frames * 2; i++) { int a = Math.abs(buf[i]); if (a > peak) peak = a; }
      synchronized (this) {
        if (rec != null) {
          try {
            if (recRate == 0) recRate = rate;
            if (rate == recRate) { byte[] b = new byte[frames * 4]; for (int i = 0; i < frames * 2; i++) { b[2 * i] = (byte) buf[i]; b[2 * i + 1] = (byte) (buf[i] >> 8); } rec.write(b); recBytes += b.length; }
          } catch (Exception e) { l.onRecDone(stopRec(), "Writing failed"); }
        }
      }
      if (monitor) track.write(buf, 0, frames * 2);
      long now = System.currentTimeMillis();
      if (now - lastLvl > 150) { l.onLevel(peak, rate, nTempo()); peak = 0; lastLvl = now; }
    }
    if (track != null) { try { track.stop(); } catch (Exception ignored) {} track.release(); }
  }
}

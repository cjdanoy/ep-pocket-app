package com.danoy.eppocket;

import android.annotation.SuppressLint;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.projection.MediaProjection;

/** Broadcast to Link: what other apps on this phone play (a synth, a drum app…) becomes an
 *  Ableton Link Audio channel that an R1 running Eepy Pal, or Ableton Live, can pick up.
 *  Needs Link running and the screen-capture permission (Android's only way to hear other apps). */
class LinkCast {
  static final int RATE = 48000, BLOCK = 480;            // 10 ms blocks
  interface Listener { void state(String s, float level); }
  private volatile boolean on;
  private Thread th;
  private volatile String name = "Phone";
  private final Listener l;
  LinkCast(Listener l) { this.l = l; }
  boolean running() { return on; }
  String name() { return name; }
  void rename(String n) { name = n; if (on) LinkAudioBridge.nSinkStart(n); }

  /** Link must already be started. Returns "ok" or a reason. */
  @SuppressLint("MissingPermission")
  synchronized String start(MediaProjection proj, String n) {
    stop();
    if (!LinkAudioBridge.AVAILABLE) return "Link isn't in this build";
    if (proj == null) return "noproj";
    name = n == null || n.trim().isEmpty() ? "Phone" : n.trim();
    final AudioRecord ar;
    try {
      AudioFormat fmt = new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(RATE).setChannelMask(AudioFormat.CHANNEL_IN_STEREO).build();
      int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_STEREO, AudioFormat.ENCODING_PCM_16BIT);
      ar = new AudioRecord.Builder().setAudioFormat(fmt).setBufferSizeInBytes(Math.max(min * 2, BLOCK * 4 * 8))
          .setAudioPlaybackCaptureConfig(new AudioPlaybackCaptureConfiguration.Builder(proj)
              .addMatchingUsage(AudioAttributes.USAGE_MEDIA).addMatchingUsage(AudioAttributes.USAGE_GAME).addMatchingUsage(AudioAttributes.USAGE_UNKNOWN).excludeUid(android.os.Process.myUid()).build())
          .build();
      if (ar.getState() != AudioRecord.STATE_INITIALIZED) { ar.release(); return "The phone wouldn't start capturing"; }
    } catch (Exception e) { return "Couldn't capture (" + e.getMessage() + ")"; }
    if (!LinkAudioBridge.nSinkStart(name)) { ar.release(); return "Link wouldn't open a channel"; }
    on = true;
    th = new Thread(() -> {
      short[] buf = new short[BLOCK * 2];
      long lastUi = 0; float peak = 0; boolean wasSending = false;
      try {
        ar.startRecording();
        l.state("on", 0);
        while (on) {
          int got = 0;
          while (got < buf.length && on) { int k = ar.read(buf, got, buf.length - got); if (k <= 0) break; got += k; }
          if (!on || got < 2) { if (got < 0) break; continue; }
          for (int i = 0; i < got; i++) { float a = Math.abs(buf[i]) / 32768f; if (a > peak) peak = a; }
          int r = LinkAudioBridge.nSinkWrite(buf, got / 2, RATE, 20);
          if (r < 0) break;
          long now = System.currentTimeMillis();
          if (now - lastUi > 150 || (r == 1) != wasSending) { wasSending = r == 1; l.state(r == 1 ? "sending" : "on", peak); peak = 0; lastUi = now; }
        }
      } catch (Exception ignored) {
      } finally {
        try { ar.stop(); } catch (Exception ignored) { }
        ar.release();
        LinkAudioBridge.nSinkStop();
        boolean was = on; on = false;
        l.state(was ? "error" : "off", 0);
      }
    }, "link-cast");
    th.start();
    return "ok";
  }
  synchronized void stop() {
    on = false;
    Thread t = th; th = null;
    if (t != null) try { t.join(600); } catch (InterruptedException ignored) { }
  }
}

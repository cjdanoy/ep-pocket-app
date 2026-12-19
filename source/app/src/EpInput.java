package com.danoy.eppocket;

import android.annotation.SuppressLint;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;

/** The K.O. II's USB input (what it sends back to the R1).
 *  keep(): holds that stream open while the EP is plugged in. Some class-compliant USB audio gear only takes playback from
 *  the host while its own input stream is also running (it syncs the two); this makes sure that's always true.
 *  loopTest(): plays a short tone into the EP and listens on its USB input, to see whether the EP got it. */
final class EpInput {
  private volatile boolean on; private Thread th;
  volatile int level;               // last input peak 0..32767

  static AudioDeviceInfo usbIn(Context c) { return SpeakerCopy.epDevice(c, AudioManager.GET_DEVICES_INPUTS); }
  private volatile int devId = -1;
  /** Keep the EP's input open; if the EP came back as a different device (re-plugged, or through a hub) re-open on it. */
  synchronized String refresh(Context c) {
    AudioDeviceInfo in = usbIn(c);
    if (in == null) { stop(); return "no EP input"; }
    if (on && in.getId() == devId) return "ok";
    stop(); return keep(c);
  }
  @SuppressLint("MissingPermission")
  private static AudioRecord open(AudioDeviceInfo in) {
    for (int ch : new int[] {AudioFormat.CHANNEL_IN_STEREO, AudioFormat.CHANNEL_IN_MONO}) {
      try {
        int min = AudioRecord.getMinBufferSize(48000, ch, AudioFormat.ENCODING_PCM_16BIT);
        AudioRecord r = new AudioRecord.Builder().setAudioSource(MediaRecorder.AudioSource.UNPROCESSED)
            .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(48000).setChannelMask(ch).build())
            .setBufferSizeInBytes(Math.max(min * 2, 9600)).build();
        if (r.getState() != AudioRecord.STATE_INITIALIZED) { r.release(); continue; }
        r.setPreferredDevice(in);
        return r;
      } catch (Exception ignored) { }
    }
    return null;
  }
  boolean running() { return on; }
  synchronized String keep(Context c) {
    if (on) return "ok";
    AudioDeviceInfo in = usbIn(c); if (in == null) return "no EP input";
    AudioRecord r = open(in); if (r == null) return "couldn't open the EP input";
    on = true; devId = in.getId();
    th = new Thread(() -> {
      short[] b = new short[960];
      try { r.startRecording(); while (on) { int n = r.read(b, 0, b.length); if (n < 0) break; int pk = 0; for (int i = 0; i < n; i++) { int a = Math.abs(b[i]); if (a > pk) pk = a; } level = pk; } }
      catch (Exception ignored) { } finally { try { r.stop(); } catch (Exception ignored) { } r.release(); on = false; }
    }, "ep-input-keep");
    th.setDaemon(true); th.start();
    return "ok";
  }
  synchronized void stop() { on = false; Thread t = th; th = null; if (t != null) try { t.join(300); } catch (InterruptedException ignored) { } }

  /** Plays 1 s of 1 kHz into the EP over USB while listening on its USB input. With the EP set to monitor its USB input
   *  (code 511), hearing the tone back proves the whole path. Returns a one-line result. */
  static String loopTest(Context c, EpInput keeper) {
    AudioDeviceInfo out = SpeakerCopy.usbOut(c), in = usbIn(c);
    if (out == null) return "loop test: the K.O. II isn't a USB output";
    if (in == null) return "loop test: the K.O. II has no USB input";
    boolean was = keeper.running(); keeper.stop();
    AudioRecord r = open(in); if (r == null) return "loop test: couldn't open the EP input";
    AudioTrack t = Route.open(48000, true, out, "loop test");
    if (t == null) { r.release(); return "loop test: couldn't open the EP output"; }
    String routedTo = Route.last; final int ch = Math.max(1, r.getChannelCount());
    short[] rec = new short[48000 * 2 * 2]; int got = 0;
    try {
      r.startRecording();
      short[] tone = new short[48000 * 2];
      for (int i = 0; i < 48000; i++) { short v = (short) (Math.sin(2 * Math.PI * 1000 * i / 48000.0) * 8000); tone[2 * i] = v; tone[2 * i + 1] = v; }
      final AudioTrack tt = t;
      Thread w = new Thread(() -> { try { Thread.sleep(300); } catch (InterruptedException ignored) { } tt.write(tone, 0, tone.length); });
      w.start();
      long end = System.currentTimeMillis() + 1900;
      while (System.currentTimeMillis() < end && got < rec.length) { int n = r.read(rec, got, Math.min(1920, rec.length - got)); if (n > 0) got += n; }
      w.join(500);
    } catch (Exception e) { return "loop test failed: " + e.getMessage(); }
    finally { try { r.stop(); } catch (Exception ignored) { } r.release(); try { t.stop(); } catch (Exception ignored) { } t.release(); if (was) keeper.keep(c); }
    // how much 1 kHz came back (Goertzel over the recording), against the overall level
    int pk = 0; for (int i = 0; i < got; i++) { int a = Math.abs(rec[i]); if (a > pk) pk = a; }
    double k = 2 * Math.cos(2 * Math.PI * 1000 / 48000.0), s1 = 0, s2 = 0; int frames = got / ch;
    for (int i = 0; i < frames; i++) { double s0 = rec[i * ch] / 32768.0 + k * s1 - s2; s2 = s1; s1 = s0; }
    double mag = Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2)) / Math.max(1, frames) * 2;
    double db = 20 * Math.log10(Math.max(1e-6, mag));
    return "loop test (" + routedTo + "): EP input peak " + pk + " · 1 kHz back at " + String.format(java.util.Locale.US, "%.1f dBFS", db)
        + (db > -50 ? " → the EP RECEIVED the R1's audio ✓" : pk < 30 ? " → the EP sent back silence (set it to 511 so it monitors USB, then run again)" : " → the EP sent sound but not the test tone");
  }
}

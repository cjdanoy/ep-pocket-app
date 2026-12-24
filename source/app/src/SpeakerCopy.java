package com.danoy.eppocket;

import android.annotation.SuppressLint;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.projection.MediaProjection;
import android.os.Process;

/** When the K.O. II is plugged in, Android sends all of Eepy Pal's sound to it over USB (that's what you sample),
 *  and the R1's speaker goes quiet. This copies Eepy Pal's sound back out of the R1 speaker too, so you can hear it.
 *  It captures only Eepy Pal's own sound, and plays the copy with a usage that isn't captured, so it can't feed back. */
class SpeakerCopy {
  AudioDeviceInfo target;   // where the copy plays
  volatile String route = "";
  static volatile float gain = 1f;   // the R1 volume: the copy isn't on the media volume, so it's applied here
  private volatile boolean on;
  private Thread th;
  boolean running() { return on; }

  static AudioDeviceInfo speaker(Context c) {
    AudioManager am = c.getSystemService(AudioManager.class);
    for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) if (d.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) return d;
    return null;
  }
  /** "usb" when a USB audio device (the EP) is plugged in, else "speaker"/"headphones"/"bluetooth". */
  /** The K.O. II among USB audio devices. Behind a hub there can be others (the hub's own audio chip, an SP-1…), so the
   *  EP is picked by name; only if no name matches is the first USB device used. */
  static boolean isEp(AudioDeviceInfo d) { CharSequence n = d.getProductName(); return n != null && n.toString().matches("(?i).*(EP-?133|K\\.?O\\.? ?II|KO ?II|teenage).*"); }
  static boolean isUsb(AudioDeviceInfo d) { int t = d.getType(); return t == AudioDeviceInfo.TYPE_USB_DEVICE || t == AudioDeviceInfo.TYPE_USB_HEADSET; }
  static AudioDeviceInfo epDevice(Context c, int flag) {
    AudioManager am = c.getSystemService(AudioManager.class); AudioDeviceInfo first = null;
    for (AudioDeviceInfo d : am.getDevices(flag)) { if (!isUsb(d)) continue; if (isEp(d)) return d; if (first == null) first = d; }
    return first;
  }
  static AudioDeviceInfo usbOut(Context c) { return epDevice(c, AudioManager.GET_DEVICES_OUTPUTS); }
  /** Where Android really sends media right now (Android 13+), as device types; null if it can't tell. */
  static int[] mediaRoute(Context c) {
    try {
      AudioManager am = c.getSystemService(AudioManager.class);
      AudioAttributes a = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build();
      java.util.List<?> l = (java.util.List<?>) AudioManager.class.getMethod("getAudioDevicesForAttributes", AudioAttributes.class).invoke(am, a);
      int[] r = new int[l.size()];
      for (int i = 0; i < r.length; i++) r[i] = (Integer) l.get(i).getClass().getMethod("getType").invoke(l.get(i));
      return r;
    } catch (Throwable t) { return null; }
  }
  /** Addresses (e.g. "card=2;device=0") of the devices media goes to; null if Android can't say. */
  static String[] mediaAddrs(Context c) {
    try {
      AudioManager am = c.getSystemService(AudioManager.class);
      AudioAttributes a = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build();
      java.util.List<?> l = (java.util.List<?>) AudioManager.class.getMethod("getAudioDevicesForAttributes", AudioAttributes.class).invoke(am, a);
      String[] r = new String[l.size()];
      for (int i = 0; i < r.length; i++) r[i] = String.valueOf(l.get(i).getClass().getMethod("getAddress").invoke(l.get(i)));
      return r;
    } catch (Throwable t) { return null; }
  }
  /** True when the EP is plugged in but Android isn't sending media to it. */
  static boolean usbMissed(Context c) {
    AudioDeviceInfo ep = usbOut(c); if (ep == null) return false;
    String[] ad = mediaAddrs(c);
    if (ad != null && ep.getAddress() != null && !ep.getAddress().isEmpty()) { for (String a : ad) if (ep.getAddress().equals(a)) return false; return true; }   // must be the EP itself, not just any USB device
    int[] r = mediaRoute(c); if (r == null) return false;
    for (int t : r) if (t == AudioDeviceInfo.TYPE_USB_DEVICE || t == AudioDeviceInfo.TYPE_USB_HEADSET) return false;
    return true;
  }
  static String route(Context c) {
    AudioManager am = c.getSystemService(AudioManager.class);
    if (usbMissed(c)) return "missed";
    String r = "speaker";
    for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
      int t = d.getType();
      if (t == AudioDeviceInfo.TYPE_USB_DEVICE || t == AudioDeviceInfo.TYPE_USB_HEADSET) return "usb";
      if (t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) r = "bluetooth";
      else if ((t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || t == AudioDeviceInfo.TYPE_WIRED_HEADSET) && !"bluetooth".equals(r)) r = "headphones";
    }
    return r;
  }

  @SuppressLint("MissingPermission")
  String start(Context c, MediaProjection proj) { return start(c, proj, speaker(c)); }
  String start(Context c, MediaProjection proj, AudioDeviceInfo spk) {
    if (on) return "ok";
    if (proj == null) return "noproj";
    if (spk == null) return "No output found";
    target = spk;
    final int RATE = 48000;
    AudioRecord ar; AudioTrack at;
    try {
      AudioFormat inF = new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(RATE).setChannelMask(AudioFormat.CHANNEL_IN_STEREO).build();
      int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_STEREO, AudioFormat.ENCODING_PCM_16BIT);
      ar = new AudioRecord.Builder().setAudioFormat(inF).setBufferSizeInBytes(Math.max(min * 2, 7680))
          .setAudioPlaybackCaptureConfig(new AudioPlaybackCaptureConfiguration.Builder(proj).addMatchingUid(Process.myUid())
              .addMatchingUsage(AudioAttributes.USAGE_MEDIA).addMatchingUsage(AudioAttributes.USAGE_GAME).addMatchingUsage(AudioAttributes.USAGE_UNKNOWN).build()).build();
      at = Route.open(RATE, true, spk, "Eepy Pal's sound", false); route = Route.last;
      if (at == null) { ar.release(); return "The copy couldn't start"; }
      if (ar.getState() != AudioRecord.STATE_INITIALIZED) { ar.release(); at.release(); return "The copy couldn't start"; }
    } catch (Exception e) { return "The copy couldn't start: " + e.getMessage(); }
    on = true;
    final AudioRecord rec = ar; final AudioTrack out = at;
    th = new Thread(() -> {
      byte[] b = new byte[RATE / 100 * 4];                   // 10 ms
      try {
        rec.startRecording();
        while (on) {
          int n = rec.read(b, 0, b.length); if (n < 0) break; if (n == 0) continue;
          float g = target != null && target.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER ? gain : 1f;   // the copy into the K.O. II stays at full level (as in 2.14.1)
          if (g < 0.999f) for (int i = 0; i + 1 < n; i += 2) { int v = (short) ((b[i] & 255) | (b[i + 1] << 8)); v = (int) (v * g); b[i] = (byte) v; b[i + 1] = (byte) (v >> 8); }
          out.write(b, 0, n, AudioTrack.WRITE_NON_BLOCKING);
        }
      } catch (Exception ignored) {
      } finally { try { rec.stop(); } catch (Exception ignored) { } rec.release(); try { out.stop(); } catch (Exception ignored) { } out.release(); on = false; }
    }, "speaker-copy");
    th.setDaemon(true); th.start();
    return "ok";
  }
  void stop() { on = false; Thread t = th; th = null; if (t != null) try { t.join(500); } catch (InterruptedException ignored) { } }
}

package com.danoy.eppocket;

import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioTrack;

/** Opens an output that really lands on a given device. Android can quietly ignore a "preferred device" for some kinds of
 *  stream, so each way of opening it is tried in turn and checked with getRoutedDevice(); the first that actually reaches
 *  the device wins. last describes what happened, for the app to show. */
final class Route {
  private Route() {}
  static volatile String last = "";
  // {usage, pin?, capturable?} — kinds EP Pocket's own USB copy can't record come first, so nothing plays twice or loops
  private static final int[][] WAYS = {
      {AudioAttributes.USAGE_ASSISTANCE_SONIFICATION, 1, 0}, {AudioAttributes.USAGE_NOTIFICATION_EVENT, 1, 0}, {AudioAttributes.USAGE_VOICE_COMMUNICATION, 1, 0},
      {AudioAttributes.USAGE_MEDIA, 1, 1}, {AudioAttributes.USAGE_GAME, 1, 1}, {AudioAttributes.USAGE_UNKNOWN, 1, 1}, {AudioAttributes.USAGE_MEDIA, 0, 1}};
  private static String name(int u) {
    return u == AudioAttributes.USAGE_MEDIA ? "media" : u == AudioAttributes.USAGE_ASSISTANCE_SONIFICATION ? "system" : u == AudioAttributes.USAGE_GAME ? "game"
        : u == AudioAttributes.USAGE_UNKNOWN ? "unknown" : u == AudioAttributes.USAGE_NOTIFICATION_EVENT ? "event" : "voice";
  }
  static String kind(AudioDeviceInfo d) {
    if (d == null) return "nothing";
    int t = d.getType();
    return t == AudioDeviceInfo.TYPE_USB_DEVICE || t == AudioDeviceInfo.TYPE_USB_HEADSET ? "K.O. II (USB)" : t == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER ? "R1 speaker"
        : t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP ? "Bluetooth" : t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || t == AudioDeviceInfo.TYPE_WIRED_HEADSET ? "headphones" : "device " + t;
  }
  private static boolean same(AudioDeviceInfo a, AudioDeviceInfo b) { return a != null && b != null && (a.getId() == b.getId() || a.getType() == b.getType()); }

  /** Stereo or mono 16-bit stream track, playing, routed to target if any way gets there (target null = Android's choice). */
  static AudioTrack open(int rate, boolean stereo, AudioDeviceInfo target, String what) { return open(rate, stereo, target, what, true); }
  static AudioTrack open(int rate, boolean stereo, AudioDeviceInfo target, String what, boolean allowCapturable) {
    int mask = stereo ? AudioFormat.CHANNEL_OUT_STEREO : AudioFormat.CHANNEL_OUT_MONO;
    int min = AudioTrack.getMinBufferSize(rate, mask, AudioFormat.ENCODING_PCM_16BIT);
    int buf = Math.max(min * 2, rate / 10 * (stereo ? 4 : 2));
    if (target == null) { AudioTrack t = make(rate, mask, buf, AudioAttributes.USAGE_MEDIA, null); if (t != null) { t.play(); last = what + " → " + kind(routed(t, stereo)) + " (Android's choice)"; } return t; }
    AudioTrack fallback = null; String fb = "";
    for (int[] w : WAYS) {
      if (w[2] == 1 && !allowCapturable) continue;
      AudioTrack t = make(rate, mask, buf, w[0], w[1] == 1 ? target : null);
      if (t == null) continue;
      t.play();
      AudioDeviceInfo r = routed(t, stereo);
      if (same(r, target)) { if (fallback != null) fallback.release(); last = what + " → " + kind(r) + " ✓ (" + name(w[0]) + " stream)"; return t; }
      if (fallback == null) { fallback = t; fb = kind(r); } else { try { t.stop(); } catch (Exception ignored) { } t.release(); }
    }
    last = what + ": Android won't send it to " + kind(target) + ", it went to " + fb;
    return fallback;
  }
  /** Write a moment of silence so Android routes the track, then ask where it went. */
  private static AudioDeviceInfo routed(AudioTrack t, boolean stereo) {
    try {
      short[] z = new short[(stereo ? 2 : 1) * 960];
      for (int i = 0; i < 4; i++) {
        t.write(z, 0, z.length, AudioTrack.WRITE_NON_BLOCKING);
        Thread.sleep(25);
        AudioDeviceInfo d = t.getRoutedDevice(); if (d != null) return d;
      }
    } catch (Exception ignored) { }
    return t.getRoutedDevice();
  }
  private static AudioTrack make(int rate, int mask, int buf, int usage, AudioDeviceInfo pin) {
    try {
      AudioTrack t = new AudioTrack.Builder()
          .setAudioAttributes(new AudioAttributes.Builder().setUsage(usage).setContentType(usage == AudioAttributes.USAGE_VOICE_COMMUNICATION ? AudioAttributes.CONTENT_TYPE_SPEECH : AudioAttributes.CONTENT_TYPE_MUSIC).build())
          .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(rate).setChannelMask(mask).build())
          .setBufferSizeInBytes(buf).setTransferMode(AudioTrack.MODE_STREAM).build();
      if (pin != null) t.setPreferredDevice(pin);
      return t;
    } catch (Exception e) { return null; }
  }
}

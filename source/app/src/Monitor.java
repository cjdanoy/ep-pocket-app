package com.danoy.eppocket;

import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import org.json.JSONArray;
import org.json.JSONObject;

/** Monitor mode: K.O. II USB audio in, straight to the chosen output (AAudio, in libmonitor.so). */
public class Monitor {
  static final boolean AVAILABLE;
  static {
    boolean ok;
    try { System.loadLibrary("monitor"); ok = true; } catch (Throwable t) { ok = false; }
    AVAILABLE = ok;
  }
  static native String nStart(int inDev, int outDev);
  static native void nStop();
  static native void nMute(boolean m);
  static native boolean nRecStart(String path);
  static native long nRecStop();
  static native String nState();

  static boolean isUsb(int t) { return t == AudioDeviceInfo.TYPE_USB_DEVICE || t == AudioDeviceInfo.TYPE_USB_HEADSET || t == AudioDeviceInfo.TYPE_USB_ACCESSORY; }
  static boolean isBt(int t) { return t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || t == 26 /* BLE headset */ || t == 27 /* BLE speaker */; }

  static String typeName(int t) {
    if (isUsb(t)) return "USB";
    if (isBt(t)) return "Bluetooth";
    switch (t) {
      case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER: return "Speaker";
      case AudioDeviceInfo.TYPE_BUILTIN_MIC: return "Built-in mic";
      case AudioDeviceInfo.TYPE_WIRED_HEADPHONES: case AudioDeviceInfo.TYPE_WIRED_HEADSET: return "Wired";
      default: return "Other";
    }
  }

  /** {"inputs":[...], "outputs":[...]} with USB inputs and Bluetooth outputs listed first. */
  static String devices(Context c) {
    AudioManager am = c.getSystemService(AudioManager.class);
    JSONObject o = new JSONObject();
    try {
      o.put("inputs", list(am.getDevices(AudioManager.GET_DEVICES_INPUTS), true));
      o.put("outputs", list(am.getDevices(AudioManager.GET_DEVICES_OUTPUTS), false));
    } catch (Exception ignored) {}
    return o.toString();
  }
  private static JSONArray list(AudioDeviceInfo[] ds, boolean in) throws Exception {
    JSONArray first = new JSONArray(), rest = new JSONArray();
    for (AudioDeviceInfo d : ds) {
      int t = d.getType();
      if (t == AudioDeviceInfo.TYPE_TELEPHONY || t == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE || t == 25 /* remote submix */ || t == 18 /* telephony */) continue;
      JSONObject j = new JSONObject().put("id", d.getId()).put("name", String.valueOf(d.getProductName())).put("type", typeName(t));
      if (in ? isUsb(t) : isBt(t)) first.put(j); else rest.put(j);
    }
    for (int i = 0; i < rest.length(); i++) first.put(rest.get(i));
    return first;
  }
}

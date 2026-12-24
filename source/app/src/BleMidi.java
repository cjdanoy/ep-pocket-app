package com.danoy.eppocket;

import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattServer;
import android.bluetooth.BluetoothGattServerCallback;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.AdvertiseCallback;
import android.bluetooth.le.AdvertiseData;
import android.bluetooth.le.AdvertiseSettings;
import android.bluetooth.le.BluetoothLeAdvertiser;
import android.content.Context;
import android.os.ParcelUuid;
import android.os.SystemClock;
import java.io.ByteArrayOutputStream;
import java.util.UUID;

/**
 * Makes the R1 show up as a Bluetooth MIDI device (BLE-MIDI peripheral), like a WIDI.
 * An iPad or Mac connects to it from its Bluetooth MIDI settings; whatever it plays
 * is handed to Listener.onMidi, and send() passes MIDI back to the iPad.
 */
class BleMidi {
  static final UUID SERVICE = UUID.fromString("03B80E5A-EDE8-4B33-A751-6CE34EC4C700");
  static final UUID CHAR = UUID.fromString("7772E5DB-3868-4112-A1A9-F2669D106BF3");
  static final UUID CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");

  interface Listener {
    void onMidi(byte[] msg);
    void onState(String state, String detail);
  }

  private final Context ctx;
  private final Listener out;
  private BluetoothManager mgr;
  private BluetoothGattServer server;
  private BluetoothGattCharacteristic ch;
  private BluetoothLeAdvertiser adv;
  private volatile BluetoothDevice peer;
  private volatile boolean notify;
  private final ByteArrayOutputStream sysex = new ByteArrayOutputStream();
  private boolean inSysex;

  BleMidi(Context c, Listener l) { ctx = c; out = l; }

  boolean running() { return server != null; }

  String start() {
    if (server != null) return "on";
    mgr = (BluetoothManager) ctx.getSystemService(Context.BLUETOOTH_SERVICE);
    BluetoothAdapter a = mgr == null ? null : mgr.getAdapter();
    if (a == null) return "This device has no Bluetooth.";
    if (!a.isEnabled()) return "Turn Bluetooth on first.";
    adv = a.getBluetoothLeAdvertiser();
    if (adv == null || !a.isMultipleAdvertisementSupported())
      return "This device's Bluetooth can't act as a MIDI device (no BLE peripheral support).";
    try {
      server = mgr.openGattServer(ctx, cb);
      if (server == null) return "Couldn't start the Bluetooth MIDI service.";
      BluetoothGattService s = new BluetoothGattService(SERVICE, BluetoothGattService.SERVICE_TYPE_PRIMARY);
      ch = new BluetoothGattCharacteristic(CHAR,
          BluetoothGattCharacteristic.PROPERTY_READ | BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE
              | BluetoothGattCharacteristic.PROPERTY_NOTIFY,
          BluetoothGattCharacteristic.PERMISSION_READ | BluetoothGattCharacteristic.PERMISSION_WRITE);
      ch.addDescriptor(new BluetoothGattDescriptor(CCCD,
          BluetoothGattDescriptor.PERMISSION_READ | BluetoothGattDescriptor.PERMISSION_WRITE));
      s.addCharacteristic(ch);
      server.addService(s);
      AdvertiseSettings set = new AdvertiseSettings.Builder()
          .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
          .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_HIGH)
          .setConnectable(true).setTimeout(0).build();
      AdvertiseData data = new AdvertiseData.Builder()
          .setIncludeDeviceName(false).addServiceUuid(new ParcelUuid(SERVICE)).build();
      AdvertiseData scan = new AdvertiseData.Builder().setIncludeDeviceName(true).build();
      adv.startAdvertising(set, data, scan, advCb);
      return "starting";
    } catch (SecurityException e) {
      stop();
      return "Bluetooth permission is off. Allow Nearby devices for Eepy Pal in Settings.";
    } catch (Exception e) {
      stop();
      return "Bluetooth MIDI failed: " + e.getMessage();
    }
  }

  void stop() {
    try { if (adv != null) adv.stopAdvertising(advCb); } catch (Exception e) { }
    try { if (server != null && peer != null) server.cancelConnection(peer); } catch (Exception e) { }
    try { if (server != null) server.close(); } catch (Exception e) { }
    server = null; peer = null; notify = false;
  }

  String deviceName() {
    try { return mgr.getAdapter().getName(); } catch (Exception e) { return "this device"; }
  }

  private final AdvertiseCallback advCb = new AdvertiseCallback() {
    @Override public void onStartSuccess(AdvertiseSettings s) {
      out.onState("waiting", deviceName());
    }
    @Override public void onStartFailure(int code) {
      out.onState("error", code == ADVERTISE_FAILED_FEATURE_UNSUPPORTED
          ? "This device's Bluetooth can't act as a MIDI device."
          : "Bluetooth advertising failed (code " + code + ").");
    }
  };

  private final BluetoothGattServerCallback cb = new BluetoothGattServerCallback() {
    @Override public void onConnectionStateChange(BluetoothDevice d, int status, int state) {
      if (state == BluetoothProfile.STATE_CONNECTED) {
        if (peer != null && notify && !d.equals(peer)) return;   // the iPad is on: a controller the R1 connects to isn't it
        peer = d;
        String n = null;
        try { n = d.getName(); } catch (SecurityException e) { }
        out.onState("connected", n == null ? "iPad" : n);
      } else if (state == BluetoothProfile.STATE_DISCONNECTED) {
        if (peer != null && !d.equals(peer)) return;
        peer = null; notify = false;
        out.onState("waiting", deviceName());
      }
    }
    @Override public void onCharacteristicReadRequest(BluetoothDevice d, int id, int off, BluetoothGattCharacteristic c) {
      try { server.sendResponse(d, id, BluetoothGatt.GATT_SUCCESS, 0, new byte[0]); } catch (Exception e) { }
    }
    @Override public void onCharacteristicWriteRequest(BluetoothDevice d, int id, BluetoothGattCharacteristic c,
        boolean prepared, boolean needsResponse, int off, byte[] v) {
      if (CHAR.equals(c.getUuid()) && v != null) parse(v);
      if (needsResponse) {
        try { server.sendResponse(d, id, BluetoothGatt.GATT_SUCCESS, 0, null); } catch (Exception e) { }
      }
    }
    @Override public void onDescriptorReadRequest(BluetoothDevice d, int id, int off, BluetoothGattDescriptor de) {
      byte[] v = notify ? BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE : BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE;
      try { server.sendResponse(d, id, BluetoothGatt.GATT_SUCCESS, 0, v); } catch (Exception e) { }
    }
    @Override public void onDescriptorWriteRequest(BluetoothDevice d, int id, BluetoothGattDescriptor de,
        boolean prepared, boolean needsResponse, int off, byte[] v) {
      if (CCCD.equals(de.getUuid())) peer = d;                   // whoever subscribes is the one to send MIDI to
      if (CCCD.equals(de.getUuid())) notify = v != null && v.length > 0 && (v[0] & 1) != 0;
      if (needsResponse) {
        try { server.sendResponse(d, id, BluetoothGatt.GATT_SUCCESS, 0, null); } catch (Exception e) { }
      }
    }
  };

  static int dataLen(int status) {
    int s = status & 0xF0;
    if (s == 0xC0 || s == 0xD0) return 1;
    if (status == 0xF1 || status == 0xF3) return 1;
    if (status == 0xF2) return 2;
    if (status >= 0xF4) return 0;
    return 2;
  }

  /** BLE-MIDI packet: header, then [timestamp] status data... with running status. */
  void parse(byte[] p) {
    int n = p.length, i = 1, status = 0;
    if (n < 2) return;
    while (i < n) {
      int b = p[i] & 0xff;
      if (inSysex) {
        if ((b & 0x80) != 0) {
          // a timestamp byte; the next one decides if the sysex ends
          if (i + 1 < n && (p[i + 1] & 0xff) == 0xF7) {
            sysex.write(0xF7); out.onMidi(sysex.toByteArray()); sysex.reset(); inSysex = false; i += 2; continue;
          }
          if (b == 0xF7) { sysex.write(0xF7); out.onMidi(sysex.toByteArray()); sysex.reset(); inSysex = false; i++; continue; }
          if (i + 1 < n && (p[i + 1] & 0xff) >= 0xF8) { out.onMidi(new byte[] {p[i + 1]}); i += 2; continue; }
          i++; continue;
        }
        if (sysex.size() < 65536) sysex.write(b);
        i++; continue;
      }
      if ((b & 0x80) != 0) {
        i++;                                   // timestamp low byte
        if (i >= n) break;
        b = p[i] & 0xff;
        if ((b & 0x80) != 0) {
          if (b >= 0xF8) { out.onMidi(new byte[] {(byte) b}); i++; continue; }
          if (b == 0xF0) { sysex.reset(); sysex.write(0xF0); inSysex = true; i++; continue; }
          status = b; i++;
          if (dataLen(status) == 0) { out.onMidi(new byte[] {(byte) status}); status = 0; continue; }
        }
      }
      if (status == 0) { i++; continue; }
      int len = dataLen(status);
      if (i + len > n) break;
      byte[] m = new byte[1 + len];
      m[0] = (byte) status;
      for (int k = 0; k < len; k++) m[1 + k] = p[i + k];
      out.onMidi(m);
      i += len;
    }
  }

  /** Send short MIDI messages (no sysex) to the connected iPad. */
  void send(byte[] msg, int off, int count) {
    BluetoothDevice d = peer;
    if (d == null || !notify || server == null || count <= 0 || (msg[off] & 0xff) == 0xF0) return;
    int ms = (int) (SystemClock.uptimeMillis() & 0x1FFF);
    byte[] pkt = new byte[count + 2];
    pkt[0] = (byte) (0x80 | ((ms >> 7) & 0x3F));
    pkt[1] = (byte) (0x80 | (ms & 0x7F));
    System.arraycopy(msg, off, pkt, 2, count);
    try {
      synchronized (this) {
        ch.setValue(pkt);
        server.notifyCharacteristicChanged(d, ch, false);
      }
    } catch (Exception e) { }
  }
}

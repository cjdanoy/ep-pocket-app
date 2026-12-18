package com.danoy.eppocket;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/** Bridge mode: keeps EP Pocket (and its USB <-> Bluetooth MIDI bridge) running with the screen off, like a WIDI dongle. */
public class BridgeService extends Service {
  static volatile boolean running;
  private PowerManager.WakeLock wake;

  @Override public IBinder onBind(Intent i) { return null; }

  @Override public int onStartCommand(Intent i, int flags, int id) {
    NotificationManager nm = getSystemService(NotificationManager.class);
    nm.createNotificationChannel(new NotificationChannel("bridge", "Bridge mode", NotificationManager.IMPORTANCE_LOW));
    PendingIntent open = PendingIntent.getActivity(this, 1, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
    String txt = i == null ? null : i.getStringExtra("text");
    Notification n = new Notification.Builder(this, "bridge").setSmallIcon(getApplicationInfo().icon)
        .setContentTitle("EP Pocket bridge is on").setContentText(txt == null ? "MIDI keeps flowing with the screen off." : txt)
        .setContentIntent(open).setOngoing(true).build();
    try {
      if (Build.VERSION.SDK_INT >= 29) startForeground(8, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
      else startForeground(8, n);
    } catch (Exception e) {
      try { startForeground(8, n); } catch (Exception e2) { stopSelf(); return START_NOT_STICKY; }
    }
    if (wake == null) {
      wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "eppocket:bridge");
      wake.setReferenceCounted(false);
    }
    wake.acquire(12 * 60 * 60 * 1000L);   // at most 12 h, then Android may sleep again
    running = true;
    return START_NOT_STICKY;
  }

  @Override public void onDestroy() {
    running = false;
    if (wake != null && wake.isHeld()) wake.release();
    super.onDestroy();
  }
}

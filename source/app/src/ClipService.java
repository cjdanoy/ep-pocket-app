package com.danoy.eppocket;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

/** Keeps Android's capture permission (MediaProjection) alive so Rabbit Punch can record its own audio. */
public class ClipService extends Service {
  interface Listener { void onProjection(MediaProjection p, String err); }
  static Listener listener;
  static volatile MediaProjection projection;

  @Override public IBinder onBind(Intent i) { return null; }

  @Override public int onStartCommand(Intent i, int flags, int id) {
    NotificationManager nm = getSystemService(NotificationManager.class);
    nm.createNotificationChannel(new NotificationChannel("clip", "Clip capture", NotificationManager.IMPORTANCE_LOW));
    PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
    Notification n = new Notification.Builder(this, "clip").setSmallIcon(getApplicationInfo().icon)
        .setContentTitle("Rabbit Punch can grab clips").setContentText("Only Rabbit Punch's own sound is recorded.")
        .setContentIntent(open).setOngoing(true).build();
    try {
      if (Build.VERSION.SDK_INT >= 29) startForeground(7, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
      else startForeground(7, n);
    } catch (Exception e) { report(null, "Couldn't start the capture service: " + e.getMessage()); stopSelf(); return START_NOT_STICKY; }

    Intent data = i == null ? null : i.getParcelableExtra("data");
    int code = i == null ? 0 : i.getIntExtra("code", 0);
    if (data == null) { report(null, "No capture permission came back."); stopSelf(); return START_NOT_STICKY; }
    try {
      MediaProjection p = getSystemService(MediaProjectionManager.class).getMediaProjection(code, data);
      if (p == null) throw new IllegalStateException("Android said no");
      p.registerCallback(new MediaProjection.Callback() {
        @Override public void onStop() { projection = null; report(null, "stopped"); stopSelf(); }
      }, new Handler(Looper.getMainLooper()));
      projection = p;
      report(p, null);
    } catch (Exception e) { report(null, "Capture permission failed: " + e.getMessage()); stopSelf(); }
    return START_NOT_STICKY;
  }

  private void report(MediaProjection p, String err) { Listener l = listener; if (l != null) l.onProjection(p, err); }

  static void release() { MediaProjection p = projection; projection = null; if (p != null) try { p.stop(); } catch (Exception ignored) {} }

  @Override public void onDestroy() { projection = null; super.onDestroy(); }
}

package com.danoy.eepyears;

import android.app.*;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.*;

/** Keeps recording, routing and playback going with the screen off or another app in front. */
public class RecService extends Service {
  private static volatile RecService me; private static volatile String shown = ""; private PowerManager.WakeLock wl;
  private static final Handler ui = new Handler(Looper.getMainLooper());

  /** Starts, updates or ends the service to match what the engine is doing. */
  static void sync(Context c) { ui.post(() -> now(c)); }
  private static void now(Context c) {
    Engine e = Engine.I; boolean need = e.busy() || e.kept() || ear() || !e.playing.isEmpty() || Engine.proj != null;
    if (!need) { RecService s = me; if (s != null && s.ready) { me = null; shown = ""; s.stopForeground(true); s.stopSelf(); } return; }
    String s = text() + Engine.I.busy(); if (me != null) { if (!s.equals(shown)) me.show(); return; }
    try { c.startForegroundService(new Intent(c, RecService.class)); } catch (Exception ignored) { }
  }
  private static boolean ear() { return Engine.I.isLive() && Engine.I.always(); }
  private static String text() { Engine e = Engine.I; return e.rec ? (e.paused ? "Paused" : "● Recording") : e.waiting ? "Listening for sound" : e.mon ? "Routing sound" : !e.playing.isEmpty() ? "Playing" : ear() ? "Listening: last " + e.cfg.optInt("pre", 30) + " s in memory only" : e.holding ? "Keeping the K.O. II listening" : "Ready"; }

  @Override public IBinder onBind(Intent i) { return null; }
  @Override public void onCreate() { super.onCreate(); me = this; getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel("rec", "Recording", NotificationManager.IMPORTANCE_LOW)); wl = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ears:rec"); wl.setReferenceCounted(false); }
  private int types; private boolean ready;
  private void show() {
    Engine e = Engine.I; shown = text() + e.busy(); Notification.Builder b = new Notification.Builder(this, "rec").setSmallIcon(R.drawable.tile).setContentTitle("Eepy Ears").setContentText(text()).setOngoing(true).setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE));
    if (e.rec) { b.addAction(act("Stop", "stop")); b.addAction(act("Mark", "mark")); b.addAction(act(e.paused ? "Resume" : "Pause", "pause")); } else if (e.busy() || e.holding || ear() || !e.playing.isEmpty()) { if (ear()) b.addAction(act("Save what it heard", "grab")); b.addAction(act("Stop", "off")); }
    Notification n = b.build();
    int t = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK; if (checkSelfPermission("android.permission.RECORD_AUDIO") == 0 && Build.VERSION.SDK_INT >= 30) t |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE; if (consent != null || Engine.proj != null) t |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION; t |= types & ~ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION;   // a screen-capture type may not outlive its permission
    if (ready && t == types) getSystemService(NotificationManager.class).notify(3, n);
    else { types = t;
    try { if (Build.VERSION.SDK_INT >= 29) startForeground(3, n, types); else startForeground(3, n); } catch (Exception x) { try { if (Build.VERSION.SDK_INT >= 29) startForeground(3, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK); } catch (Exception ignored) { } } }
    if (e.busy() || e.kept() || ear()) wl.acquire(24 * 3600_000L); else if (wl.isHeld()) wl.release();
  }
  private Notification.Action act(String label, String what) { return new Notification.Action.Builder(null, label, PendingIntent.getService(this, what.hashCode(), new Intent(this, RecService.class).setAction(what), PendingIntent.FLAG_IMMUTABLE)).build(); }

  /** Android's "record what's playing" permission: the service has to be up before it can be used. */
  static Intent consent; static Runnable onProj;
  static void capture(Context c, Intent data) { consent = data; c.startForegroundService(new Intent(c, RecService.class).setAction("proj")); }

  @Override public int onStartCommand(Intent i, int f, int id) {
    String a = i == null || i.getAction() == null ? "" : i.getAction(); Engine e = Engine.I; show(); ready = true;
    if (a.equals("stop")) e.stopRec(); else if (a.equals("mark")) e.mark(); else if (a.equals("grab")) grab(this); else if (a.equals("pause")) e.pause(); else if (a.equals("off")) { e.stopPlay(); e.hold(false); e.idle(); }
    else if (a.equals("proj") && consent != null) {
      try {
        MediaProjection p = getSystemService(MediaProjectionManager.class).getMediaProjection(Activity.RESULT_OK, consent);
        p.registerCallback(new MediaProjection.Callback() { @Override public void onStop() { Engine.proj = null; if ("apps".equals(Engine.I.cfg.optString("src")) && Engine.I.isLive()) Engine.I.lost(); sync(RecService.this); } }, ui); Engine.proj = p;
      } catch (Exception x) { Engine.proj = null; }
      consent = null; Runnable r = onProj; onProj = null; if (r != null) r.run();
    }
    sync(this); return START_NOT_STICKY;
  }
  /** Grab from outside the app (notification, tile, icon): says what happened, since there is no screen to show it. */
  static boolean grab(Context c) { String r = Engine.I.grab(); boolean ok = r.equals("ok"); android.widget.Toast.makeText(c, ok ? "Saved what it just heard" : r, android.widget.Toast.LENGTH_SHORT).show(); return ok; }

  @Override public void onDestroy() { if (me == this) { me = null; shown = ""; } if (wl.isHeld()) wl.release(); super.onDestroy(); }
}

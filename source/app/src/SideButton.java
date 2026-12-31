package com.danoy.eppocket;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.accessibility.AccessibilityEvent;

/** The R1's side button around the home screen. It only listens: every press still goes on to R1-Muse, which keeps hold-to-talk
 *  and its own double tap. On the home screen a tap turns the screen off and a double tap opens an app; on Muse's main screen a tap
 *  comes home. Muse waits 400 ms after a tap before it locks the screen, and does "back" instead if it's no longer in front, so
 *  coming home sooner than that is enough. Sees which app is in front, never what's on the screen (no window content access). */
public class SideButton extends AccessibilityService {
  static final int TAP = 300, PAIR = 230;      // Muse calls 300 ms a hold; PAIR leaves time to come home before Muse's 400 ms
  private final Handler ui = new Handler(Looper.getMainLooper());
  private boolean museFront, second, registered;
  private long down, acceptAfter;
  private int where;                            // where the press began: 1 = home screen, 2 = Muse's main screen, 0 = anywhere else
  private Runnable pending;
  private final BroadcastReceiver screen = new BroadcastReceiver() {
    @Override public void onReceive(Context c, Intent i) { acceptAfter = SystemClock.uptimeMillis(); drop(); }     // the press that wakes the R1 isn't a tap
  };

  @Override protected void onServiceConnected() {
    AccessibilityServiceInfo i = getServiceInfo();
    if (i != null) { i.flags |= AccessibilityServiceInfo.FLAG_REQUEST_FILTER_KEY_EVENTS; setServiceInfo(i); }
    acceptAfter = SystemClock.uptimeMillis();
    if (registered) return;
    IntentFilter f = new IntentFilter(Intent.ACTION_SCREEN_ON);
    f.addAction(Intent.ACTION_SCREEN_OFF); f.addAction(Intent.ACTION_USER_PRESENT);
    registerReceiver(screen, f); registered = true;
  }
  @Override public void onDestroy() { drop(); if (registered) { registered = false; unregisterReceiver(screen); } super.onDestroy(); }
  @Override public void onInterrupt() { drop(); }

  @Override public void onAccessibilityEvent(AccessibilityEvent e) {
    if (e.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED || e.getPackageName() == null) return;
    String p = e.getPackageName().toString(), c = String.valueOf(e.getClassName());
    if ("com.android.systemui".equals(p)) return;                                   // the shade over an app doesn't change which app it is
    if (!MainActivity.MUSE_PKG.equals(p)) museFront = false;
    else if (c.startsWith("dev.cameronpak.")) museFront = c.endsWith(".MainActivity");    // its camera and clock use the button themselves; dialogs change nothing
  }

  @Override protected boolean onKeyEvent(KeyEvent e) {
    if (e.getKeyCode() != KeyEvent.KEYCODE_PAIRING) return false;
    if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) {
      second = pending != null; drop();
      down = e.getDownTime();
      where = !awake() || down <= acceptAfter ? 0 : HomeActivity.frontSince > 0 && HomeActivity.frontSince < down ? 1 : museFront && HomeActivity.frontSince == 0 ? 2 : 0;
    } else if (e.getAction() == KeyEvent.ACTION_UP && e.getDownTime() == down) {
      boolean tap = !e.isCanceled() && e.getEventTime() - down < TAP, pair = second;
      second = false;
      if (!tap || where == 0) return false;
      if (pair) { if (where == 1) ui.postDelayed(this::openDouble, 120); return false; }                    // after any "back" Muse sends for the same tap; on Muse itself a double tap is Muse's own
      final int w = where; final long d = down;
      pending = () -> { pending = null; if (d > acceptAfter && awake()) act(w); };
      ui.postDelayed(pending, PAIR);
    }
    return false;                                                                   // never taken: Muse and Eepy Pal get every press
  }
  private void drop() { if (pending != null) { ui.removeCallbacks(pending); pending = null; } }
  private boolean awake() { PowerManager p = getSystemService(PowerManager.class); return p != null && p.isInteractive(); }

  private void act(int w) {
    if (w == 1) { if (HomeActivity.frontSince > 0) performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN); return; }
    // Only when this is the home app: with Muse as home, a tap there keeps turning the screen off.
    if (!museFront || !getPackageName().equals(HomeActivity.currentHome(getPackageManager()))) return;
    try { startActivity(new Intent(this, HomeActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
    catch (Exception ex) { performGlobalAction(GLOBAL_ACTION_HOME); }
  }
  private void openDouble() {
    Intent i = doubleIntent(this);
    if (i != null) try { startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)); } catch (Exception ignored) { }
  }
  /** The app picked for the double tap, or else Hoptics, or else the R1's camera app, or else Muse. */
  static Intent doubleIntent(Context c) {
    PackageManager pm = c.getPackageManager();
    ComponentName n = ComponentName.unflattenFromString(prefs(c).getString("double", ""));
    if (n != null) { Intent i = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setComponent(n); if (i.resolveActivity(pm) != null) return i; }
    Intent hop = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setComponent(new ComponentName("com.danoy.hoptics", "com.danoy.hoptics.MainActivity")); if (hop.resolveActivity(pm) != null) return hop;
    Intent cam = new Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA);
    ResolveInfo r = pm.resolveActivity(cam, PackageManager.MATCH_DEFAULT_ONLY);
    return r != null && r.activityInfo != null ? cam : HomeActivity.museIntent(pm);
  }
  private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("home", Context.MODE_PRIVATE); }

  private static ComponentName me(Context c) { return new ComponentName(c, SideButton.class); }
  static boolean isOn(Context c) {
    String on = Settings.Secure.getString(c.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
    if (on != null) for (String s : on.split(":")) if (me(c).equals(ComponentName.unflattenFromString(s))) return true;
    return false;
  }
  /** Only from the user's tap on "Turn on the side button". Without the one-time adb grant it opens Android's own switch instead. */
  static void turnOn(Context c) {
    if (isOn(c)) return;
    if (c.checkSelfPermission("android.permission.WRITE_SECURE_SETTINGS") == PackageManager.PERMISSION_GRANTED) try {
      String on = Settings.Secure.getString(c.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
      Settings.Secure.putString(c.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, (on == null || on.isEmpty() ? "" : on + ":") + me(c).flattenToString());
      Settings.Secure.putInt(c.getContentResolver(), Settings.Secure.ACCESSIBILITY_ENABLED, 1);
      return;
    } catch (Exception ignored) { }
    try { c.startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) { }
  }
}

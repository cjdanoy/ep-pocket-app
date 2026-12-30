package com.danoy.eppocket;

import android.app.Activity;
import android.app.role.RoleManager;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/** Eepy OS: the R1's home screen. A clock, every installed app, and Eepy Pal / Muse / Settings always at the bottom.
 *  Runs in its own ":home" process so it never shares a thread with the sequencer and survives an Eepy Pal crash. */
public class HomeActivity extends Activity {
  static final String BASE = "https://" + MainActivity.HOST + "/";
  static final int REQ_ROLE = 1;
  /** When this screen last came to the front, or 0 while it isn't. SideButton reads it (same process). */
  static volatile long frontSince;
  private static boolean suffixed;
  private final Handler ui = new Handler(Looper.getMainLooper());
  private WebView web;
  private SharedPreferences prefs;
  private long asked;
  private final BroadcastReceiver pkgs = new BroadcastReceiver() {
    @Override public void onReceive(Context c, Intent i) { js("window.__apps&&__apps()"); }
  };
  private final Runnable giveBack = this::giveMuseItsButton;

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    if (!suffixed) { suffixed = true; if (Build.VERSION.SDK_INT >= 28) try { WebView.setDataDirectorySuffix("home"); } catch (IllegalStateException ignored) { } }
    prefs = getSharedPreferences("home", MODE_PRIVATE);
    getWindow().setStatusBarColor(Color.rgb(20, 20, 20));
    getWindow().setNavigationBarColor(Color.rgb(20, 20, 20));
    IntentFilter f = new IntentFilter(Intent.ACTION_PACKAGE_ADDED);
    f.addAction(Intent.ACTION_PACKAGE_REMOVED); f.addAction(Intent.ACTION_PACKAGE_CHANGED); f.addDataScheme("package");
    registerReceiver(pkgs, f);
    makeWeb();
  }

  private void makeWeb() {
    web = new WebView(this);
    web.setBackgroundColor(Color.rgb(20, 20, 20));
    web.setOverScrollMode(View.OVER_SCROLL_NEVER);
    web.setVerticalScrollBarEnabled(false);
    web.getSettings().setJavaScriptEnabled(true);
    web.getSettings().setTextZoom(100);
    web.addJavascriptInterface(new Bridge(), "HomeNative");
    web.setWebViewClient(new WebViewClient() {
      @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
        Uri u = r.getUrl();
        if (!MainActivity.HOST.equals(u.getHost()) || u.getPath() == null) return none();
        String p = u.getPath();
        if ("/icon".equals(p)) return icon(u.getQueryParameter("c"));
        if (!"/home.html".equals(p) && !"/PocketPixel.ttf".equals(p)) return none();
        try { return new WebResourceResponse(p.endsWith("html") ? "text/html" : "font/ttf", "utf-8", getAssets().open(p.substring(1))); }
        catch (IOException e) { return none(); }
      }
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
      // Android may kill the page to free memory: put up a fresh one instead of crashing the home screen.
      @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
        if (v == web) { v.destroy(); makeWeb(); }
        return true;
      }
    });
    setContentView(web);
    web.loadUrl(BASE + "home.html");
  }
  private static WebResourceResponse none() {
    WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
    r.setStatusCodeAndReasonPhrase(404, "Not Found");
    return r;
  }
  private WebResourceResponse icon(String c) {
    try {
      ComponentName n = ComponentName.unflattenFromString(c);
      Drawable d = getPackageManager().getActivityIcon(n);
      int s = 144;
      Bitmap m = Bitmap.createBitmap(s, s, Bitmap.Config.ARGB_8888);
      d.setBounds(0, 0, s, s); d.draw(new Canvas(m));
      ByteArrayOutputStream o = new ByteArrayOutputStream();
      m.compress(Bitmap.CompressFormat.PNG, 100, o); m.recycle();
      return new WebResourceResponse("image/png", null, new ByteArrayInputStream(o.toByteArray()));
    } catch (Exception e) { return none(); }
  }
  private void js(String s) { ui.post(() -> { if (web != null) web.evaluateJavascript(s, null); }); }

  @Override protected void onResume() {
    super.onResume(); web.onResume(); frontSince = android.os.SystemClock.uptimeMillis();
    js("window.__resume&&__resume()");
    ui.removeCallbacks(giveBack); ui.postDelayed(giveBack, 2000);
  }
  @Override protected void onPause() { frontSince = 0; ui.removeCallbacks(giveBack); web.onPause(); super.onPause(); }
  @Override protected void onDestroy() {
    try { unregisterReceiver(pkgs); } catch (Exception ignored) { }
    if (web != null) { web.destroy(); web = null; }
    super.onDestroy();
  }
  @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); js("window.__home&&__home()"); }
  @Override public void onBackPressed() { js("window.__home&&__home()"); }            // nothing is behind the home screen
  @Override public void onWindowFocusChanged(boolean on) {
    super.onWindowFocusChanged(on);
    if (on) getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
  }
  @Override public boolean dispatchKeyEvent(KeyEvent e) {
    int d = MainActivity.wheelDir(e.getKeyCode());
    if (d == 0) return super.dispatchKeyEvent(e);
    if (e.getAction() == KeyEvent.ACTION_DOWN) js("window.__wheel&&__wheel(" + d + ")");
    return true;
  }

  /** If Eepy Pal was killed while it had Muse's side button (a crash or an update), ask it to hand the button back. */
  private void giveMuseItsButton() {
    try {
      String on = Settings.Secure.getString(getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
      if (on != null && on.contains(MainActivity.MUSE_PKG + "/")) return;
      sendBroadcast(new Intent(this, MuseBack.class));
    } catch (Exception ignored) { }
  }

  /** Muse opens from its own icon when it has one, or from its home entry when that's all it has. */
  static Intent museIntent(PackageManager pm) {
    Intent l = pm.getLaunchIntentForPackage(MainActivity.MUSE_PKG);
    if (l != null) return l;
    List<ResolveInfo> h = pm.queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).setPackage(MainActivity.MUSE_PKG), 0);
    if (h.isEmpty()) return null;
    ActivityInfo a = h.get(0).activityInfo;
    return new Intent(Intent.ACTION_MAIN).setClassName(a.packageName, a.name);
  }
  static String currentHome(PackageManager pm) {
    ResolveInfo r = pm.resolveActivity(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), PackageManager.MATCH_DEFAULT_ONLY);
    return r == null || r.activityInfo == null ? "" : r.activityInfo.packageName;
  }
  /** Android's own "make this your home app?" box, or its home app list where there's no such box. */
  static void askHome(Activity a, int req) {
    try {
      if (Build.VERSION.SDK_INT >= 29) {
        RoleManager rm = a.getSystemService(RoleManager.class);
        if (rm != null && rm.isRoleAvailable(RoleManager.ROLE_HOME) && !rm.isRoleHeld(RoleManager.ROLE_HOME)) { a.startActivityForResult(rm.createRequestRoleIntent(RoleManager.ROLE_HOME), req); return; }
      }
    } catch (Exception ignored) { }
    homeList(a);
  }
  static void homeList(Activity a) { try { a.startActivity(new Intent(Settings.ACTION_HOME_SETTINGS)); } catch (Exception ignored) { } }
  @Override protected void onActivityResult(int req, int res, Intent d) {
    super.onActivityResult(req, res, d);
    // Android says no by itself, without showing the box, after "don't ask again": open the list instead.
    if (req == REQ_ROLE && res != RESULT_OK && System.currentTimeMillis() - asked < 700) homeList(this);
    js("window.__resume&&__resume()");
  }

  private boolean go(Intent i) {
    if (i == null) return false;
    try { startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)); return true; } catch (Exception e) { return false; }
  }

  class Bridge {
    /** [{c: component, p: package, n: name, v: version stamp for the icon}] */
    @JavascriptInterface public String apps() {
      JSONArray out = new JSONArray();
      PackageManager pm = getPackageManager();
      for (ResolveInfo r : pm.queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)) {
        try {
          ActivityInfo a = r.activityInfo;
          long v = 0; try { v = pm.getPackageInfo(a.packageName, 0).lastUpdateTime; } catch (Exception ignored) { }
          out.put(new JSONObject().put("c", new ComponentName(a.packageName, a.name).flattenToString()).put("p", a.packageName).put("n", String.valueOf(r.loadLabel(pm))).put("v", v));
        } catch (Exception ignored) { }
      }
      return out.toString();
    }
    /** {self, muse: Muse's component or "", settings: ditto, home: this is the home app, h24} */
    @JavascriptInterface public String info() {
      try {
        PackageManager pm = getPackageManager();
        Intent m = museIntent(pm);
        ComponentName s = new Intent(Settings.ACTION_SETTINGS).resolveActivity(pm);
        return new JSONObject().put("self", new ComponentName(HomeActivity.this, MainActivity.class).flattenToString())
            .put("muse", m == null || m.getComponent() == null ? "" : m.getComponent().flattenToString())
            .put("settings", s == null ? "" : s.flattenToString())
            .put("side", SideButton.isOn(HomeActivity.this)).put("dbl", dbl()).put("home", getPackageName().equals(currentHome(pm))).put("h24", android.text.format.DateFormat.is24HourFormat(HomeActivity.this)).toString();
      } catch (Exception e) { return "{}"; }
    }
    @JavascriptInterface public boolean open(String c) {
      ComponentName n = c == null ? null : ComponentName.unflattenFromString(c);
      return n != null && go(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setComponent(n));
    }
    @JavascriptInterface public boolean eepy() { return go(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setClass(HomeActivity.this, MainActivity.class)); }
    @JavascriptInterface public boolean muse() { return go(museIntent(getPackageManager())); }
    @JavascriptInterface public boolean settings() { return go(new Intent(Settings.ACTION_SETTINGS)); }
    @JavascriptInterface public boolean appInfo(String pkg) { return go(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + pkg))); }
    private String dbl() { Intent i = SideButton.doubleIntent(HomeActivity.this); ComponentName n = i == null ? null : i.resolveActivity(getPackageManager()); return n == null ? "" : n.flattenToString(); }
    @JavascriptInterface public void sideOn() { ui.post(() -> { SideButton.turnOn(HomeActivity.this); js("window.__resume&&__resume()"); }); }
    @JavascriptInterface public void makeHome() { ui.post(() -> { asked = System.currentTimeMillis(); askHome(HomeActivity.this, REQ_ROLE); }); }
    @JavascriptInterface public String get(String k) { return prefs.getString(k, ""); }
    @JavascriptInterface public void set(String k, String v) { prefs.edit().putString(k, v).apply(); }
  }
}

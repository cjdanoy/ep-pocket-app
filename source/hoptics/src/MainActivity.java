package com.danoy.hoptics;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.*;
import android.net.Uri;
import android.os.*;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/** Hoptics: the retro camera. The page draws everything; this side has the camera permission, the R1's camera motor, picture files,
 *  the internet search and a small browser for grabbing any picture on the web. */
public class MainActivity extends Activity {
  private static final String HOST = "hoptics.local", MOTOR = "/sys/devices/platform/step_motor_ms35774/orientation"; private static final int PERM = 1, OPEN = 2, MAX = 1600;
  private final Handler ui = new Handler(Looper.getMainLooper()); private static final ExecutorService work = Executors.newFixedThreadPool(2), motor = Executors.newSingleThreadExecutor();
  private FrameLayout root; private WebView web, net; private LinearLayout netBox; private SharedPreferences prefs; private File dir; private PermissionRequest ask;

  @SuppressLint("SetJavaScriptEnabled") @Override protected void onCreate(Bundle b) {
    super.onCreate(b); prefs = getSharedPreferences("hoptics", MODE_PRIVATE); dir = new File(getFilesDir(), "photos"); dir.mkdirs();
    getWindow().setStatusBarColor(Color.BLACK); getWindow().setNavigationBarColor(Color.BLACK); root = new FrameLayout(this); root.setBackgroundColor(Color.BLACK);
    web = new WebView(this); web.setBackgroundColor(Color.BLACK); web.setOverScrollMode(View.OVER_SCROLL_NEVER); WebSettings s = web.getSettings(); s.setJavaScriptEnabled(true); s.setTextZoom(100); s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setMediaPlaybackRequiresUserGesture(false);
    web.addJavascriptInterface(new Bridge(), "H");
    web.setWebChromeClient(new WebChromeClient() { @Override public void onPermissionRequest(PermissionRequest r) { ui.post(() -> { boolean cam = Arrays.asList(r.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE) && HOST.equals(r.getOrigin().getHost()); if (!cam) { r.deny(); return; } if (has()) r.grant(new String[] {PermissionRequest.RESOURCE_VIDEO_CAPTURE}); else { ask = r; requestPermissions(new String[] {"android.permission.CAMERA"}, PERM); } }); } });
    web.setWebViewClient(new WebViewClient() {
      @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
        Uri u = r.getUrl(); String p = u.getPath() == null ? "" : u.getPath(); if (!HOST.equals(u.getHost())) return "https".equals(u.getScheme()) ? null : none();
        try { if (p.equals("/index.html") || p.equals("/filters.js") || p.equals("/PocketPixel.ttf")) return new WebResourceResponse(p.endsWith("html") ? "text/html" : p.endsWith("js") ? "text/javascript" : "font/ttf", "utf-8", getAssets().open(p.substring(1))); if (p.matches("/p/[a-z0-9]+\\.jpg")) return new WebResourceResponse("image/jpeg", null, new FileInputStream(new File(dir, p.substring(3)))); } catch (IOException ignored) { }
        return none();
      }
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
      @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { recreate(); return true; }
    });
    root.addView(web, new FrameLayout.LayoutParams(-1, -1)); setContentView(root); web.loadUrl("https://" + HOST + "/index.html"); take(getIntent());
  }
  private static WebResourceResponse none() { return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, new ByteArrayInputStream(new byte[0])); }
  @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); setIntent(i); take(i); }
  @SuppressWarnings("deprecation") private void take(Intent i) { if (i == null || !Intent.ACTION_SEND.equals(i.getAction()) || i.getBooleanExtra("taken", false)) return; i.putExtra("taken", true); Uri u = i.getParcelableExtra(Intent.EXTRA_STREAM); if (u != null && "content".equals(u.getScheme())) bring(u); }
  @Override protected void onStart() { super.onStart(); js("window.__shown&&__shown(true)"); }
  @Override protected void onStop() { js("window.__shown&&__shown(false)"); aim(90); super.onStop(); }
  @Override protected void onDestroy() { shutNet(); if (web != null) { web.destroy(); web = null; } super.onDestroy(); }
  @Override public void onWindowFocusChanged(boolean on) { super.onWindowFocusChanged(on); if (on) root.setSystemUiVisibility(View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY); }
  private boolean has() { return checkSelfPermission("android.permission.CAMERA") == PackageManager.PERMISSION_GRANTED; }
  @Override public void onRequestPermissionsResult(int c, String[] p, int[] g) { PermissionRequest r = ask; ask = null; if (r != null) { if (has()) r.grant(new String[] {PermissionRequest.RESOURCE_VIDEO_CAPTURE}); else r.deny(); } }
  private void js(String s) { ui.post(() -> { if (web != null) web.evaluateJavascript(s, null); }); }
  private static String q(String s) { return JSONObject.quote(s == null ? "" : s); }
  private void said(String s) { js("window.__said&&__said(" + q(s) + ")"); }
  static boolean r1() { return Build.MODEL.toLowerCase(Locale.US).contains("r1"); }

  private long side;
  @Override public boolean dispatchKeyEvent(KeyEvent e) {
    int k = e.getKeyCode(), d = k == KeyEvent.KEYCODE_DPAD_UP || k == KeyEvent.KEYCODE_PAGE_UP ? 1 : k == KeyEvent.KEYCODE_DPAD_DOWN || k == KeyEvent.KEYCODE_PAGE_DOWN ? -1 : 0; if (r1() && d == 0) d = k == KeyEvent.KEYCODE_VOLUME_UP ? 1 : k == KeyEvent.KEYCODE_VOLUME_DOWN ? -1 : 0;
    boolean down = e.getAction() == KeyEvent.ACTION_DOWN;
    if (d != 0) { if (down) { if (net != null) net.scrollBy(0, -d * net.getHeight() / 4); else js("window.__wheel&&__wheel(" + d + ")"); } return true; }
    if (!r1() && k == KeyEvent.KEYCODE_VOLUME_DOWN && net == null) { if (down && e.getRepeatCount() == 0) js("window.__shoot&&__shoot()"); return true; }
    if (k == KeyEvent.KEYCODE_PAIRING || k == KeyEvent.KEYCODE_BACK) { if (down && e.getRepeatCount() == 0) side = SystemClock.uptimeMillis(); else if (!down && !e.isCanceled()) { if (net != null) { if (net.canGoBack()) net.goBack(); else shutNet(); } else js("window.__side&&__side(" + (SystemClock.uptimeMillis() - side) + ")"); } return true; }
    return super.dispatchKeyEvent(e);
  }

  /* ---------- the R1's camera sits on a motor: 180 looks out, 0 looks at you, 90 is folded away ---------- */
  private static volatile int aimed = -1;
  private void aim(int deg) {
    if (!new File(MOTOR).exists() && !r1()) return;
    motor.execute(() -> {
      if (aimed == deg) return; boolean ok = false; try (FileOutputStream o = new FileOutputStream(MOTOR)) { o.write((deg + "\n").getBytes()); ok = true; } catch (IOException ignored) { }
      if (!ok) try { java.lang.Process p = new ProcessBuilder("su", "-c", "echo " + deg + " > " + MOTOR).redirectErrorStream(true).start(); if (p.waitFor(6, java.util.concurrent.TimeUnit.SECONDS)) ok = p.exitValue() == 0; else p.destroy(); } catch (Exception ignored) { }
      if (ok) aimed = deg; final boolean x = ok; if (deg != 90) js("window.__aimed&&__aimed(" + x + ")");
    });
  }

  /* ---------- pictures ---------- */
  private static String id() { return Long.toString(System.currentTimeMillis(), 36) + Integer.toString(new Random().nextInt(1296), 36); }
  /** Any picture in, a sensible upright JPEG out, so a 50 megapixel photo can't sink the app. */
  private static void shrink(File in, File out) throws IOException {
    Bitmap b;
    if (Build.VERSION.SDK_INT >= 28) b = ImageDecoder.decodeBitmap(ImageDecoder.createSource(in), (d, i, s) -> { int w = i.getSize().getWidth(), h = i.getSize().getHeight(); double k = Math.min(1, (double) MAX / Math.max(w, h)); d.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE); if (k < 1) d.setTargetSize(Math.max(1, (int) (w * k)), Math.max(1, (int) (h * k))); });
    else { BitmapFactory.Options o = new BitmapFactory.Options(); o.inJustDecodeBounds = true; BitmapFactory.decodeFile(in.getPath(), o); o.inSampleSize = 1; while (Math.max(o.outWidth, o.outHeight) / o.inSampleSize > MAX) o.inSampleSize *= 2; o.inJustDecodeBounds = false; b = BitmapFactory.decodeFile(in.getPath(), o); }
    if (b == null) throw new IOException("That isn't a picture Hoptics can read"); Bitmap c = Bitmap.createBitmap(b.getWidth(), b.getHeight(), Bitmap.Config.ARGB_8888); Canvas x = new Canvas(c); x.drawColor(Color.WHITE); x.drawBitmap(b, 0, 0, null); b.recycle();
    try (FileOutputStream o = new FileOutputStream(out)) { if (!c.compress(Bitmap.CompressFormat.JPEG, 92, o)) throw new IOException("Couldn't save it"); } finally { c.recycle(); }
  }
  interface Get { void to(File f) throws Exception; }
  private void add(String what, String name, String credit, Get g) {
    js("window.__busy&&__busy(" + q(what) + ")");
    work.execute(() -> { File t = null; String i = id(); try { t = File.createTempFile("in", ".tmp", getCacheDir()); g.to(t); shrink(t, new File(dir, i + ".jpg")); js("window.__got&&__got(" + q(i) + "," + q(name) + "," + q(credit) + ")"); } catch (Exception e) { new File(dir, i + ".jpg").delete(); said(e instanceof IOException && e.getMessage() != null && !(e instanceof java.net.UnknownHostException) && !e.getClass().getName().contains("ImageDecoder") ? e.getMessage() : e instanceof java.net.UnknownHostException ? "No internet" : "That picture didn't open"); } finally { if (t != null) t.delete(); js("window.__busy&&__busy('')"); } });
  }
  private void bring(Uri u) { ui.postDelayed(() -> add("Opening", "", "", f -> { try (InputStream i = getContentResolver().openInputStream(u); OutputStream o = new FileOutputStream(f)) { if (i == null) throw new IOException("That picture is gone"); Web.pump(i, o, 80_000_000); } }), web.getProgress() == 100 ? 0 : 1200); }
  @Override protected void onActivityResult(int c, int r, Intent d) { super.onActivityResult(c, r, d); if (c == OPEN && r == RESULT_OK && d != null && d.getData() != null) bring(d.getData()); }
  private static byte[] jpg(String data) { return Base64.decode(data.substring(data.indexOf(',') + 1), Base64.DEFAULT); }

  /* ---------- the whole web: a plain browser where holding a picture grabs it. It has no way into the rest of the app. ---------- */
  private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
  @SuppressLint("SetJavaScriptEnabled") private void openNet(String url) {
    shutNet(); netBox = new LinearLayout(this); netBox.setOrientation(LinearLayout.VERTICAL); netBox.setBackgroundColor(Color.BLACK); LinearLayout bar = new LinearLayout(this); bar.setGravity(Gravity.CENTER_VERTICAL); bar.setBackgroundColor(Color.rgb(255, 90, 31));
    TextView x = new TextView(this), t = new TextView(this); x.setText("✕"); x.setContentDescription("Close"); x.setTextColor(Color.BLACK); x.setTextSize(18); x.setGravity(Gravity.CENTER); x.setOnClickListener(v -> shutNet()); t.setText("Hold a picture to grab it"); t.setTextColor(Color.BLACK); t.setTextSize(13); t.setSingleLine(true);
    bar.addView(x, new LinearLayout.LayoutParams(dp(44), dp(36))); bar.addView(t, new LinearLayout.LayoutParams(0, -2, 1)); netBox.addView(bar, new LinearLayout.LayoutParams(-1, dp(36)));
    net = new WebView(this); WebSettings s = net.getSettings(); s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setBuiltInZoomControls(true); s.setDisplayZoomControls(false);
    net.setWebViewClient(new WebViewClient() { @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { String c = r.getUrl().getScheme(); return !"https".equals(c) && !"http".equals(c); } @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { ui.post(MainActivity.this::shutNet); return true; } });
    net.setOnLongClickListener(v -> { WebView.HitTestResult h = net.getHitTestResult(); int k = h.getType(); if (k == WebView.HitTestResult.IMAGE_TYPE) { grab(h.getExtra()); return true; } if (k == WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE) { String fall = h.getExtra(); Message m = new Handler(Looper.getMainLooper(), n -> { String src = n.getData().getString("src"); grab(src == null || src.isEmpty() ? fall : src); return true; }).obtainMessage(); net.requestFocusNodeHref(m); return true; } return false; });
    netBox.addView(net, new LinearLayout.LayoutParams(-1, 0, 1)); root.addView(netBox, new FrameLayout.LayoutParams(-1, -1)); net.requestFocus(); net.loadUrl(url);
  }
  private void grab(String u) {
    if (u == null) return; boolean data = u.startsWith("data:image/"); if (!data && !u.startsWith("https://") && !u.startsWith("http://")) { Toast.makeText(this, "Can't grab that one. Open it bigger, then hold it.", Toast.LENGTH_LONG).show(); return; }
    String from = net == null || net.getUrl() == null ? "" : String.valueOf(Uri.parse(net.getUrl()).getHost()); shutNet();
    add("Grabbing", "", from, f -> { if (data) { int c = u.indexOf(','); if (c < 0) throw new IOException("That picture didn't open"); String b = Uri.decode(u.substring(c + 1)); if (!u.substring(0, c).endsWith(";base64")) throw new IOException("That kind of picture can't be grabbed"); try (FileOutputStream o = new FileOutputStream(f)) { o.write(Base64.decode(b, Base64.DEFAULT)); } } else Web.save(u.replaceFirst("^http://", "https://"), f); });
  }
  private void shutNet() { if (netBox != null) root.removeView(netBox); if (net != null) { net.stopLoading(); net.destroy(); } net = null; netBox = null; }

  class Bridge {
    @JavascriptInterface public String version() { try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception e) { return ""; } }
    @JavascriptInterface public boolean r1() { return MainActivity.r1(); }
    @JavascriptInterface public String get(String k) { return prefs.getString(k, ""); }
    @JavascriptInterface public void set(String k, String v) { prefs.edit().putString(k, v).apply(); }
    @JavascriptInterface public void aim(int deg) { if (deg == 0 || deg == 90 || deg == 180) MainActivity.this.aim(deg); }
    /** A photo from the camera: saved without its filter, so the filter can change later. */
    @JavascriptInterface public String put(String data) { String i = id(); try (FileOutputStream o = new FileOutputStream(new File(dir, i + ".jpg"))) { o.write(jpg(data)); return i; } catch (Exception e) { return ""; } }
    @JavascriptInterface public void del(String i) { if (i.matches("[a-z0-9]+")) new File(dir, i + ".jpg").delete(); }
    @JavascriptInterface public void pick() { ui.post(() -> { try { startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*"), OPEN); } catch (Exception e) { said("No picture picker here"); } }); }
    @JavascriptInterface public void find(String s, int page, String where, int tok) { work.execute(() -> { String r = "[]", e = ""; try { r = Web.find(s, page, where).toString(); } catch (Exception x) { e = x instanceof IOException && x.getMessage() != null ? x.getMessage() : "The search didn't work"; } js("window.__found&&__found(" + tok + "," + r + "," + q(e) + ")"); }); }
    @JavascriptInterface public void fetch(String u, String alt, String name, String credit) { add("Fetching", name, credit, f -> { try { Web.save(u, f); } catch (IOException e) { if (alt.isEmpty() || alt.equals(u)) throw e; Web.save(alt, f); } }); }
    @JavascriptInterface public void browse(String s, String engine) { String e = Uri.encode(s); ui.post(() -> openNet(engine.equals("bing") ? "https://www.bing.com/images/search?q=" + e : engine.equals("ddg") ? "https://duckduckgo.com/?iax=images&ia=images&q=" + e : "https://www.google.com/search?udm=2&q=" + e)); }
    /** The finished, filtered picture, into the phone's gallery. */
    @JavascriptInterface public void keep(String data) {
      work.execute(() -> { try {
        String n = "Hoptics " + new java.text.SimpleDateFormat("yyyy-MM-dd HH.mm.ss", Locale.US).format(new Date()) + ".jpg"; if (Build.VERSION.SDK_INT < 29) throw new IOException("Needs Android 10 or newer: use Share");
        ContentValues v = new ContentValues(); v.put(MediaStore.MediaColumns.DISPLAY_NAME, n); v.put(MediaStore.MediaColumns.MIME_TYPE, "image/jpeg"); v.put(MediaStore.MediaColumns.RELATIVE_PATH, "Pictures/Hoptics"); Uri u = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v); if (u == null) throw new IOException("Android wouldn't save it");
        try (OutputStream o = getContentResolver().openOutputStream(u)) { o.write(jpg(data)); } said("Saved in Pictures / Hoptics");
      } catch (Exception e) { said(e.getMessage() == null ? "Couldn't save it" : e.getMessage()); } });
    }
    @JavascriptInterface public void share(String data) {
      work.execute(() -> { try {
        File d = Files.dir(MainActivity.this); File[] old = d.listFiles(); if (old != null) for (File x : old) x.delete(); File o = new File(d, "Hoptics " + new java.text.SimpleDateFormat("MMM d HH.mm.ss", Locale.US).format(new Date()) + ".jpg"); try (FileOutputStream s = new FileOutputStream(o)) { s.write(jpg(data)); }
        Uri u = Files.uri(MainActivity.this, o); Intent i = new Intent(Intent.ACTION_SEND).setType("image/jpeg").putExtra(Intent.EXTRA_STREAM, u).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION); i.setClipData(android.content.ClipData.newRawUri("", u)); ui.post(() -> { try { startActivity(Intent.createChooser(i, null)); } catch (Exception e) { said("Nothing here can take it"); } });
      } catch (Exception e) { said("Couldn't share it"); } });
    }
    @JavascriptInterface public void leave() { ui.post(() -> moveTaskToBack(true)); }
  }
}

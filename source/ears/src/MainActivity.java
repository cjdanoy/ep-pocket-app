package com.danoy.eepyears;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.*;
import android.provider.MediaStore;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends Activity implements Engine.Host, Drop.Host {
  private static final String HOST = "eepyears.local"; private static final int PERM = 1, PROJ = 2, OPEN = 3, KEEP = 10;
  private final Engine E = Engine.I; private final Handler ui = new Handler(Looper.getMainLooper()); private static final ExecutorService work = Executors.newSingleThreadExecutor();
  private WebView web; private SharedPreferences prefs; private static File dir, meta; private static Drop drop; private Runnable afterPerm;

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b); prefs = getSharedPreferences("ears", MODE_PRIVATE);
    File ext = getExternalFilesDir(null); dir = new File(ext != null ? ext : getFilesDir(), "Recordings"); dir.mkdirs(); meta = new File(getFilesDir(), "meta"); meta.mkdirs(); File[] old = getCacheDir().listFiles((d, n) -> n.endsWith(".tmp")); if (old != null) for (File f : old) f.delete();
    E.app = getApplicationContext(); E.dir = dir; E.host = this; try { E.cfg = new JSONObject(prefs.getString("cfg", "{}")); } catch (Exception ignored) { }
    getWindow().setStatusBarColor(Color.rgb(20, 20, 20)); getWindow().setNavigationBarColor(Color.rgb(20, 20, 20));
    web = new WebView(this); web.setBackgroundColor(Color.rgb(20, 20, 20)); web.setOverScrollMode(View.OVER_SCROLL_NEVER); WebSettings s = web.getSettings(); s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setTextZoom(100); s.setAllowFileAccess(false); s.setAllowContentAccess(false);
    web.addJavascriptInterface(new Bridge(), "E"); web.setWebChromeClient(new WebChromeClient());
    web.setWebViewClient(new WebViewClient() {
      @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) { Uri u = r.getUrl(); String p = u.getPath() == null ? "" : u.getPath(); if (HOST.equals(u.getHost()) && (p.equals("/index.html") || p.equals("/PocketPixel.ttf"))) try { return new WebResourceResponse(p.endsWith("html") ? "text/html" : "font/ttf", "utf-8", getAssets().open(p.substring(1))); } catch (IOException ignored) { } return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, new ByteArrayInputStream(new byte[0])); }
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
      @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { recreate(); return true; }
    });
    setContentView(web); web.loadUrl("https://" + HOST + "/index.html"); take(getIntent());
  }
  @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); setIntent(i); take(i); }
  @SuppressWarnings("deprecation") private void take(Intent i) {
    if (i == null || i.getBooleanExtra("taken", false)) return; ArrayList<Uri> l = new ArrayList<>();
    if (Intent.ACTION_SEND.equals(i.getAction())) { Uri u = i.getParcelableExtra(Intent.EXTRA_STREAM); if (u != null) l.add(u); } else if (Intent.ACTION_SEND_MULTIPLE.equals(i.getAction())) { ArrayList<Uri> m = i.getParcelableArrayListExtra(Intent.EXTRA_STREAM); if (m != null) l.addAll(m); }
    i.putExtra("taken", true); for (Uri u : l) if ("content".equals(u.getScheme())) bring(u);
  }
  @Override protected void onStart() { super.onStart(); E.host = this; if (has()) { E.hold(prefs.getBoolean("hold", true)); if (E.always()) E.start(); } js("window.__shown&&__shown(true)"); }
  /** Off screen the mic is let go, unless it is recording, listening for sound or routing. */
  @Override protected void onStop() { js("window.__shown&&__shown(false)"); if (!E.busy() && !E.always()) E.idle(); super.onStop(); }
  @Override protected void onDestroy() { if (E.host == this) E.host = null; if (isFinishing() && drop != null) { drop.stop(); drop = null; } if (web != null) { web.destroy(); web = null; } super.onDestroy(); }
  @Override public void onWindowFocusChanged(boolean on) { super.onWindowFocusChanged(on); if (on) getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY); }
  private void js(String s) { ui.post(() -> { if (web != null) web.evaluateJavascript(s, null); }); }
  private static String q(String s) { return JSONObject.quote(s == null ? "" : s); }

  /* R1: the wheel turns whatever the screen says; a side-button tap is "back" (or a mark while recording) */
  private long side;
  @Override public boolean dispatchKeyEvent(KeyEvent e) {
    int k = e.getKeyCode(), d = k == KeyEvent.KEYCODE_DPAD_UP || k == KeyEvent.KEYCODE_PAGE_UP ? 1 : k == KeyEvent.KEYCODE_DPAD_DOWN || k == KeyEvent.KEYCODE_PAGE_DOWN ? -1 : 0; boolean r1 = Build.MODEL.toLowerCase(Locale.US).contains("r1");
    if (r1 && d == 0) d = k == KeyEvent.KEYCODE_VOLUME_UP ? 1 : k == KeyEvent.KEYCODE_VOLUME_DOWN ? -1 : 0;
    if (d != 0) { if (e.getAction() == KeyEvent.ACTION_DOWN) js("window.__wheel&&__wheel(" + d + ")"); return true; }
    if (k == KeyEvent.KEYCODE_PAIRING || k == KeyEvent.KEYCODE_BACK) { if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) side = SystemClock.uptimeMillis(); else if (e.getAction() == KeyEvent.ACTION_UP && !e.isCanceled()) js("window.__side&&__side(" + (SystemClock.uptimeMillis() - side) + ")"); return true; }
    return super.dispatchKeyEvent(e);
  }

  /* ---------- permissions ---------- */
  private boolean has() { return checkSelfPermission("android.permission.RECORD_AUDIO") == PackageManager.PERMISSION_GRANTED; }
  private void need(Runnable r) { ui.post(() -> { if (has()) { r.run(); return; } afterPerm = r; ArrayList<String> p = new ArrayList<>(); p.add("android.permission.RECORD_AUDIO"); if (Build.VERSION.SDK_INT >= 33) p.add("android.permission.POST_NOTIFICATIONS"); if (Build.VERSION.SDK_INT >= 31) p.add("android.permission.BLUETOOTH_CONNECT"); requestPermissions(p.toArray(new String[0]), PERM); }); }
  @Override public void onRequestPermissionsResult(int c, String[] p, int[] g) { if (c != PERM) return; Runnable r = afterPerm; afterPerm = null; if (has()) { if (r != null) r.run(); E.start(); E.hold(prefs.getBoolean("hold", true)); } else said("Eepy Ears can't hear anything without the microphone permission"); changed(); }
  @Override protected void onActivityResult(int c, int r, Intent d) {
    super.onActivityResult(c, r, d);
    if (c == PROJ) { if (r == RESULT_OK && d != null) { RecService.onProj = () -> { if (Engine.proj == null) said("Android didn't allow it"); else src("apps"); }; RecService.capture(this, d); } else { said("Without that permission, other apps can't be recorded"); changed(); } }
    if (c == OPEN && r == RESULT_OK && d != null) { if (d.getClipData() != null) for (int i = 0; i < d.getClipData().getItemCount(); i++) bring(d.getClipData().getItemAt(i).getUri()); else if (d.getData() != null) bring(d.getData()); }
  }
  private void src(String s) { try { E.cfg.put("src", s); } catch (Exception ignored) { } save(); String r = E.again(); if (!r.equals("ok")) said(r); changed(); }
  private void save() { prefs.edit().putString("cfg", E.cfg.toString()).apply(); }

  @Override public void changed() { js("window.__changed&&__changed()"); ui.post(() -> { if (web == null) return; if (E.rec || E.waiting || !E.playing.isEmpty() || drop != null && drop.on()) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); }); }
  @Override public void said(String s) { js("window.__said&&__said(" + q(s) + ")"); }
  @Override public void grabbed(String n) { js("window.__grabbed&&__grabbed(" + q(n) + ")"); }
  @Override public void stopped() { js("window.__drop&&__drop()"); }

  /* ---------- the recordings ---------- */
  private static File f(String n) throws IOException { if (n != null) { File f = new File(dir, n).getCanonicalFile(); if (f.isFile() && f.getParentFile().equals(dir.getCanonicalFile()) && n.toLowerCase(Locale.US).endsWith(".wav")) return f; } throw new IOException("That recording is gone"); }
  private static File pk(File f) { return new File(meta, f.getName() + ".pk"); }
  private static File step(File f, int i) { return new File(meta, f.getName() + ".u" + i); }
  private static File fresh(String n) { n = n.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", " ").trim(); while (n.startsWith(".")) n = n.substring(1); if (n.length() > 80) n = n.substring(0, 80).trim(); if (n.isEmpty()) n = "Recording"; File f = new File(dir, n + ".wav"); for (int i = 2; f.exists(); i++) f = new File(dir, n + " " + i + ".wav"); return f; }
  private static String base(String n) { int i = n.lastIndexOf('.'); return i > 0 ? n.substring(0, i) : n; }
  private static void copy(InputStream in, OutputStream out) throws IOException { byte[] b = new byte[65536]; for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n); }
  private static void copy(File a, File b) throws IOException { try (InputStream i = new FileInputStream(a); OutputStream o = new FileOutputStream(b)) { copy(i, o); } }
  private void bg(String what, Job j) { js("window.__busy&&__busy(" + q(what) + ")"); work.execute(() -> { String err = ""; try { j.run(); } catch (Exception e) { err = e.getMessage() == null ? "That didn't work" : e.getMessage(); } final String x = err; js("window.__busy&&__busy('')"); if (!x.isEmpty()) said(x); changed(); }); }
  interface Job { void run() throws Exception; }
  private void prog(double p) { long t = SystemClock.uptimeMillis(); if (t - lastP > 100) { lastP = t; js("window.__prog&&__prog(" + p + ")"); } } private long lastP;

  @Override public String list() {
    JSONArray a = new JSONArray(); File[] l = dir.listFiles((d, n) -> n.toLowerCase(Locale.US).endsWith(".wav")); if (l == null) return "[]"; Arrays.sort(l, (x, y) -> Long.compare(y.lastModified(), x.lastModified())); Set<String> st = prefs.getStringSet("star", new HashSet<>());
    for (File f : l) { if (E.rec && f.lastModified() > System.currentTimeMillis() - 3000 && live(f)) continue; try { Wav.Reader r = new Wav.Reader(f); a.put(new JSONObject().put("n", f.getName()).put("s", r.frames / (double) r.rate).put("frames", r.frames).put("rate", r.rate).put("ch", r.ch).put("bits", r.bits).put("m", new JSONArray(r.marks)).put("b", f.length()).put("t", f.lastModified()).put("star", st.contains(f.getName())).put("undo", step(f, 0).exists())); r.close(); } catch (Exception ignored) { } }
    return a.toString();
  }
  private boolean live(File f) { return f.lastModified() > System.currentTimeMillis() - 1500; }
  @Override public synchronized File file(String n, boolean m4a) throws IOException { File f = f(n); if (!m4a) return f; File o = new File(Files.dir(this), base(n) + ".m4a"); if (!o.exists() || o.lastModified() < f.lastModified()) Media.toM4a(f, o); return o; }
  @Override public void got(File tmp, String name) { bg("Adding " + name, () -> { try { add(tmp, null, name); } finally { tmp.delete(); } }); }
  private void bring(Uri u) { String n = "import"; try (android.database.Cursor c = getContentResolver().query(u, new String[] {android.provider.OpenableColumns.DISPLAY_NAME}, null, null, null)) { if (c != null && c.moveToFirst() && c.getString(0) != null) n = c.getString(0); } catch (Exception ignored) { } final String m = n; bg("Adding " + m, () -> { File t = File.createTempFile("ears-in", ".tmp", getCacheDir()); try { try (InputStream i = getContentResolver().openInputStream(u); OutputStream o = new FileOutputStream(t)) { copy(i, o); } add(t, u, m); } finally { t.delete(); } }); }
  private void add(File t, Uri u, String name) throws IOException { File o = fresh(base(name)); try { new Wav.Reader(t).close(); copy(t, o); } catch (IOException e) { Media.toWav(this, u, t, o); } js("window.__added&&__added(" + q(o.getName()) + ")"); }
  private static void wipe(File f) { f.delete(); pk(f).delete(); for (int i = 0; i <= KEEP; i++) step(f, i).delete(); }

  class Bridge {
    @JavascriptInterface public String version() { try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception e) { return ""; } }
    @JavascriptInterface public boolean r1() { return Build.MODEL.toLowerCase(Locale.US).contains("r1"); }
    @JavascriptInterface public String state() { return E.state(); }
    @JavascriptInterface public String devices() { return E.devices().toString(); }
    @JavascriptInterface public String cfg() { return E.cfg.toString(); }
    /** what: "" just keep it, "live" retune the live effects, "again" reopen the input */
    @JavascriptInterface public void setCfg(String j, String what) { ui.post(() -> { try { E.cfg = new JSONObject(j); } catch (Exception e) { return; } save(); if (what.equals("live")) E.retune(); if (E.always() && has()) E.start(); RecService.sync(getApplicationContext()); if (what.equals("again")) { String r = E.again(); if (!r.equals("ok")) said(r.equals("noproj") ? "Pick Other apps again to allow it" : r); } changed(); }); }
    @JavascriptInterface public void pickApps() { ui.post(() -> { if (Build.VERSION.SDK_INT < 29) { said("Needs Android 10 or newer"); return; } need(() -> { if (Engine.proj != null) src("apps"); else { MediaProjectionManager pm = getSystemService(MediaProjectionManager.class); startActivityForResult(Build.VERSION.SDK_INT >= 34 ? pm.createScreenCaptureIntent(android.media.projection.MediaProjectionConfig.createConfigForDefaultDisplay()) : pm.createScreenCaptureIntent(), PROJ); } }); }); }
    @JavascriptInterface public boolean allowed() { return has(); }
    @JavascriptInterface public void listen() { if (has()) ui.post(() -> { String r = E.start(); if (!r.equals("ok") && !r.equals("noproj")) said(r); changed(); }); }
    @JavascriptInterface public void rec() { need(() -> { E.stopPlay(); String r = E.record(); if (r.equals("noproj")) pickApps(); else if (!r.equals("ok")) said(r); }); }
    @JavascriptInterface public void stop() { E.stopRec(); }
    @JavascriptInterface public void pause() { E.pause(); }
    @JavascriptInterface public void mark() { E.mark(); }
    @JavascriptInterface public void mon(boolean on) { need(() -> { String r = E.monitor(on); if (!r.equals("ok")) said(r.equals("noproj") ? "Pick Other apps as the input first" : r); }); }
    @JavascriptInterface public void hold(boolean on) { prefs.edit().putBoolean("hold", on).apply(); need(() -> E.hold(on)); }
    @JavascriptInterface public boolean holdOn() { return prefs.getBoolean("hold", true); }
    @JavascriptInterface public String list() { return MainActivity.this.list(); }
    @JavascriptInterface public String last() { return E.last; }
    @JavascriptInterface public String peaks(String n, int cols, double a, double b) { try { File f = f(n); float[] p = Edit.columns(f, pk(f), Math.max(1, Math.min(2000, cols)), (long) a, (long) b); JSONArray o = new JSONArray(); for (float x : p) o.put(Math.round(x * 1000) / 1000.0); return o.toString(); } catch (Exception e) { return "[]"; } }
    @JavascriptInterface public void play(String n, double a, double b, boolean loop, String fx) { try { E.play(f(n), (long) a, (long) b, loop, fx.isEmpty() ? null : Engine.set(new JSONObject(fx))); } catch (Exception e) { said("" + e.getMessage()); } }
    @JavascriptInterface public void playFx(String fx) { try { E.playFx(fx.isEmpty() ? null : Engine.set(new JSONObject(fx))); } catch (Exception ignored) { } }
    @JavascriptInterface public void seek(double p) { E.seekTo((long) p); }
    @JavascriptInterface public void stopPlay() { E.stopPlay(); }
    @JavascriptInterface public void edit(String n, String op, double a, double b, double v, String fx) {
      E.stopPlay(); bg("Working", () -> {
        File f = f(n), t = new File(meta, "edit.wav"); Wav.Reader r = new Wav.Reader(f); long[] m = r.marks; r.close(); if (meta.getUsableSpace() < f.length() * 2 + 50_000_000L) throw new IOException("Not enough storage to edit this safely");
        Edit.apply(f, t, op, (long) a, (long) b, v, fx.isEmpty() ? null : Engine.set(new JSONObject(fx)), m, MainActivity.this::prog); swap(f, t);
      });
    }
    /** The edited file takes the recording's place; what was there becomes the newest undo step. */
    private void swap(File f, File t) throws IOException { step(f, KEEP).delete(); for (int i = KEEP - 1; i >= 0; i--) if (step(f, i).exists()) step(f, i).renameTo(step(f, i + 1)); if (!f.renameTo(step(f, 0))) copy(f, step(f, 0)); if (!t.renameTo(f)) { copy(t, f); t.delete(); } pk(f).delete(); }
    @JavascriptInterface public void undo(String n) { E.stopPlay(); bg("Undoing", () -> { File f = f(n), u = step(f, 0); if (!u.exists()) throw new IOException("Nothing to undo"); if (!u.renameTo(f)) { copy(u, f); u.delete(); } f.setLastModified(System.currentTimeMillis()); for (int i = 1; i <= KEEP; i++) if (step(f, i).exists()) step(f, i).renameTo(step(f, i - 1)); pk(f).delete(); }); }
    @JavascriptInterface public void split(String n) { bg("Splitting", () -> { File f = f(n); Wav.Reader r = new Wav.Reader(f); long[] m = r.marks; long F = r.frames; r.close(); long at = 0; int k = 1; for (int i = 0; i <= m.length; i++) { long e = i < m.length ? m[i] : F; if (e - at > 1000) Edit.apply(f, fresh(base(n) + " part " + k++), "keep", at, e, 0, null, new long[0], null); at = e; } said(k - 1 + " parts saved"); }); }
    @JavascriptInterface public void copyOut(String n, double a, double b) { bg("Copying", () -> { File f = f(n); Edit.apply(f, fresh(base(n) + " clip"), "keep", (long) a, (long) b, 0, null, new long[0], null); said("Saved as a new clip"); }); }
    @JavascriptInterface public void marks(String n, String j) { bg("Saving", () -> { File f = f(n), t = new File(meta, "edit.wav"); JSONArray a = new JSONArray(j); long[] m = new long[a.length()]; for (int i = 0; i < m.length; i++) m[i] = a.getLong(i); Arrays.sort(m); long when = f.lastModified(); Edit.apply(f, t, "gain", 0, 1, 0, null, m, MainActivity.this::prog); if (!t.renameTo(f)) { copy(t, f); t.delete(); } f.setLastModified(when); }); }
    @JavascriptInterface public String rename(String n, String to) { try { File f = f(n), o = fresh(to); if (!f.renameTo(o)) return n; pk(f).renameTo(pk(o)); for (int i = 0; i <= KEEP; i++) step(f, i).renameTo(step(o, i)); boolean st = prefs.getStringSet("star", new HashSet<>()).contains(n); star(n, false); if (st) star(o.getName(), true); return o.getName(); } catch (IOException e) { return n; } }
    @JavascriptInterface public String grab() { return E.grab(); }
    @JavascriptInterface public String hits(String n, double a, double b, int most) { try { Wav.Reader r = new Wav.Reader(f(n)); try { return new JSONArray(Edit.hits(r, (long) a, (long) b, Math.max(2, Math.min(16, most)))).toString(); } finally { r.close(); } } catch (Exception e) { return "[]"; } }
    @JavascriptInterface public void pad(String n, double a, double b) { try { E.play(f(n), (long) a, (long) b, false, null, true); } catch (Exception e) { said("" + e.getMessage()); } }
    /** cuts: [[from, to], …] in frames. Each becomes a clip of its own. */
    @JavascriptInterface public void saveSlices(String n, String cuts) { bg("Chopping", () -> { JSONArray c = new JSONArray(cuts); Wav.Reader r = new Wav.Reader(f(n)); try { for (int i = 0; i < c.length(); i++) { Edit.slice(r, fresh(base(n) + String.format(Locale.US, " %02d", i + 1)), c.getJSONArray(i).getLong(0), c.getJSONArray(i).getLong(1)); prog((i + 1.0) / c.length()); } } finally { r.close(); } said(c.length() + " slices saved in Clips"); }); }
    @JavascriptInterface public String pal() { return palPkg() == null ? "" : palNew() ? "ok" : "old"; }
    /** To Eepy Pal: slices as one kit (a folder in Saved), or the whole clip when cuts is empty. */
    @JavascriptInterface public void toPal(String n, String cuts) {
      bg("Sending to Eepy Pal", () -> {
        String pkg = palPkg(); if (pkg == null) throw new IOException("Eepy Pal isn't installed here"); if (!palNew()) throw new IOException("Update Eepy Pal to 2.36 or newer first");
        File d = Files.dir(MainActivity.this); File[] old = d.listFiles(); if (old != null) for (File x : old) if (x.getName().endsWith(".wav")) x.delete(); ArrayList<Uri> l = new ArrayList<>();
        if (cuts.isEmpty()) { File o = new File(d, f(n).getName()); copy(f(n), o); l.add(Files.uri(MainActivity.this, o)); }
        else { JSONArray c = new JSONArray(cuts); Wav.Reader r = new Wav.Reader(f(n)); try { for (int i = 0; i < c.length(); i++) { File o = new File(d, base(n) + String.format(Locale.US, " %02d.wav", i + 1)); Edit.slice(r, o, c.getJSONArray(i).getLong(0), c.getJSONArray(i).getLong(1)); l.add(Files.uri(MainActivity.this, o)); prog((i + 1.0) / c.length()); } } finally { r.close(); } }
        Intent i = new Intent(cuts.isEmpty() ? Intent.ACTION_SEND : Intent.ACTION_SEND_MULTIPLE).setType("audio/x-wav").setClassName(pkg, "com.danoy.eppocket.MainActivity").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        if (cuts.isEmpty()) i.putExtra(Intent.EXTRA_STREAM, l.get(0)); else i.putParcelableArrayListExtra(Intent.EXTRA_STREAM, l).putExtra("folder", base(n));
        android.content.ClipData cd = android.content.ClipData.newRawUri("", l.get(0)); for (int k = 1; k < l.size(); k++) cd.addItem(new android.content.ClipData.Item(l.get(k))); i.setClipData(cd);
        ui.post(() -> { try { startActivity(i); } catch (Exception e) { said("Eepy Pal didn't take it"); } });
      });
    }
    private String palPkg() { for (String p : r1() ? new String[] {"com.danoy.eppocket", "com.danoy.eepypal3"} : new String[] {"com.danoy.eepypal3", "com.danoy.eppocket"}) try { getPackageManager().getPackageInfo(p, 0); return p; } catch (Exception ignored) { } return null; }
    @SuppressWarnings("deprecation") private boolean palNew() { try { return getPackageManager().getPackageInfo(palPkg(), 0).versionCode >= 23600; } catch (Exception e) { return false; } }
    @JavascriptInterface public void del(String n) { E.stopPlay(); try { wipe(f(n)); star(n, false); } catch (IOException ignored) { } changed(); }
    @JavascriptInterface public void star(String n, boolean on) { Set<String> s = new HashSet<>(prefs.getStringSet("star", new HashSet<>())); if (on) s.add(n); else s.remove(n); prefs.edit().putStringSet("star", s).apply(); }
    @JavascriptInterface public void share(String n, boolean m4a) { bg("Getting it ready", () -> { File f = file(n, m4a), o = new File(Files.dir(MainActivity.this), f.getName()); if (!m4a) { File[] old = o.getParentFile().listFiles(); if (old != null) for (File x : old) if (x.getName().endsWith(".wav")) x.delete(); copy(f, o); } Uri u = Files.uri(MainActivity.this, o); Intent i = new Intent(Intent.ACTION_SEND).setType(Files.mime(o.getName())).putExtra(Intent.EXTRA_STREAM, u).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION); i.setClipData(android.content.ClipData.newRawUri("", u)); ui.post(() -> { try { startActivity(Intent.createChooser(i, null)); } catch (Exception e) { said("Nothing here can take it"); } }); }); }
    @JavascriptInterface public void toMusic(String n) { bg("Saving", () -> { if (Build.VERSION.SDK_INT < 29) throw new IOException("Needs Android 10 or newer"); File f = f(n); ContentValues v = new ContentValues(); v.put(MediaStore.MediaColumns.DISPLAY_NAME, f.getName()); v.put(MediaStore.MediaColumns.MIME_TYPE, "audio/x-wav"); v.put(MediaStore.MediaColumns.RELATIVE_PATH, "Music/Eepy Ears"); Uri u = getContentResolver().insert(MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), v); if (u == null) throw new IOException("Android wouldn't save it"); try (InputStream i = new FileInputStream(f); OutputStream o = getContentResolver().openOutputStream(u)) { copy(i, o); } said("Saved in Music / Eepy Ears"); }); }
    @JavascriptInterface public void bringIn() { ui.post(() -> { try { startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"audio/*", "video/*"}).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true), OPEN); } catch (Exception e) { said("No file picker here"); } }); }
    @JavascriptInterface public String dropState() { try { boolean on = drop != null && drop.on(); return new JSONObject().put("on", on).put("url", on ? drop.url : "").put("pin", on ? drop.pin : "").toString(); } catch (Exception e) { return "{}"; } }
    @JavascriptInterface public void drop(boolean on) { work.execute(() -> { if (!on) { if (drop != null) drop.stop(); } else { try { if (drop == null) { ByteArrayOutputStream b = new ByteArrayOutputStream(); try (InputStream i = getAssets().open("drop.html")) { copy(i, b); } drop = new Drop(MainActivity.this, getCacheDir(), b.toString("UTF-8")); } String r = drop.start(); if (!r.isEmpty()) said(r); } catch (IOException e) { said("Couldn't start"); } } js("window.__drop&&__drop()"); changed(); }); }
    @JavascriptInterface public void leave() { ui.post(() -> moveTaskToBack(true)); }
  }
}

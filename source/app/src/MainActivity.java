package com.danoy.eppocket;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.graphics.drawable.GradientDrawable;
import android.media.projection.MediaProjectionManager;
import android.media.midi.MidiDevice;
import android.media.midi.MidiDeviceInfo;
import android.media.midi.MidiInputPort;
import android.media.midi.MidiManager;
import android.media.midi.MidiOutputPort;
import android.media.midi.MidiReceiver;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.FileInputStream;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public class MainActivity extends Activity {
  // The page is served from inside the app. YouTube asks apps to identify themselves as https://<app id>.
  static final String HOST = "com.danoy.eppocket";
  static final String HOME = "https://" + HOST + "/";
  static final int REQ_FILE = 1, REQ_MIC = 2, REQ_BT = 3, REQ_PROJ = 4, REQ_SCAN = 5, REQ_NOTE = 6, REQ_HOME = 7;
  private long homeAsked;
  static final String FOLDER = "Eepy Pal";
  static final int[] ORIENT = {
      ActivityInfo.SCREEN_ORIENTATION_PORTRAIT, ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE,
      ActivityInfo.SCREEN_ORIENTATION_REVERSE_PORTRAIT, ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE};

  static class Dev { MidiDevice device; MidiInputPort in; MidiOutputPort out; String name; }

  private final Handler ui = new Handler(Looper.getMainLooper());
  /** Clock and transport: jumps ahead of screen drawing instead of waiting for the next frame. */
  private final Handler rtUi = Build.VERSION.SDK_INT >= 28 ? Handler.createAsync(Looper.getMainLooper()) : ui;
  private final Map<String, Dev> devs = new HashMap<>();
  private final Map<String, OutputStream> saves = new HashMap<>();
  private final Map<String, File> parts = new HashMap<>();     // vault files being written: token -> final file
  private MidiManager midi;
  private WebView web, yt;
  private LinearLayout ytBox;
  private ValueCallback<Uri[]> picker;
  private PermissionRequest pendingMic;
  private String pending;
  private boolean loaded;
  private SharedPreferences prefs;
  private BleMidi ble;
  private Voice voice;
  private Share share;
  private R1Link.Server linkServer;
  private R1Link.Client linkClient;
  private final SpeakerCopy speakerCopy = new SpeakerCopy();
  private final SpeakerCopy usbCopy = new SpeakerCopy();     // sends Eepy Pal's sound straight to the EP when Android won't
  private boolean usbAsked;
  private volatile String lastLinkOut = "auto";   // same default as the LINK tab
  private final Bridge bridge = new Bridge();
  private final Po32 po32 = new Po32();
  private final EpInput epIn = new EpInput();
  /** Plugged-in check: if the K.O. II is attached but Android keeps Eepy Pal's sound off it, send it there directly. */
  private void checkUsbRoute() {
    if (SpeakerCopy.usbOut(this) != null && prefs.getBoolean("epKeepIn", true) && has(Manifest.permission.RECORD_AUDIO)) epIn.refresh(this);   // EP input held open while plugged in (follows it through hubs / re-plugs)
    else epIn.stop();
    if (usbCopy.running()) js("window.__route&&__route('info'," + JSONObject.quote(usbCopy.route) + ")");
    if (link != null) bridge.linkMonitorOut(lastLinkOut);       // the EP came or went: re-point Link Audio
    android.media.AudioDeviceInfo usb = SpeakerCopy.usbOut(this);
    if (usb == null) { if (usbCopy.running()) new Thread(usbCopy::stop).start(); usbAsked = false; js("window.__route&&__route('ok')"); return; }
    if (!SpeakerCopy.usbMissed(this)) { if (usbCopy.running()) new Thread(usbCopy::stop).start(); js("window.__route&&__route('ok')"); return; }
    if (usbCopy.running()) { if (usbCopy.target != null && usbCopy.target.getId() == usb.getId()) return; usbCopy.stop(); }   // the EP came back as a new device (hub): re-pin
    if (ClipService.projection == null) { if (!usbAsked) { usbAsked = true; js("window.__route&&__route('askusb')"); ui.post(() -> setArm(true)); } return; }
    linkGain();
    String r = usbCopy.start(this, ClipService.projection, usb);
    js("window.__route&&__route(" + JSONObject.quote("ok".equals(r) ? "usbfixed" : r) + ")");
  }
  private VoiceWhisper whisper;
  private boolean voiceAndroid;
  private boolean wantVoice;
  private volatile String bleTarget = "";
  private volatile boolean bleToPage;
  // clip capture
  private Clips clips;
  private volatile Clips.Rec rec;
  private boolean armed, wantArm, keyLog, learnKey;
  private int recKey;
  private long sideDown;
  private volatile boolean wheelVolume = false, sideHeld, wheelUsed;   // wheel = system volume unless the page takes it; side held + wheel = scenes
  private long lastToggle;
  private TextView recView, diagView;
  private int diagCount;
  private final java.util.HashSet<String> diagSeen = new java.util.HashSet<>();
  private final Runnable diagHide = () -> { if (diagView != null) diagView.setVisibility(View.GONE); };
  private Button clipBtn;
  private final Map<String, File> clipWrites = new HashMap<>();
  private final Map<String, File> imports = new HashMap<>();
  // Link Audio
  private LinkAudioBridge link;
  private ScreenLink.Server screen;
  private FrameLayout rootView;
  private final java.util.concurrent.ExecutorService r1Tx = java.util.concurrent.Executors.newSingleThreadExecutor();
  private android.media.AudioDeviceCallback audCb;
  private MidiManager.DeviceCallback midiCb;
  private Runnable btStop;
  private LinkCast cast;
  private volatile boolean castWant;
  private final android.util.SparseArray<float[]> rPtr = new android.util.SparseArray<>();
  private long rDown;
  private WifiManager.MulticastLock mlock;
  private long lastLinkLvl;
  private Stems stems;
  private volatile File monRecFile;
  private android.os.PowerManager.WakeLock wake;

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    prefs = eepyPrefs(this);
    getSystemService(android.media.AudioManager.class).registerAudioDeviceCallback(audCb = new android.media.AudioDeviceCallback() {
      @Override public void onAudioDevicesAdded(android.media.AudioDeviceInfo[] a) { ui.postDelayed(MainActivity.this::checkUsbRoute, 1200); }
      @Override public void onAudioDevicesRemoved(android.media.AudioDeviceInfo[] a) { ui.postDelayed(MainActivity.this::checkUsbRoute, 300); }
    }, new android.os.Handler(android.os.Looper.getMainLooper()));
    awake(null, false);                                      // screen sleeps normally unless a hold (playing, Dream Deck, stems) or the setting says stay on
    setRequestedOrientation(ORIENT[prefs.getInt("rot", 0) & 3]);
    web = new WebView(this);
    setup(web);
    web.addJavascriptInterface(bridge, "EPNative");
    web.setWebViewClient(new WebViewClient() {
      @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
        Uri u = r.getUrl();
        if (!HOST.equals(u.getHost())) return null;
        String p = u.getPath() == null ? "/" : u.getPath();
        if ("/proxy".equals(p)) return proxy(u.getQueryParameter("u"));
        if (p.startsWith("/clips/")) {
          try { return new WebResourceResponse("audio/wav", null, clips.open(Uri.decode(p.substring(7)))); } catch (IOException e) { return notFound(); }
        }
        if (p.startsWith("/vault/")) {
          File f = vaultFile(Uri.decode(p.substring(7)));
          try { if (f != null && f.isFile()) return new WebResourceResponse("application/octet-stream", null, new FileInputStream(f)); } catch (IOException ignored) {}
          return notFound();
        }
        if (p.startsWith("/import/")) {
          File f; synchronized (imports) { f = imports.get(p.substring(8)); }
          try { if (f != null) return new WebResourceResponse("application/octet-stream", null, new FileInputStream(f)); } catch (IOException ignored) {}
          return notFound();
        }
        if ("/".equals(p)) p = "/index.html";
        if (p.contains("..")) return notFound();
        try {
          return new WebResourceResponse(mime(p), "utf-8", getAssets().open(p.substring(1)));
        } catch (IOException e) { return notFound(); }
      }
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
        if (!r.isForMainFrame() || HOST.equals(r.getUrl().getHost())) return false;
        browse(r.getUrl().toString());
        return true;
      }
      @Override public void onPageFinished(WebView v, String u) {
        loaded = true;
        if (pending != null) { open(pending); pending = null; }
      }
    });
    web.setWebChromeClient(new WebChromeClient() {
      // While a Dream Deck phone is watching, "are you sure?" boxes are drawn inside the app's own window
      // (Android's normal dialog is a separate window the phone can't see or tap).
      @Override public boolean onJsConfirm(WebView v, String url, String msg, android.webkit.JsResult r) { return deckDialog(msg, r, true); }
      @Override public boolean onJsAlert(WebView v, String url, String msg, android.webkit.JsResult r) { return deckDialog(msg, r, false); }
      @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
        if (picker != null) picker.onReceiveValue(null);
        picker = cb;
        Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
        i.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"audio/*", "video/*"});
        try { startActivityForResult(i, REQ_FILE); } catch (Exception e) { picker = null; return false; }
        return true;
      }
      @Override public void onPermissionRequest(PermissionRequest r) {
        boolean wantsMic = false;
        for (String s : r.getResources()) if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(s)) wantsMic = true;
        if (!wantsMic) { r.deny(); return; }
        if (has(Manifest.permission.RECORD_AUDIO)) {
          r.grant(new String[] {PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        } else {
          pendingMic = r;
          requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, REQ_MIC);
        }
      }
    });

    // Built-in YouTube browser, so no other browser is needed.
    yt = new WebView(this);
    setup(yt);
    yt.setWebViewClient(new WebViewClient() {
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
        return !"https".equals(r.getUrl().getScheme()); // ignore intent:// and app links
      }
    });
    Button back = new Button(this), use = new Button(this);
    back.setText("Back");
    use.setText("Use this video");
    back.setOnClickListener(v -> closeYt());
    use.setOnClickListener(v -> { String u = yt.getUrl(); closeYt(); if (u != null) open(u); });
    clipBtn = new Button(this);
    clipBtn.setText("● Clip");
    clipBtn.setOnClickListener(v -> setArm(!armed && !wantArm));
    LinearLayout bar = new LinearLayout(this);
    bar.addView(back, new LinearLayout.LayoutParams(0, -2, 1));
    bar.addView(clipBtn, new LinearLayout.LayoutParams(0, -2, 1));
    bar.addView(use, new LinearLayout.LayoutParams(0, -2, 2));
    ytBox = new LinearLayout(this);
    ytBox.setOrientation(LinearLayout.VERTICAL);
    ytBox.setBackgroundColor(0xff16201f);
    ytBox.addView(bar);
    ytBox.addView(yt, new LinearLayout.LayoutParams(-1, 0, 1));
    ytBox.setVisibility(View.GONE);

    FrameLayout root = new FrameLayout(this); rootView = root;
    root.addView(web);
    root.addView(ytBox);
    recView = new TextView(this);
    recView.setTextColor(0xffffffff);
    recView.setTextSize(22);
    recView.setTypeface(android.graphics.Typeface.MONOSPACE, android.graphics.Typeface.BOLD);
    recView.setPadding(28, 10, 28, 10);
    recView.setVisibility(View.GONE);
    recView.setGravity(android.view.Gravity.CENTER);
    recView.setOnClickListener(v -> { if (rec != null) toggleRec(); });
    FrameLayout.LayoutParams rl = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.CENTER_HORIZONTAL);
    rl.topMargin = 120;
    root.addView(recView, rl);
    // Wheel check: the first few distinct keys / scroll events after launch are shown on screen for a few seconds.
    diagView = new TextView(this);
    diagView.setTextColor(0xffffffff);
    diagView.setTextSize(13);
    diagView.setTypeface(android.graphics.Typeface.MONOSPACE);
    diagView.setBackgroundColor(0xe0000000);
    diagView.setPadding(20, 10, 20, 10);
    diagView.setVisibility(View.GONE);
    FrameLayout.LayoutParams dl = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.CENTER_HORIZONTAL);
    dl.topMargin = 200;
    root.addView(diagView, dl);
    setContentView(root);

    clips = new Clips(getFilesDir());
    File shareSaved = new File(new File(getFilesDir(), "vault"), "share"); shareSaved.mkdirs();
    share = new Share(clips.dir, shareSaved, getCacheDir(), new Share.Host() {
      @Override public void received(File f, String name) {
        String tok = Long.toString(System.nanoTime(), 36);
        synchronized (imports) { imports.put(tok, f); }
        js("window.__importUrl&&__importUrl(" + JSONObject.quote(HOME + "import/" + tok) + "," + JSONObject.quote(name) + ")");
      }
      @Override public void command(String json) { js("window.__remote&&__remote(" + JSONObject.quote(json) + ")"); }
      @Override public void stopped() { linkServer.stopWhenIdle(); js("window.__shareStopped&&__shareStopped()"); }
    });
    try (InputStream pin = getAssets().open("phone.html")) { Share.PAGE_OVERRIDE = new String(readAll(pin), java.nio.charset.StandardCharsets.UTF_8); } catch (IOException ignored) { }
    linkServer = new R1Link.Server(() -> share.pin(), new R1Link.Sink() {
      @Override public void midi(byte[] m) { StringBuilder b = new StringBuilder(m.length * 2); for (byte x : m) b.append(String.format("%02x", x & 255)); js("window.__phoneMidi&&__phoneMidi('" + b + "')"); }
      @Override public void state(String st) { js("window.__phoneLink&&__phoneLink(" + JSONObject.quote(st) + ")"); }
    });
    linkClient = new R1Link.Client(new R1Link.Sink() {
      @Override public void midi(byte[] m) { }
      @Override public void state(String st) { js("window.__r1Link&&__r1Link(" + JSONObject.quote(st) + ")"); }
    });
    recKey = 0; prefs.edit().remove("recKey").apply();   // the old "learn the side button" key could grab the wheel
    ClipService.listener = (proj, err) -> ui.post(() -> {
      if (proj != null) { if (wantArm) { armed = true; wantArm = false; } drawRec(0, 0); js("window.__clip&&__clip('ready')");
        if (castWant) { castWant = false; String r = startCast(prefs.getString("castName", "Phone")); js("window.__linkCast&&__linkCast(" + JSONObject.quote("ok".equals(r) ? "on" : "error:" + r) + ",0)"); }
        checkUsbRoute();
        if (prefs.getBoolean("spkCopy", false)) { String r = speakerCopy.start(MainActivity.this, proj); js("window.__route&&__route(" + JSONObject.quote(r) + ")"); } }
      else if ("stopped".equals(err)) { armed = false; wantArm = false; stopRec(); speakerCopy.stop(); usbCopy.stop(); usbAsked = false; drawRec(0, 0); js("window.__clip&&__clip('off')"); }
      else { wantArm = false; drawRec(0, 0); js("window.__clip&&__clip('error'," + JSONObject.quote(err) + ")"); }
    });
    stems = new Stems(getFilesDir(), json -> js("window.__stem&&__stem(" + json + ")"));
    link = new LinkAudioBridge(new LinkAudioBridge.Listener() {
      @Override public void onLevel(String peaks, int rate, double tempo) {
        js("window.__link&&__link('lvl'," + peaks + "," + rate + "," + tempo + ")");
      }
      @Override public void onRoute(String where) { js("window.__link&&__link('route'," + JSONObject.quote(where) + ")"); }
      @Override public void onRecDone(int slot, String name, String err) {
        js("window.__link&&__link('rec'," + JSONObject.quote(name == null ? "" : name) + "," + JSONObject.quote(err == null ? "" : err) + "," + slot + ")");
      }
    });

    // Dream Deck: a phone mirrors and drives this window
    screen = new ScreenLink.Server(this, new ScreenLink.Server.Host() {
      @Override public void touch(int a, int id, float nx, float ny) { ui.post(() -> remoteTouch(a, id, nx, ny)); }
      @Override public void key(int a, int what) { ui.post(() -> remoteKey(a, what)); }
      @Override public void command(String json) { js("window.__remote&&__remote(" + JSONObject.quote(json) + ")"); }
      @Override public String state() { return share.state; }
      @Override public void viewer(String name) {
        ui.post(() -> {
          awake("deck", name != null);
          if (name == null) remoteTouch(3, 0, 0, 0);
          js("window.__screen&&__screen(" + JSONObject.quote(name == null ? "" : name) + ")");
        });
      }
    });
    if (prefs.getBoolean("screenOn", false)) screen.start();
    // the Dream Deck icon only makes sense on phones, not on the R1 itself
    try {
      boolean small = getResources().getConfiguration().smallestScreenWidthDp < 330;
      getPackageManager().setComponentEnabledSetting(new android.content.ComponentName(this, ScreenActivity.class),
          small ? PackageManager.COMPONENT_ENABLED_STATE_DISABLED : PackageManager.COMPONENT_ENABLED_STATE_DEFAULT, PackageManager.DONT_KILL_APP);
    } catch (Exception ignored) { }
    cast = new LinkCast((st, lvl) -> js("window.__linkCast&&__linkCast(" + JSONObject.quote(st) + "," + lvl + ")"));

    ble = new BleMidi(this, new BleMidi.Listener() {
      @Override public void onMidi(byte[] m) { fromBle(m); }
      @Override public void onState(String s, String d) {
        js("window.__ble&&__ble(" + JSONObject.quote(s) + "," + JSONObject.quote(d == null ? "" : d) + ")");
      }
    });
    voice = new Voice(this, ui, new Voice.Listener() {
      @Override public void onText(String alts, boolean fin) { js("window.__voice&&__voice('text'," + alts + "," + fin + ")"); }
      @Override public void onState(String st, String d) { js("window.__voice&&__voice('state'," + JSONObject.quote(st) + "," + JSONObject.quote(d) + ")"); }
    });
    VoiceWhisper.ctx = getApplicationContext();
    whisper = new VoiceWhisper(new File(getFilesDir(), "voice"), new Voice.Listener() {
      @Override public void onText(String alts, boolean fin) { js("window.__voice&&__voice('text'," + alts + "," + fin + ")"); }
      @Override public void onState(String st, String d) { js("window.__voice&&__voice('state'," + JSONObject.quote(st) + "," + JSONObject.quote(d) + ")"); }
    });
    sched.start();
    startMidi();
    share(getIntent());
    web.loadUrl(HOME);
  }

  static String mime(String p) {
    if (p.endsWith(".js")) return "text/javascript";
    if (p.endsWith(".css")) return "text/css";
    if (p.endsWith(".svg")) return "image/svg+xml";
    if (p.endsWith(".ttf")) return "font/ttf";
    if (p.endsWith(".json")) return "application/json";
    return "text/html";
  }

  private static WebResourceResponse notFound() {
    return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
        new HashMap<String, String>(), new ByteArrayInputStream(new byte[0]));
  }

  /** Lets the page download sound files from any site (runs on a WebView background thread). */
  private WebResourceResponse proxy(String target) {
    try {
      if (target == null || !(target.startsWith("https://") || target.startsWith("http://"))) return notFound();
      HttpURLConnection c = null;
      for (int hop = 0; hop < 6; hop++) {
        c = (HttpURLConnection) new URL(target).openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setRequestProperty("User-Agent", "EPPocket/2 (Android)");
        int code = c.getResponseCode();
        if (code >= 300 && code < 400 && c.getHeaderField("Location") != null) {
          target = new URL(new URL(target), c.getHeaderField("Location")).toString();
          c.disconnect();
          continue;
        }
        if (code >= 400) return notFound();
        break;
      }
      Map<String, String> h = new HashMap<>();
      h.put("Access-Control-Allow-Origin", "*");
      String type = c.getContentType() == null ? "application/octet-stream" : c.getContentType().split(";")[0];
      return new WebResourceResponse(type, null, 200, "OK", h, c.getInputStream());
    } catch (Exception e) { return notFound(); }
  }

  private void setup(WebView w) {
    WebSettings s = w.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);   // lets plain-http radio streams play
    s.setDatabaseEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setAllowFileAccess(false);
    w.setBackgroundColor(0xff16201f);
  }

  private boolean has(String perm) { return checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED; }

  /* ---- R1-Muse's side button: Muse's accessibility service grabs the side button everywhere, and holding it in another
     app jumps to Muse. While Eepy Pal is on screen we take that one service out of Android's enabled list, so the side
     button reaches us (hold + wheel), and put it back the moment Eepy Pal leaves the screen. Needs WRITE_SECURE_SETTINGS,
     granted once with: adb shell pm grant com.danoy.eppocket android.permission.WRITE_SECURE_SETTINGS ---- */

  /* ---- screen sleep: the screen stays on only while something needs it ("play" from JS while the clock runs, "deck" while a
     Dream Deck watches, "stems" while splitting) or when the user set "Keep the screen on: always". */
  private final java.util.Set<String> awakeHolds = new java.util.HashSet<>();
  void awake(String why, boolean on) {
    if (why != null) { if (on) awakeHolds.add(why); else awakeHolds.remove(why); }
    String mode = prefs.getString("keepAwake", "play");
    boolean k = "always".equals(mode) || (!"never".equals(mode) && !awakeHolds.isEmpty()) || awakeHolds.contains("stems") || awakeHolds.contains("deck");
    if (k) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
  }
  /** Nap: black screen at the lowest backlight until a touch or button; the normal timeout still turns the display off. */
  void nap(boolean on) {
    WindowManager.LayoutParams lp = getWindow().getAttributes();
    lp.screenBrightness = on ? 0.0f : WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
    getWindow().setAttributes(lp);
    if (on) awake("play", false);
  }

  /* ---- which app is home: HomeActivity (Eepy OS) is the home screen, Eepy Pal itself is an ordinary app on it. ---- */
  static volatile boolean onScreen;
  static SharedPreferences eepyPrefs(Context c) { return c.getSharedPreferences("ep", Context.MODE_PRIVATE); }
  boolean canBeHome() {        // false in Eepy Pal 3: a phone keeps its own home screen
    try { return getPackageManager().getActivityInfo(new android.content.ComponentName(this, HomeActivity.class), 0).enabled; } catch (Exception e) { return false; }
  }

  static final String MUSE_PKG = "dev.cameronpak.muser1", MUSE_SVC = "dev.cameronpak.muser1.SideButtonService";
  private static boolean isMuseSvc(String entry) {
    android.content.ComponentName c = android.content.ComponentName.unflattenFromString(entry.trim());
    return c != null && MUSE_PKG.equals(c.getPackageName()) && MUSE_SVC.equals(c.getClassName());
  }
  /** "ok" = paused or restored, "noperm" = needs the adb grant, "absent" = Muse's service isn't on, "off" = setting disabled. */
  static String museSide(Context c, boolean takeOver) {
    if (c.checkSelfPermission("android.permission.WRITE_SECURE_SETTINGS") != PackageManager.PERMISSION_GRANTED) return "noperm";
    SharedPreferences prefs = eepyPrefs(c);
    try {
      android.content.ContentResolver cr = c.getContentResolver();
      String cur = android.provider.Settings.Secure.getString(cr, android.provider.Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
      if (cur == null) cur = "";
      if (takeOver) {
        if (!prefs.getBoolean("museTakeover", true)) return "off";
        StringBuilder keep = new StringBuilder(); String removed = null;
        for (String e : cur.split(":")) { if (e.isEmpty()) continue; if (isMuseSvc(e)) { removed = e; continue; } if (keep.length() > 0) keep.append(':'); keep.append(e); }
        if (removed == null) return prefs.getString("museSvc", null) != null ? "ok" : "absent";
        prefs.edit().putString("museSvc", removed).commit();             // remember it before touching anything
        android.provider.Settings.Secure.putString(cr, android.provider.Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, keep.toString());
        return "ok";
      } else {
        String saved = prefs.getString("museSvc", null);
        if (saved == null) return "ok";
        boolean there = false; for (String e : cur.split(":")) if (!e.isEmpty() && isMuseSvc(e)) there = true;
        if (!there) {
          android.provider.Settings.Secure.putString(cr, android.provider.Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, cur.isEmpty() ? saved : cur + ":" + saved);
          android.provider.Settings.Secure.putInt(cr, android.provider.Settings.Secure.ACCESSIBILITY_ENABLED, 1);
        }
        prefs.edit().remove("museSvc").commit();
        return "ok";
      }
    } catch (Exception e) { return "error"; }
  }
  @Override protected void onStart() { super.onStart(); onScreen = true; museSide(this, true); if (screen != null) screen.setVisible(true); }
  @Override protected void onStop() { onScreen = false; museSide(this, false); if (screen != null) screen.setVisible(false); super.onStop(); }

  private Runnable dialogOut;      // while a yes/no box is up: cancels it (the side button)
  private boolean deckDialog(String msg, android.webkit.JsResult r, boolean ask) {
    // Android's own dialog is a separate window: it swallows the R1's side button and Dream Deck can't see it. Only a phone nobody watches uses it.
    if (rootView == null || (getPackageName().endsWith("eepypal3") && (screen == null || screen.viewer() == null))) return false;
    float d = getResources().getDisplayMetrics().density;
    android.widget.LinearLayout box = new android.widget.LinearLayout(this); box.setOrientation(android.widget.LinearLayout.VERTICAL);
    box.setBackgroundColor(0xFF1D1C1A); int pd = Math.round(12 * d); box.setPadding(pd, pd, pd, pd);
    android.widget.TextView t = new android.widget.TextView(this); t.setText(msg); t.setTextColor(0xFFE8E4D8); t.setTextSize(14); box.addView(t);
    android.widget.LinearLayout row = new android.widget.LinearLayout(this); row.setPadding(0, Math.round(10 * d), 0, 0);
    final FrameLayout scrim = new FrameLayout(this); scrim.setBackgroundColor(0xCC000000); scrim.setClickable(true);
    final boolean[] done = {false};
    dialogOut = () -> { if (done[0]) return; done[0] = true; dialogOut = null; rootView.removeView(scrim); if (ask) r.cancel(); else r.confirm(); };
    String[] labels = ask ? new String[] {"Cancel", "OK"} : new String[] {"OK"};
    for (String label : labels) {
      final boolean yes = "OK".equals(label);
      android.widget.Button b = new android.widget.Button(this); b.setText(label); b.setAllCaps(false); b.setTextColor(yes ? 0xFF141414 : 0xFFE8E4D8);
      b.setBackgroundColor(yes ? 0xFFFF5A1F : 0xFF34322E);
      b.setOnClickListener(x -> { if (done[0]) return; done[0] = true; dialogOut = null; rootView.removeView(scrim); if (yes) r.confirm(); else r.cancel(); });
      android.widget.LinearLayout.LayoutParams lp = new android.widget.LinearLayout.LayoutParams(0, Math.round(40 * d), 1); lp.setMargins(Math.round(3 * d), 0, Math.round(3 * d), 0);
      row.addView(b, lp);
    }
    box.addView(row);
    FrameLayout.LayoutParams bp = new FrameLayout.LayoutParams(-1, -2, android.view.Gravity.CENTER); bp.setMargins(Math.round(10 * d), 0, Math.round(10 * d), 0);
    scrim.addView(box, bp);
    rootView.addView(scrim, new FrameLayout.LayoutParams(-1, -1));
    return true;
  }

  /* ---- Dream Deck: touches and buttons from the phone act like real ones ---- */
  private void remoteTouch(int a, int id, float nx, float ny) {
    View dv = getWindow().getDecorView();
    float x = Math.max(0, Math.min(1, nx)) * dv.getWidth(), y = Math.max(0, Math.min(1, ny)) * dv.getHeight();
    long now = SystemClock.uptimeMillis();
    if (a == 0) {
      if (rPtr.get(id) != null) remoteTouch(2, id, nx, ny);
      if (rPtr.size() == 0) rDown = now;
      rPtr.put(id, new float[] {x, y});
      int idx = rPtr.indexOfKey(id);
      injectTouch(rPtr.size() == 1 ? MotionEvent.ACTION_DOWN : MotionEvent.ACTION_POINTER_DOWN | (idx << MotionEvent.ACTION_POINTER_INDEX_SHIFT), now);
    } else if (a == 1) {
      float[] p = rPtr.get(id); if (p == null) return;
      p[0] = x; p[1] = y; injectTouch(MotionEvent.ACTION_MOVE, now);
    } else if (a == 2) {
      float[] p = rPtr.get(id); if (p == null) return;
      p[0] = x; p[1] = y;
      int idx = rPtr.indexOfKey(id);
      injectTouch(rPtr.size() == 1 ? MotionEvent.ACTION_UP : MotionEvent.ACTION_POINTER_UP | (idx << MotionEvent.ACTION_POINTER_INDEX_SHIFT), now);
      rPtr.remove(id);
    } else {
      if (rPtr.size() > 0) injectTouch(MotionEvent.ACTION_CANCEL, now);
      rPtr.clear();
    }
  }
  private void injectTouch(int action, long now) {
    int n = rPtr.size();
    MotionEvent.PointerProperties[] pp = new MotionEvent.PointerProperties[n];
    MotionEvent.PointerCoords[] pc = new MotionEvent.PointerCoords[n];
    for (int i = 0; i < n; i++) {
      pp[i] = new MotionEvent.PointerProperties(); pp[i].id = rPtr.keyAt(i); pp[i].toolType = MotionEvent.TOOL_TYPE_FINGER;
      pc[i] = new MotionEvent.PointerCoords(); pc[i].x = rPtr.valueAt(i)[0]; pc[i].y = rPtr.valueAt(i)[1]; pc[i].pressure = 1; pc[i].size = 0.1f;
    }
    MotionEvent e = MotionEvent.obtain(rDown, now, action, n, pp, pc, 0, 0, 1, 1, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0);
    try { dispatchTouchEvent(e); } catch (Exception ignored) { } finally { e.recycle(); }
  }
  /** what: 1 = wheel up, 2 = wheel down, 3 = side button. Sent as the keys the R1's own hardware sends. */
  private void remoteKey(int a, int what) {
    int k = what == 1 ? KeyEvent.KEYCODE_VOLUME_UP : what == 2 ? KeyEvent.KEYCODE_VOLUME_DOWN : what == 3 ? KeyEvent.KEYCODE_BACK : 0;
    if (k == 0) return;
    long now = SystemClock.uptimeMillis();
    try { dispatchKeyEvent(new KeyEvent(now, now, a == 0 ? KeyEvent.ACTION_DOWN : KeyEvent.ACTION_UP, k, 0)); } catch (Exception ignored) { }
  }
  /* ---- Broadcast to Link ---- */
  private void askCapture() {
    try { startActivityForResult(getSystemService(MediaProjectionManager.class).createScreenCaptureIntent(), REQ_PROJ); }
    catch (Exception e) { castWant = false; js("window.__linkCast&&__linkCast('error:This Android can\\'t capture app audio',0)"); }
  }
  private String startCast(String name) {
    if (!bridge.linkStart()) return "Link didn't start";
    return cast.start(ClipService.projection, name);
  }

  private void js(String code) { ui.post(() -> web.evaluateJavascript(code, null)); }
  private void open(String s) { js("window.__open&&__open(" + JSONObject.quote(s) + ")"); }
  private void browse(String u) {
    if (!u.startsWith("https://")) return;
    yt.loadUrl(u);
    ytBox.setVisibility(View.VISIBLE);
    yt.requestFocus();
  }
  private void closeYt() {
    if (rec != null) stopRec();
    ytBox.setVisibility(View.GONE);
    yt.loadUrl("about:blank"); // stops its sound
    web.requestFocus();
  }

  /* ---- vault helpers ---- */
  private File vaultFile(String path) {
    try {
      File base = new File(getFilesDir(), "vault"); base.mkdirs();
      File f = new File(base, path == null ? "" : path).getCanonicalFile();
      return f.getPath().startsWith(base.getCanonicalPath()) ? f : null;
    } catch (IOException e) { return null; }
  }
  private static boolean rmrf(File f) { File[] k = f.listFiles(); if (k != null) for (File c : k) rmrf(c); return f.delete(); }
  private static void du(File f, long[] t) { File[] k = f.listFiles(); if (k == null) { t[0] += f.length(); return; } for (File c : k) du(c, t); }

  /* ---- clip capture ---- */
  private void setArm(boolean on) {
    if (!on) { armed = false; wantArm = false; if (rec != null) stopRec(); drawRec(0, 0); js("window.__clip&&__clip('disarmed')"); return; }
    if (ClipService.projection != null) { armed = true; drawRec(0, 0); js("window.__clip&&__clip('ready')"); return; }
    if (!has(Manifest.permission.RECORD_AUDIO)) { wantArm = true; requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, REQ_MIC); return; }
    wantArm = true;
    try { startActivityForResult(getSystemService(MediaProjectionManager.class).createScreenCaptureIntent(), REQ_PROJ); }
    catch (Exception e) { wantArm = false; js("window.__clip&&__clip('error','This Android can\\'t capture app audio')"); }
  }
  private void toggleRec() {
    long now = System.currentTimeMillis();
    if (now - lastToggle < 700) return;
    lastToggle = now;
    if (rec != null) { stopRec(); return; }
    if (ClipService.projection == null) { setArm(true); return; }
    Clips.Rec r = clips.new Rec(ClipService.projection, new Clips.RecListener() {
      long last;
      @Override public void onLevel(double sec, int peak) {
        long t = System.currentTimeMillis(); if (t - last < 200) return; last = t;
        ui.post(() -> drawRec(sec, peak));
      }
      @Override public void onDone(String name, String err) {
        ui.post(() -> {
          rec = null; buzz(); drawRec(0, 0);
          js("window.__clip&&__clip('done'," + JSONObject.quote(name == null ? "" : name) + "," + JSONObject.quote(err == null ? "" : err) + ")");
        });
      }
    });
    rec = r; r.start(); buzz(); drawRec(0, 0);
    js("window.__clip&&__clip('rec')");
  }
  private void stopRec() { Clips.Rec r = rec; if (r != null) r.stop = true; }
  private void drawRec(double sec, int peak) {
    if (clipBtn != null) clipBtn.setText(rec != null ? "■ Stop" : armed ? "◉ Armed" : wantArm ? "…" : "● Clip");
    GradientDrawable bg = new GradientDrawable();
    bg.setCornerRadius(40);
    if (rec != null) {
      int bars = Math.min(8, (int) Math.round(Math.sqrt(peak / 32768.0) * 8));
      String meter = "▮▮▮▮▮▮▮▮".substring(0, bars) + "▯▯▯▯▯▯▯▯".substring(0, 8 - bars);
      int s = (int) sec;
      recView.setText("● REC " + s / 60 + ":" + (s % 60 < 10 ? "0" : "") + s % 60 + "  " + meter + "\n■ TAP HERE TO STOP");
      bg.setColor(0xeee0302a);
      recView.setVisibility(View.VISIBLE);
    } else recView.setVisibility(View.GONE);      // ready-to-record shows nothing; only an actual recording shows the bar
    if (rec != null) recView.setTextSize(22);
    recView.setBackground(bg);
  }
  private void buzz() {
    try { recView.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS, HapticFeedbackConstants.FLAG_IGNORE_GLOBAL_SETTING | HapticFeedbackConstants.FLAG_IGNORE_VIEW_SETTING); } catch (Exception ignored) {}
    try { Vibrator v = getSystemService(Vibrator.class); if (v != null && v.hasVibrator()) v.vibrate(VibrationEffect.createOneShot(35, VibrationEffect.DEFAULT_AMPLITUDE)); } catch (Exception ignored) {}
  }
  private OutputStream downloads(String name, String type) throws IOException {
    name = name.replaceAll("[^A-Za-z0-9 ._-]", "_");
    if (Build.VERSION.SDK_INT >= 29) {
      ContentValues cv = new ContentValues();
      cv.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
      cv.put(MediaStore.MediaColumns.MIME_TYPE, type);
      cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + FOLDER);
      Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
      if (u == null) throw new IOException("no file");
      return getContentResolver().openOutputStream(u);
    }
    File d = new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), FOLDER);
    d.mkdirs();
    return new FileOutputStream(new File(d, name));
  }
  /** Copy a shared or picked file into the cache and hand JS a URL for it. */
  private void importUri(Uri u, String name) {
    new Thread(() -> {
      try {
        File f = File.createTempFile("imp", ".bin", getCacheDir());
        try (InputStream in = getContentResolver().openInputStream(u); OutputStream out = new FileOutputStream(f)) {
          byte[] b = new byte[65536]; int n; while ((n = in.read(b)) > 0) out.write(b, 0, n);
        }
        String tok = Long.toString(System.nanoTime(), 36);
        synchronized (imports) { imports.put(tok, f); }
        String js = "window.__importUrl&&__importUrl(" + JSONObject.quote(HOME + "import/" + tok) + "," + JSONObject.quote(name == null ? "shared sound" : name) + ")";
        if (loaded) js(js); else ui.postDelayed(() -> js(js), 1500);
      } catch (Exception e) { js("App.toast&&App.toast('That file could not be opened')"); }
    }).start();
  }

  /* ---- USB MIDI ---- */
  private void startMidi() {
    midi = (MidiManager) getSystemService(Context.MIDI_SERVICE);
    if (midi == null) return;
    midi.registerDeviceCallback(midiCb = new MidiManager.DeviceCallback() {
      @Override public void onDeviceAdded(MidiDeviceInfo i) { attach(i); }
      @Override public void onDeviceRemoved(MidiDeviceInfo i) { detach("" + i.getId()); }
    }, ui);
    for (MidiDeviceInfo i : midi.getDevices()) attach(i);
  }

  private void attach(MidiDeviceInfo info) {
    final String id = "" + info.getId();
    if (info.getInputPortCount() < 1) return;
    synchronized (devs) { if (devs.containsKey(id)) return; devs.put(id, new Dev()); }
    String n = info.getProperties().getString(MidiDeviceInfo.PROPERTY_PRODUCT);
    if (n == null) n = info.getProperties().getString(MidiDeviceInfo.PROPERTY_NAME);
    final String name = n == null ? "USB MIDI" : n;
    if (info.getType() == MidiDeviceInfo.TYPE_BLUETOOTH) { synchronized (devs) { devs.remove(id); } return; } // opened via btConnect
    midi.openDevice(info, d -> opened(id, d, name), ui);
  }

  private void opened(String id, MidiDevice d, String name) {
    if (d == null) { detach(id); return; }
    boolean gone;
    synchronized (devs) { gone = !devs.containsKey(id); }
    if (gone) { try { d.close(); } catch (IOException e) { } return; } // unplugged while opening
    Dev x = new Dev();
    x.device = d;
    MidiDeviceInfo info = d.getInfo();
    if (info.getInputPortCount() > 0) x.in = d.openInputPort(0);
    x.name = name;
    if (info.getOutputPortCount() > 0) {
      x.out = d.openOutputPort(0);
      if (x.out != null) x.out.connect(new Reader(id));
    }
    if (x.in == null && x.out == null) { try { d.close(); } catch (IOException e) { } detach(id); return; }
    synchronized (devs) { devs.put(id, x); }
    changed();
  }

  /* ---- Bluetooth MIDI controllers: Eepy Pal as the central (scans and connects) ---- */
  static final java.util.UUID MIDI_SVC = java.util.UUID.fromString("03B80E5A-EDE8-4B33-A751-6CE34EC4C700");
  private android.bluetooth.le.ScanCallback scanCb;
  private final Map<String, String> btFound = new java.util.LinkedHashMap<>();

  @SuppressWarnings("MissingPermission")
  private String btScan(boolean on) {
    android.bluetooth.BluetoothManager bm = getSystemService(android.bluetooth.BluetoothManager.class);
    android.bluetooth.BluetoothAdapter ad = bm == null ? null : bm.getAdapter();
    if (ad == null || !ad.isEnabled()) return "Turn Bluetooth on first";
    android.bluetooth.le.BluetoothLeScanner sc = ad.getBluetoothLeScanner();
    if (sc == null) return "Bluetooth scanning isn't available";
    if (scanCb != null) { try { sc.stopScan(scanCb); } catch (Exception e) { } scanCb = null; }
    if (!on) return "off";
    synchronized (btFound) { btFound.clear(); }
    scanCb = new android.bluetooth.le.ScanCallback() {
      @Override public void onScanResult(int type, android.bluetooth.le.ScanResult r) {
        String a = r.getDevice().getAddress(), n = null;
        try { n = r.getDevice().getName(); } catch (Exception e) { }
        if (n == null && r.getScanRecord() != null) n = r.getScanRecord().getDeviceName();
        boolean fresh;
        synchronized (btFound) { fresh = !btFound.containsKey(a); btFound.put(a, n == null ? "BLE MIDI " + a.substring(a.length() - 5) : n); }
        if (fresh) btList();
      }
      @Override public void onScanFailed(int code) { js("window.__bt&&__bt('fail'," + code + ")"); }
    };
    android.bluetooth.le.ScanFilter f = new android.bluetooth.le.ScanFilter.Builder().setServiceUuid(new android.os.ParcelUuid(MIDI_SVC)).build();
    sc.startScan(java.util.Collections.singletonList(f), new android.bluetooth.le.ScanSettings.Builder().setScanMode(android.bluetooth.le.ScanSettings.SCAN_MODE_LOW_LATENCY).build(), scanCb);
    if (btStop != null) ui.removeCallbacks(btStop);
    btStop = () -> { btStop = null; btScan(false); js("window.__bt&&__bt('done')"); };
    ui.postDelayed(btStop, 15000);
    return "scanning";
  }

  private void btList() {
    JSONArray a = new JSONArray();
    synchronized (btFound) { for (Map.Entry<String, String> e : btFound.entrySet()) try { a.put(new JSONObject().put("addr", e.getKey()).put("name", e.getValue())); } catch (JSONException x) { } }
    js("window.__bt&&__bt('found'," + a + ")");
  }

  @SuppressWarnings("MissingPermission")
  private String btConnect(String addr) {
    android.bluetooth.BluetoothManager bm = getSystemService(android.bluetooth.BluetoothManager.class);
    if (bm == null || bm.getAdapter() == null || midi == null) return "No Bluetooth";
    if (!android.bluetooth.BluetoothAdapter.checkBluetoothAddress(addr)) return "Bad address";
    final String id = "bt:" + addr;
    final String name; synchronized (btFound) { String n = btFound.get(addr); name = n == null ? "BLE MIDI" : n; }
    synchronized (devs) { if (devs.containsKey(id)) return "already"; devs.put(id, new Dev()); }
    btScan(false);
    midi.openBluetoothDevice(bm.getAdapter().getRemoteDevice(addr), d -> {
      if (d == null) { detach(id); js("window.__bt&&__bt('err'," + JSONObject.quote(name) + ")"); return; }
      opened(id, d, name);
      js("window.__bt&&__bt('conn'," + JSONObject.quote(name) + ")");
    }, ui);
    return "connecting";
  }

  private void detach(String id) {
    Dev x;
    synchronized (devs) { x = devs.remove(id); }
    if (x != null) {
      try { if (x.in != null) x.in.close(); } catch (IOException e) { }
      try { if (x.out != null) x.out.close(); } catch (IOException e) { }
      try { if (x.device != null) x.device.close(); } catch (IOException e) { }
    }
    changed();
  }

  private void changed() { js("window.__midiPorts&&__midiPorts(" + list() + ")"); }

  private String list() {
    JSONArray a = new JSONArray();
    synchronized (devs) {
      for (Map.Entry<String, Dev> e : devs.entrySet()) {
        Dev d = e.getValue();
        if (d.in == null && d.out == null) continue;
        try { a.put(new JSONObject().put("id", e.getKey()).put("name", d.name).put("canSend", d.in != null)); } catch (JSONException x) { }
      }
    }
    return a.toString();
  }

  /** EP → Bluetooth: what the K.O. II sends (notes, CC, clock, start/stop) also goes to every Bluetooth MIDI device the R1 is connected to. */
  private volatile boolean epToBt = true;
  private void toBt(String from, byte[] m, int off, int n) {
    if (!epToBt || from.startsWith("bt:") || "phone".equals(from)) return;
    java.util.List<MidiInputPort> ps = new java.util.ArrayList<>();
    synchronized (devs) { for (Map.Entry<String, Dev> e : devs.entrySet()) if (e.getKey().startsWith("bt:") && e.getValue().in != null) ps.add(e.getValue().in); }
    for (MidiInputPort p : ps) try { p.send(m, off, n); } catch (Exception ignored) {}
  }
  /** Link Audio follows the R1 volume (squared, so it feels like a volume knob). */
  void linkGain() {
    android.media.AudioManager am = getSystemService(android.media.AudioManager.class);
    if (am == null) return;
    if (link == null) { float q = am.getStreamVolume(android.media.AudioManager.STREAM_MUSIC) / (float) Math.max(1, am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC)); SpeakerCopy.gain = q * q; return; }
    float r = am.getStreamVolume(android.media.AudioManager.STREAM_MUSIC) / (float) Math.max(1, am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC));
    link.setMaster(r * r); SpeakerCopy.gain = r * r;
  }
  private MidiInputPort port(String id) {
    synchronized (devs) { Dev x = devs.get(id); return x == null ? null : x.in; }
  }

  static byte[] readAll(InputStream in) throws IOException { java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream(); byte[] t = new byte[8192]; int n; while ((n = in.read(t)) > 0) b.write(t, 0, n); return b.toByteArray(); }
  static byte[] hex(String h) {
    int n = h.length() / 2;
    byte[] b = new byte[n];
    for (int i = 0; i < n; i++) b[i] = (byte) Integer.parseInt(h.substring(i * 2, i * 2 + 2), 16);
    return b;
  }

  static String toHex(byte[] b, int off, int n) {
    StringBuilder s = new StringBuilder(n * 2);
    for (int i = off; i < off + n; i++) { int v = b[i] & 0xff; if (v < 16) s.append('0'); s.append(Integer.toHexString(v)); }
    return s.toString();
  }

  /** Splits the incoming byte stream into whole messages for the page (and the iPad). */
  private class Reader extends MidiReceiver {
    private final String id;
    private int status, need, have;
    private final byte[] msg = new byte[3];
    private final java.io.ByteArrayOutputStream sx = new java.io.ByteArrayOutputStream();
    private boolean inSx;
    Reader(String id) { this.id = id; }
    @Override public void onSend(byte[] m, int off, int n, long t) {
      for (int i = off; i < off + n; i++) {
        int v = m[i] & 0xff;
        if (v >= 0xF8) {                                   // clock and transport
          { long now = System.nanoTime(), at = t > 0 && t <= now && now - t < 1_000_000_000L ? t : now;       // when it arrived, so a busy page can't bend the timing
            final String s = "window.__midiRT&&__midiRT(" + v + "," + at / 1e6 + ")"; rtUi.post(() -> web.evaluateJavascript(s, null)); }
          ble.send(new byte[] {(byte) v}, 0, 1);
          toBt(id, new byte[] {(byte) v}, 0, 1);
          continue;
        }
        if (inSx) {
          if (v == 0xF7) {
            sx.write(v); inSx = false;
            byte[] b = sx.toByteArray();
            js("window.__midiSx&&__midiSx(" + JSONObject.quote(id) + ",'" + toHex(b, 0, b.length) + "')");
            continue;
          }
          if ((v & 0x80) == 0) { if (sx.size() < 1 << 20) sx.write(v); continue; }
          inSx = false;                                    // aborted sysex: treat as a new status
        }
        if (v == 0xF0) { inSx = true; sx.reset(); sx.write(v); continue; }
        if ((v & 0x80) != 0) {
          status = v; need = BleMidi.dataLen(v); have = 0; msg[0] = (byte) v;
          if (need > 0) continue;
        } else {
          if (status == 0) continue;
          msg[1 + have++] = (byte) v;
          if (have < need) continue;
        }
        if (status == 0xF2) { final String s = "window.__midiSPP&&__midiSPP(" + ((msg[1] & 0x7f) | (msg[2] & 0x7f) << 7) + ")"; rtUi.post(() -> web.evaluateJavascript(s, null)); }   // in line with start/continue
        int kind = status & 0xF0;
        if (kind == 0x80 || kind == 0x90 || kind == 0xB0) {
          js("window.__midiIn&&__midiIn(" + (msg[0] & 0xff) + "," + (msg[1] & 0xff) + "," + (need > 1 ? (msg[2] & 0xff) : 0) + "," + JSONObject.quote(id) + ")");
        }
        ble.send(msg, 0, 1 + need);
        toBt(id, msg, 0, 1 + need);
        have = 0;
        if (status >= 0xF0) status = 0;                   // no running status for system messages
      }
    }
  }

  /* ---- Bluetooth MIDI (iPad -> R1 -> EP) ---- */
  private void fromBle(byte[] m) {
    if (bleToPage) {
      js("window.__bleIn&&__bleIn('" + toHex(m, 0, m.length) + "')");
      int k = m[0] & 0xF0;
      if (k == 0x80 || k == 0x90) return;                 // notes go through the chord engine instead
    }
    MidiInputPort p = port(bleTarget);
    if (p != null) { try { p.send(m, 0, m.length); } catch (IOException e) { } }
    if (!bleToPage) js("window.__bleIn&&__bleIn('" + toHex(m, 0, Math.min(m.length, 3)) + "')");
  }

  /** Sends scheduled MIDI at the right moment on its own high-priority thread (sequencer, strums, clock). */
  static class Sched extends Thread {
    static class Ev { final MidiInputPort p; final byte[] m; final long t; final long seq; Ev(MidiInputPort p, byte[] m, long t, long q) { this.p = p; this.m = m; this.t = t; this.seq = q; } }
    private final java.util.PriorityQueue<Ev> q = new java.util.PriorityQueue<>(64,
        (a, b) -> a.t != b.t ? Long.compare(a.t, b.t) : Long.compare(a.seq, b.seq));
    private long n;
    private volatile boolean alive = true;
    Sched() { super("ep-midi-sched"); setPriority(Thread.MAX_PRIORITY); setDaemon(true); }
    void add(MidiInputPort p, byte[] m, long t) {
      synchronized (q) { q.add(new Ev(p, m, t, n++)); }
      java.util.concurrent.locks.LockSupport.unpark(this);
    }
    void quit() { alive = false; java.util.concurrent.locks.LockSupport.unpark(this); }
    @Override public void run() {
      while (alive) {
        Ev e;
        synchronized (q) { e = q.peek(); }
        if (e == null) { java.util.concurrent.locks.LockSupport.park(this); continue; }
        long wait = e.t - System.nanoTime();
        if (wait > 200_000L) { java.util.concurrent.locks.LockSupport.parkNanos(this, wait - 150_000L); continue; }
        while (System.nanoTime() < e.t) { /* spin the last few hundred microseconds */ }
        synchronized (q) { q.remove(e); }
        try { e.p.send(e.m, 0, e.m.length); } catch (Exception x) { }
      }
    }
  }
  private final Sched sched = new Sched();

  private class Bridge {
    @JavascriptInterface public double nanoMs() { return System.nanoTime() / 1e6; }
    @JavascriptInterface public String list() { return MainActivity.this.list(); }
    @JavascriptInterface public void send(String id, String hexMsg) { sendAt(id, hexMsg, 0); }
    /** delayMs > 0 schedules the message on Android's MIDI clock for steady timing. */
    @JavascriptInterface public void sendAt(String id, String hexMsg, double delayMs) {
      MidiInputPort p = port(id);
      if (p == null || hexMsg == null || hexMsg.length() < 2) return;
      try {
        byte[] m = hex(hexMsg);
        if (delayMs > 0.5) sched.add(p, m, System.nanoTime() + (long) (delayMs * 1e6));
        else p.send(m, 0, m.length);
      } catch (IOException | NumberFormatException e) { /* unplugged mid-send */ }
    }
    @JavascriptInterface public void youtube(String u) { ui.post(() -> browse(u)); }
    @JavascriptInterface public int rotation() { return prefs.getInt("rot", 0) & 3; }
    @JavascriptInterface public int rotate() {
      int r = (prefs.getInt("rot", 0) + 1) & 3;
      prefs.edit().putInt("rot", r).apply();
      ui.post(() -> setRequestedOrientation(ORIENT[r]));
      return r;
    }
    @JavascriptInterface public String battery() {
      Intent i = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
      if (i == null) return "{}";
      int lvl = i.getIntExtra(BatteryManager.EXTRA_LEVEL, -1), sc = i.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
      int st = i.getIntExtra(BatteryManager.EXTRA_STATUS, 0);
      boolean chg = st == BatteryManager.BATTERY_STATUS_CHARGING || st == BatteryManager.BATTERY_STATUS_FULL;
      return "{\"pct\":" + (lvl < 0 ? -1 : Math.round(lvl * 100f / sc)) + ",\"charging\":" + chg + "}";
    }
    @JavascriptInterface public boolean micAllowed() { return has(Manifest.permission.RECORD_AUDIO); }
    @JavascriptInterface public void exitApp() {
      ui.post(() -> finishAndRemoveTask());
    }
    @JavascriptInterface public void minimize() {
      ui.post(() -> moveTaskToBack(true));
    }
    /** R1 media volume up/down one step. Returns "now/max". */
    @JavascriptInterface public String volume(int dir) {
      android.media.AudioManager am = getSystemService(android.media.AudioManager.class);
      if (am == null) return "";
      if (dir != 0) am.adjustStreamVolume(android.media.AudioManager.STREAM_MUSIC, dir > 0 ? android.media.AudioManager.ADJUST_RAISE : android.media.AudioManager.ADJUST_LOWER, 0);
      linkGain();
      return am.getStreamVolume(android.media.AudioManager.STREAM_MUSIC) + "/" + am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC);
    }
    /** Opens another app by package (e.g. R1-Muse) or, with "home", Android's default-home settings. */
    @JavascriptInterface public boolean openApp(String pkg) {
      try {
        Intent i = "home".equals(pkg) ? new Intent(android.provider.Settings.ACTION_HOME_SETTINGS) : MUSE_PKG.equals(pkg) ? HomeActivity.museIntent(getPackageManager()) : getPackageManager().getLaunchIntentForPackage(pkg);
        if (i == null) return false;
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); startActivity(i); return true;
      } catch (Exception e) { return false; }
    }
    @JavascriptInterface public String shareStart() { String r = share.start(); if (share.running()) { String ip = Share.localIp(); if (ip != null) linkServer.start(ip); } return r; }
    @JavascriptInterface public void shareStop() { share.stop(); linkServer.stopWhenIdle(); }
    @JavascriptInterface public String audioRoute() { return SpeakerCopy.route(MainActivity.this); }
    /** Everything about where sound goes, for fixing USB audio to the K.O. II. Also probes: plays a moment of silence each
     *  way an app can open an output and records where Android really put it. */
    @JavascriptInterface public String audioReport() {
      StringBuilder r = new StringBuilder();
      android.media.AudioManager am = getSystemService(android.media.AudioManager.class);
      r.append("Android ").append(android.os.Build.VERSION.RELEASE).append(" (API ").append(android.os.Build.VERSION.SDK_INT).append(") · ").append(android.os.Build.MODEL).append('\n');
      r.append("mode ").append(am.getMode()).append(" · music active ").append(am.isMusicActive()).append(" · music vol ").append(am.getStreamVolume(3)).append('/').append(am.getStreamMaxVolume(3))
       .append(" · system vol ").append(am.getStreamVolume(1)).append('/').append(am.getStreamMaxVolume(1)).append('\n');
      r.append("OUTPUTS:\n");
      for (android.media.AudioDeviceInfo d : am.getDevices(android.media.AudioManager.GET_DEVICES_OUTPUTS))
        r.append("  #").append(d.getId()).append(" type ").append(d.getType()).append(' ').append(d.getProductName()).append(" rates ").append(java.util.Arrays.toString(d.getSampleRates())).append(" ch ").append(java.util.Arrays.toString(d.getChannelCounts())).append('\n');
      r.append("INPUTS:\n");
      for (android.media.AudioDeviceInfo d : am.getDevices(android.media.AudioManager.GET_DEVICES_INPUTS))
        r.append("  #").append(d.getId()).append(" type ").append(d.getType()).append(' ').append(d.getProductName()).append('\n');
      int[] mr = SpeakerCopy.mediaRoute(MainActivity.this);
      r.append("media is routed to types: ").append(mr == null ? "unknown" : java.util.Arrays.toString(mr)).append(" · usbMissed ").append(SpeakerCopy.usbMissed(MainActivity.this)).append('\n');
      r.append("capture permission: ").append(ClipService.projection != null).append(" · usb copy running: ").append(usbCopy.running()).append(" (").append(usbCopy.route).append(") · speaker copy: ").append(speakerCopy.running()).append('\n');
      r.append("last route: ").append(Route.last).append('\n');
      try {
        for (android.media.AudioPlaybackConfiguration c : am.getActivePlaybackConfigurations()) {
          Object dev = null; try { dev = c.getClass().getMethod("getAudioDeviceInfo").invoke(c); } catch (Throwable ignored) { }
          r.append("  playing: usage ").append(c.getAudioAttributes().getUsage()).append(" → ").append(dev == null ? "?" : Route.kind((android.media.AudioDeviceInfo) dev)).append('\n');
        }
      } catch (Throwable ignored) { }
      android.media.AudioDeviceInfo usb = SpeakerCopy.usbOut(MainActivity.this);
      r.append("PROBE (where Android puts a stream):\n");
      int[][] ways = {{android.media.AudioAttributes.USAGE_MEDIA, 0}, {android.media.AudioAttributes.USAGE_MEDIA, 1}, {android.media.AudioAttributes.USAGE_ASSISTANCE_SONIFICATION, 1},
          {android.media.AudioAttributes.USAGE_NOTIFICATION_EVENT, 1}, {android.media.AudioAttributes.USAGE_GAME, 1}, {android.media.AudioAttributes.USAGE_ALARM, 1}};
      for (int[] w : ways) {
        try {
          android.media.AudioTrack t = new android.media.AudioTrack.Builder()
              .setAudioAttributes(new android.media.AudioAttributes.Builder().setUsage(w[0]).build())
              .setAudioFormat(new android.media.AudioFormat.Builder().setEncoding(android.media.AudioFormat.ENCODING_PCM_16BIT).setSampleRate(48000).setChannelMask(android.media.AudioFormat.CHANNEL_OUT_STEREO).build())
              .setBufferSizeInBytes(19200).setTransferMode(android.media.AudioTrack.MODE_STREAM).build();
          if (w[1] == 1 && usb != null) t.setPreferredDevice(usb);
          t.play(); short[] z = new short[1920]; android.media.AudioDeviceInfo got = null;
          for (int i = 0; i < 10; i++) { t.write(z, 0, z.length, android.media.AudioTrack.WRITE_NON_BLOCKING); Thread.sleep(25); android.media.AudioDeviceInfo g = t.getRoutedDevice(); if (g != null) got = g; }
          r.append("  usage ").append(w[0]).append(w[1] == 1 ? " pinned to USB" : " unpinned").append(" → ").append(Route.kind(got)).append('\n');
          t.stop(); t.release();
        } catch (Throwable e) { r.append("  usage ").append(w[0]).append(" failed: ").append(e.getMessage()).append('\n'); }
      }
      r.append("EP input held open: ").append(epIn.running()).append(" (peak ").append(epIn.level).append(") · mic permission ").append(has(Manifest.permission.RECORD_AUDIO)).append('\n');
      r.append(EpInput.loopTest(MainActivity.this, epIn)).append('\n');
      return r.toString();
    }
    @JavascriptInterface public void epKeepIn(boolean on) { prefs.edit().putBoolean("epKeepIn", on).apply(); if (on) checkUsbRoute(); else epIn.stop(); }
    @JavascriptInterface public boolean speakerCopyOn() { return speakerCopy.running(); }
    @JavascriptInterface public String speakerCopy(boolean on) {
      if (!on) { new Thread(speakerCopy::stop).start(); prefs.edit().putBoolean("spkCopy", false).apply(); return "off"; }
      prefs.edit().putBoolean("spkCopy", true).apply();
      if (ClipService.projection == null) { ui.post(() -> setArm(true)); return "asking"; }
      return speakerCopy.start(MainActivity.this, ClipService.projection);
    }
    @JavascriptInterface public void remotePush(String json) { share.state = json == null ? "{}" : json; }
    /* phone side: connect to an R1 and send it MIDI and sound */
    @JavascriptInterface public void r1Connect(String host, String pin) { new Thread(() -> { String r = linkClient.connect(host, pin); if (!"ok".equals(r)) js("window.__r1Link&&__r1Link('error'," + JSONObject.quote(r) + ")"); }).start(); }
    @JavascriptInterface public void r1Close() { new Thread(() -> linkClient.close()).start(); }
    @JavascriptInterface public boolean r1Connected() { return linkClient.connected(); }
    @JavascriptInterface public void r1Midi(String hexMsg) { if (hexMsg == null || hexMsg.length() < 2) return; try { byte[] m = hex(hexMsg); r1Tx.execute(() -> linkClient.midi(m)); } catch (Exception ignored) { } }
    @JavascriptInterface public String r1Audio(String source) {
      if ("off".equals(source)) { new Thread(() -> linkClient.stopAudio()).start(); return "off"; }
      if ("mic".equals(source) && !has(Manifest.permission.RECORD_AUDIO)) { ui.post(() -> requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, REQ_MIC)); return "asking"; }
      if ("phone".equals(source) && ClipService.projection == null) { ui.post(() -> setArm(true)); return "asking"; }
      return linkClient.startAudio(source, ClipService.projection);
    }
    @JavascriptInterface public String shareInfo() { return share.info(); }

    /* Dream Deck (this R1 → a phone) */
    @JavascriptInterface public String screenSet(boolean on) {
      prefs.edit().putBoolean("screenOn", on).apply();
      if (on) screen.start(); else screen.stop();
      return screenInfo();
    }
    /** 'big' in Eepy Pal 3 (the phone build, its own package), 'r1' in the R1 build */
    @JavascriptInterface public String variant() { return getPackageName().endsWith("eepypal3") ? "big" : "r1"; }
    @JavascriptInterface public String screenInfo() {
      try {
        String ip = Share.localIp();
        return new JSONObject().put("on", screen.on()).put("pin", screen.on() ? screen.pin() : "").put("ip", ip == null ? "" : ip)
            .put("viewer", screen.viewer() == null ? "" : screen.viewer()).put("paired", screen.paired()).put("id", screen.id())
            .put("phone", getResources().getConfiguration().smallestScreenWidthDp >= 330).toString();
      } catch (Exception e) { return "{}"; }
    }
    @JavascriptInterface public void screenForget() { screen.forget(); }
    /** On a phone: open Dream Deck, or ask the launcher to pin its icon to the home screen. */
    @JavascriptInterface public String dreamDeck(String what) {
      try {
        android.content.ComponentName cn = new android.content.ComponentName(MainActivity.this, ScreenActivity.class);
        getPackageManager().setComponentEnabledSetting(cn, PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP);
        Intent i = new Intent(Intent.ACTION_MAIN).setComponent(cn).addCategory(Intent.CATEGORY_LAUNCHER).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if ("pin".equals(what)) {
          android.content.pm.ShortcutManager sm = getSystemService(android.content.pm.ShortcutManager.class);
          if (sm == null || !sm.isRequestPinShortcutSupported()) return "This launcher can't add icons from apps: find Dream Deck in the app drawer and drag it out.";
          sm.requestPinShortcut(new android.content.pm.ShortcutInfo.Builder(MainActivity.this, "dreamdeck").setShortLabel("Dream Deck")
              .setIcon(android.graphics.drawable.Icon.createWithResource(MainActivity.this, getResources().getIdentifier("icon_screen", "drawable", MainActivity.class.getPackage().getName()))).setIntent(i).build(), null);
          return "asked";
        }
        ui.post(() -> startActivity(i));
        return "ok";
      } catch (Exception e) { return "Couldn't: " + e.getMessage(); }
    }

    /* Broadcast to Link (this phone's other apps → a Link Audio channel) */
    @JavascriptInterface public String linkCastSet(boolean on, String name) {
      if (name != null && !name.trim().isEmpty()) prefs.edit().putString("castName", name.trim()).apply();
      if (!on) { castWant = false; new Thread(() -> cast.stop()).start(); return "off"; }
      if (!LinkAudioBridge.AVAILABLE) return "Link isn't in this build";
      if (ClipService.projection != null) { String r = startCast(prefs.getString("castName", "Phone")); return "ok".equals(r) ? "on" : r; }
      castWant = true;
      ui.post(() -> { if (!has(Manifest.permission.RECORD_AUDIO)) requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, REQ_MIC); else askCapture(); });
      return "asking";
    }
    @JavascriptInterface public String linkCastInfo() {
      try { return new JSONObject().put("on", cast.running()).put("name", prefs.getString("castName", android.os.Build.MODEL)).toString(); } catch (Exception e) { return "{}"; }
    }
    @JavascriptInterface public void linkCastName(String name) { if (name == null || name.trim().isEmpty()) return; prefs.edit().putString("castName", name.trim()).apply(); cast.rename(name.trim()); }
    @JavascriptInterface public String museSideState() {
      if (!has("android.permission.WRITE_SECURE_SETTINGS")) return "noperm";
      if (!prefs.getBoolean("museTakeover", true)) return "off";
      return prefs.getString("museSvc", null) != null ? "taken" : "absent";
    }
    @JavascriptInterface public void museTakeover(boolean on) {
      prefs.edit().putBoolean("museTakeover", on).apply();
      ui.post(() -> museSide(MainActivity.this, on));
    }
    @JavascriptInterface public void keepAwake(String mode) { prefs.edit().putString("keepAwake", mode).apply(); ui.post(() -> awake(null, false)); }
    @JavascriptInterface public String keepAwakeMode() { return prefs.getString("keepAwake", "play"); }
    @JavascriptInterface public void playing(boolean on) { ui.post(() -> awake("play", on)); }
    @JavascriptInterface public void nap(boolean on) { ui.post(() -> MainActivity.this.nap(on)); }
    /** {"can": this build has the home screen, "muse": R1-Muse installed, "current": package that is home now ("ask" = Android asks)} */
    @JavascriptInterface public String homeInfo() {
      try {
        String cur = HomeActivity.currentHome(getPackageManager());
        return new JSONObject().put("can", canBeHome()).put("muse", HomeActivity.museIntent(getPackageManager()) != null).put("mine", getPackageName().equals(cur)).put("current", "android".equals(cur) ? "ask" : cur).toString();
      } catch (Exception e) { return "{}"; }
    }
    /** "burrow": ask Android to make Eepy OS the home screen. "peek": just open it. Anything else: Android's home app list. */
    @JavascriptInterface public void homeSet(String which) {
      ui.post(() -> {
        if ("peek".equals(which)) { try { startActivity(new Intent(MainActivity.this, HomeActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) { } }
        else if ("burrow".equals(which)) { homeAsked = System.currentTimeMillis(); HomeActivity.askHome(MainActivity.this, REQ_HOME); }
        else HomeActivity.homeList(MainActivity.this);
      });
    }

    /* chunked file save into Downloads/Eepy Pal */
    @JavascriptInterface public String saveBegin(String name, String type) {
      try {
        OutputStream os = downloads(name, type);
        String tok = Long.toString(System.nanoTime(), 36);
        synchronized (saves) { saves.put(tok, os); }
        return tok;
      } catch (Exception e) { return ""; }
    }
    @JavascriptInterface public boolean saveChunk(String tok, String b64) {
      OutputStream os;
      synchronized (saves) { os = saves.get(tok); }
      if (os == null) return false;
      try { os.write(Base64.decode(b64, Base64.DEFAULT)); return true; } catch (Exception e) {
        File to; synchronized (saves) { saves.remove(tok); to = parts.remove(tok); }      // out of space: don't leave half a file behind
        try { os.close(); } catch (IOException ignored) { }
        if (to != null) new File(to.getPath() + ".part").delete();
        return false;
      }
    }
    @JavascriptInterface public boolean saveEnd(String tok) {
      OutputStream os;
      File to;
      synchronized (saves) { os = saves.remove(tok); to = parts.remove(tok); }
      if (os == null) return false;
      try {
        if (to != null) { ((FileOutputStream) os).getFD().sync(); }
        os.close();
        if (to == null) return true;
        File part = new File(to.getPath() + ".part");                 // vault files only get their real name once they're whole
        if (to.exists() && !to.delete()) { part.delete(); return false; }
        return part.renameTo(to);
      } catch (IOException e) { if (to != null) new File(to.getPath() + ".part").delete(); return false; }
    }

    /* clips */
    @JavascriptInterface public void clipArm(boolean on) { ui.post(() -> setArm(on)); }
    @JavascriptInterface public void clipToggle() { ui.post(MainActivity.this::toggleRec); }
    @JavascriptInterface public String clipState() { return rec != null ? "rec" : armed ? "armed" : ClipService.projection != null ? "ready" : "off"; }
    @JavascriptInterface public String clipList() { return clips.list(); }
    @JavascriptInterface public boolean clipDelete(String n) { return clips.delete(n); }
    @JavascriptInterface public String clipRename(String a, String b) { String r = clips.rename(a, b); return r == null ? "" : r; }
    @JavascriptInterface public String clipTrim(String n, double a, double b, String to) { String r = clips.trim(n, (long) a, (long) b, to); return r == null ? "" : r; }
    @JavascriptInterface public String clipBegin(String name) {
      try { File f = clips.unique(name); new FileOutputStream(f).close(); String tok = "c" + Long.toString(System.nanoTime(), 36);
        synchronized (saves) { saves.put(tok, new FileOutputStream(f)); } synchronized (clipWrites) { clipWrites.put(tok, f); } return tok; }
      catch (Exception e) { return ""; }
    }
    @JavascriptInterface public String clipEnd(String tok) {
      File f; synchronized (clipWrites) { f = clipWrites.remove(tok); }
      return saveEnd(tok) && f != null ? f.getName() : "";
    }
    @JavascriptInterface public String clipExport(String n) {
      try (InputStream in = clips.open(n); OutputStream out = downloads(n, "audio/wav")) {
        byte[] b = new byte[65536]; int k; while ((k = in.read(b)) > 0) out.write(b, 0, k);
        return "Downloads/" + FOLDER + "/" + n;
      } catch (Exception e) { return ""; }
    }
    @JavascriptInterface public void importDone(String url) {
      String tok = url.substring(url.lastIndexOf('/') + 1); File f; synchronized (imports) { f = imports.remove(tok); } if (f != null) f.delete();
    }
    /* stem splitting */
    @JavascriptInterface public String stemState() { return stems.state(); }
    @JavascriptInterface public boolean stemDownload() { return stems.download(); }
    @JavascriptInterface public void stemCancel() { stems.cancel(); }
    @JavascriptInterface public boolean stemDeleteModel() { return stems.deleteModel(); }
    @JavascriptInterface public String stemSplit(String clip, int threads) {
      File in = clips.file(clip);
      if (in == null || !in.exists()) return "That clip is gone";
      if (!Stems.AVAILABLE) return "This build has no stem splitter";
      if (!stems.haveModel()) return "Download the stem model first";
      long[] wi = Clips.info(in);
      if (wi != null && wi[0] > 0 && wi[3] / (2.0 * wi[1] * wi[0]) > 240) return "Clips over 4 minutes are too big for the R1's memory. Trim it first.";
      String base = clip.replaceAll("(?i)\\.wav$", "");
      File out = new File(clips.dir, base);
      for (int i = 2; new File(clips.dir, out.getName() + "-drums.wav").exists(); i++) out = new File(clips.dir, base + "-" + i);
      int t = Math.max(1, Math.min(threads, Runtime.getRuntime().availableProcessors()));
      boolean ok = stems.split(in, out, t, () -> ui.post(() -> {
        awake("stems", true);
        try { if (wake == null) wake = getSystemService(android.os.PowerManager.class).newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "eppocket:stems"); wake.acquire(60 * 60 * 1000L); } catch (Exception ignored) {}
      }), () -> ui.post(() -> {
        awake("stems", false);
        try { if (wake != null && wake.isHeld()) wake.release(); } catch (Exception ignored) {}
      }));
      return ok ? "" : "The splitter is busy";
    }

    /* monitor mode */
    @JavascriptInterface public boolean monAvailable() { return Monitor.AVAILABLE; }
    @JavascriptInterface public String monDevices() { return Monitor.devices(MainActivity.this); }
    @JavascriptInterface public String monStart(int in, int out) {
      if (!Monitor.AVAILABLE) return "This build has no monitor mode";
      if (!has(Manifest.permission.RECORD_AUDIO)) { ui.post(() -> requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, REQ_MIC)); return "Allow audio recording, then tap Monitor again"; }
      return Monitor.nStart(in, out);
    }
    @JavascriptInterface public void monStop() { if (Monitor.AVAILABLE) { monRecFile = null; Monitor.nStop(); } }
    @JavascriptInterface public void monMute(boolean m) { if (Monitor.AVAILABLE) Monitor.nMute(m); }
    @JavascriptInterface public String monState() { return Monitor.AVAILABLE ? Monitor.nState() : "{}"; }
    @JavascriptInterface public boolean monRecStart() {
      if (!Monitor.AVAILABLE) return false;
      File f = clips.unique("ko-" + Clips.stamp());
      if (!Monitor.nRecStart(f.getPath())) return false;
      monRecFile = f; return true;
    }
    @JavascriptInterface public String monRecStop() {
      File f = monRecFile; monRecFile = null;
      if (f == null) return "";
      long frames = Monitor.nRecStop();
      if (frames <= 0) { f.delete(); return ""; }
      return f.getName();
    }

    /* vault: EP backups kept in the app's own storage */
    @JavascriptInterface public String vaultBegin(String path) {
      File f = vaultFile(path); if (f == null) return "";
      try { f.getParentFile().mkdirs(); String tok = "v" + Long.toString(System.nanoTime(), 36); File part = new File(f.getPath() + ".part"); synchronized (saves) { saves.put(tok, new FileOutputStream(part)); parts.put(tok, f); } return tok; }
      catch (Exception e) { return ""; }
    }
    @JavascriptInterface public boolean vaultExists(String path) { File f = vaultFile(path); return f != null && f.exists(); }
    @JavascriptInterface public int vaultSize(String path) { File f = vaultFile(path); return f != null && f.isFile() ? (int) f.length() : -1; }
    @JavascriptInterface public String vaultText(String path) {
      File f = vaultFile(path); if (f == null || !f.isFile()) return "";
      try (InputStream in = new FileInputStream(f)) { byte[] b = new byte[(int) Math.min(f.length(), 4 << 20)]; int n = 0, k; while (n < b.length && (k = in.read(b, n, b.length - n)) > 0) n += k; return new String(b, 0, n, "UTF-8"); }
      catch (Exception e) { return ""; }
    }
    @JavascriptInterface public String vaultList(String dir) {
      File d = vaultFile(dir); JSONArray a = new JSONArray();
      File[] fs = d == null ? null : d.listFiles();
      if (fs != null) for (File f : fs) a.put(f.getName() + (f.isDirectory() ? "/" : ""));
      return a.toString();
    }
    @JavascriptInterface public boolean vaultDelete(String path) { File f = vaultFile(path); return f != null && f.exists() && rmrf(f); }
    @JavascriptInterface public String vaultUsage() {
      File d = vaultFile(""); long[] t = {0}; if (d != null) du(d, t);
      return "{\"bytes\":" + t[0] + ",\"free\":" + getFilesDir().getUsableSpace() + "}";
    }

    /* key logger + record key */
    @JavascriptInterface public void keyLog(boolean on) { keyLog = on; }
    @JavascriptInterface public void wheelVolume(boolean on) { wheelVolume = on; }
    /** JSON: which engines exist. builtin = Eepy Pal's own offline engine; android = the phone's speech service. */
    @JavascriptInterface public String voiceEngine() {
      try { return new JSONObject().put("builtin", VoiceWhisper.libOk).put("model", whisper.haveModel()).put("android", Voice.engine(MainActivity.this)).toString(); }
      catch (JSONException e) { return "{}"; }
    }
    @JavascriptInterface public void voiceDownload() {
      whisper.download((st, f, d) -> js("window.__voice&&__voice('dl'," + JSONObject.quote(st) + "," + f + "," + JSONObject.quote(d) + ")"));
    }
    @JavascriptInterface public String voiceStart(String engine) {
      voiceAndroid = "android".equals(engine);
      if (!has(Manifest.permission.RECORD_AUDIO)) { wantVoice = true; ui.post(() -> requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, REQ_MIC)); return "asking"; }
      return startVoiceNow();
    }
    @JavascriptInterface public void voiceStop() { wantVoice = false; ui.post(() -> voice.stop()); new Thread(() -> whisper.stop()).start(); }
    @JavascriptInterface public void learnRecKey() { learnKey = true; }
    @JavascriptInterface public void clearRecKey() { recKey = 0; prefs.edit().remove("recKey").apply(); }
    @JavascriptInterface public String recKey() { return recKey == 0 ? "" : KeyEvent.keyCodeToString(recKey); }

    /* Ableton Link Audio */
    @JavascriptInterface public boolean linkAvailable() { return LinkAudioBridge.AVAILABLE; }
    @JavascriptInterface public boolean linkStart() {
      if (!LinkAudioBridge.AVAILABLE) return false;
      try { if (mlock == null) { mlock = ((WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE)).createMulticastLock("eppocket-link"); mlock.setReferenceCounted(false); } mlock.acquire(); } catch (Exception ignored) {}
      linkGain();
      return link.start("Eepy Pal");
    }
    @JavascriptInterface public void linkStop() { link.stop(); try { if (mlock != null) mlock.release(); } catch (Exception ignored) {} }
    @JavascriptInterface public String linkChannels() { return LinkAudioBridge.AVAILABLE ? LinkAudioBridge.nChannels() : "[]"; }
    @JavascriptInterface public int linkPeers() { return LinkAudioBridge.AVAILABLE ? LinkAudioBridge.nPeers() : -1; }
    @JavascriptInterface public boolean linkListen(String id) { return LinkAudioBridge.AVAILABLE && link.listen(0, id); }
    @JavascriptInterface public boolean linkListenSlot(int slot, String id) { return LinkAudioBridge.AVAILABLE && link.listen(slot, id); }
    @JavascriptInterface public void linkFx(int slot, String json) { link.setFx(slot, json); }
    @JavascriptInterface public boolean linkRecSlot(int slot) { return LinkAudioBridge.AVAILABLE && link.startRec(slot, clips.unique("link" + (slot + 1) + "-" + Clips.stamp())); }
    @JavascriptInterface public String linkRecSlotStop(int slot) { String n = link.stopRec(slot); return n == null ? "" : n; }
    @JavascriptInterface public void linkMonitor(boolean on) { link.setMonitor(on); }
    @JavascriptInterface public void epToBt(boolean on) { epToBt = on; }
    /* ---- PO-32 Tonic ---- */
    @JavascriptInterface public boolean po32Available() { return Po32.AVAILABLE; }
    /** where: "ep" (K.O. II over USB → its output → the Tonic's line in) or "speaker" (Tonic mic). Returns "ok" or why not. */
    @JavascriptInterface public String po32Send(String json, String where, double level) {
      if (!Po32.AVAILABLE) return "This build doesn't include the PO-32 engine";
      android.media.AudioDeviceInfo d = "ep".equals(where) ? SpeakerCopy.usbOut(MainActivity.this) : SpeakerCopy.speaker(MainActivity.this);
      if ("ep".equals(where) && d == null) return "The K.O. II isn't plugged in over USB";
      po32.send(json, d, level, new Po32.Listener() {
        @Override public void progress(double sec, double total) { js("window.__po32&&__po32('progress'," + sec + "," + total + ")"); }
        @Override public void done(String err) { js("window.__po32&&__po32('done'," + JSONObject.quote(err == null ? "" : err) + ")"); }
        @Override public void route(String where) { js("window.__po32&&__po32('route'," + JSONObject.quote(where) + ")"); }
      });
      return "ok";
    }
    @JavascriptInterface public void po32Stop() { po32.stop(); }
    @JavascriptInterface public void po32Preview(String params, int vel) { if (Po32.AVAILABLE) Po32.preview(params, vel); }
    @JavascriptInterface public String po32Mtdrum(String text) { return Po32.AVAILABLE ? Po32.mtdrum(text) : ""; }
    @JavascriptInterface public void linkMonitorOut(String where) {
      lastLinkOut = where;
      android.media.AudioDeviceInfo d = null, d2 = null, usb = SpeakerCopy.usbOut(MainActivity.this), spk = SpeakerCopy.speaker(MainActivity.this);
      if ("speaker".equals(where)) d = spk;
      else if ("usb".equals(where)) d = usb;
      else if ("both".equals(where)) { d = usb != null ? usb : spk; d2 = usb != null ? spk : null; }
      else d = usb;                      // auto: straight to the K.O. II when it's plugged in, whatever Android's routing says
      link.setOut(d, d2);
    }
    @JavascriptInterface public boolean linkRecStart() { return link.startRec(clips.unique("link-" + Clips.stamp())); }
    @JavascriptInterface public String linkClock(double q) {
      if (!LinkAudioBridge.AVAILABLE) return "[]";
      double[] v = LinkAudioBridge.nClock(q);
      return "[" + v[0] + "," + v[1] + "," + v[2] + "," + v[3] + "," + v[4] + "," + v[5] + "]";
    }
    @JavascriptInterface public void linkTempo(double bpm) { if (LinkAudioBridge.AVAILABLE) LinkAudioBridge.nSetTempo(bpm); }
    @JavascriptInterface public void linkPlay(boolean on) { if (LinkAudioBridge.AVAILABLE) LinkAudioBridge.nPlay(on, 4); }
    @JavascriptInterface public String linkRecStop() { String n = link.stopRec(); return n == null ? "" : n; }

    /* Bluetooth MIDI */
    @JavascriptInterface public String bleStart() {
      if (Build.VERSION.SDK_INT >= 31
          && (!has(Manifest.permission.BLUETOOTH_ADVERTISE) || !has(Manifest.permission.BLUETOOTH_CONNECT))) {
        ui.post(() -> requestPermissions(new String[] {
            Manifest.permission.BLUETOOTH_ADVERTISE, Manifest.permission.BLUETOOTH_CONNECT}, REQ_BT));
        return "asking";
      }
      final String[] r = new String[1];
      Runnable go = () -> r[0] = ble.start();
      if (Looper.myLooper() == Looper.getMainLooper()) go.run();
      else {
        java.util.concurrent.CountDownLatch l = new java.util.concurrent.CountDownLatch(1);
        ui.post(() -> { go.run(); l.countDown(); });
        try { l.await(); } catch (InterruptedException e) { return "interrupted"; }
      }
      return r[0];
    }
    @JavascriptInterface public String btScan(boolean on) {
      if (Build.VERSION.SDK_INT >= 31 && (!has(Manifest.permission.BLUETOOTH_SCAN) || !has(Manifest.permission.BLUETOOTH_CONNECT))) {
        ui.post(() -> requestPermissions(new String[] {Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT}, REQ_SCAN)); return "asking";
      }
      if (Build.VERSION.SDK_INT < 31 && !has(Manifest.permission.ACCESS_FINE_LOCATION)) {
        ui.post(() -> requestPermissions(new String[] {Manifest.permission.ACCESS_FINE_LOCATION}, REQ_SCAN)); return "asking";
      }
      final String[] r = {"?"};
      java.util.concurrent.CountDownLatch l = new java.util.concurrent.CountDownLatch(1);
      ui.post(() -> { try { r[0] = MainActivity.this.btScan(on); } catch (Exception e) { r[0] = "Scan failed: " + e.getMessage(); } l.countDown(); });
      try { l.await(); } catch (InterruptedException e) { }
      return r[0];
    }
    @JavascriptInterface public String btConnect(String addr) {
      final String[] r = {"?"};
      java.util.concurrent.CountDownLatch l = new java.util.concurrent.CountDownLatch(1);
      ui.post(() -> { try { r[0] = MainActivity.this.btConnect(addr); } catch (Exception e) { r[0] = "Couldn't connect: " + e.getMessage(); } l.countDown(); });
      try { l.await(); } catch (InterruptedException e) { }
      return r[0];
    }
    @JavascriptInterface public void btDisconnect(String id) { if (id != null && id.startsWith("bt:")) ui.post(() -> detach(id)); }
    @JavascriptInterface public void bridge(boolean on, String text) {
      ui.post(() -> {
        Intent i = new Intent(MainActivity.this, BridgeService.class);
        if (on) {
          if (Build.VERSION.SDK_INT >= 33 && !has("android.permission.POST_NOTIFICATIONS")) requestPermissions(new String[] {"android.permission.POST_NOTIFICATIONS"}, REQ_NOTE);
          i.putExtra("text", text); startForegroundService(i);
        } else stopService(i);
      });
    }
    @JavascriptInterface public boolean bridgeOn() { return BridgeService.running; }
    @JavascriptInterface public void bleStop() { ui.post(() -> { ble.stop(); js("window.__ble&&__ble('off','')"); }); }
    @JavascriptInterface public void bleRoute(String target, boolean toPage) { bleTarget = target == null ? "" : target; bleToPage = toPage; }
    @JavascriptInterface public void bleSend(String hexMsg) {
      try { byte[] m = hex(hexMsg); ble.send(m, 0, m.length); } catch (Exception e) { }
    }
  }

  @Override public void onRequestPermissionsResult(int req, String[] perms, int[] res) {
    boolean ok = res.length > 0;
    for (int r : res) if (r != PackageManager.PERMISSION_GRANTED) ok = false;
    if (req == REQ_MIC && pendingMic != null) {
      if (ok) pendingMic.grant(new String[] {PermissionRequest.RESOURCE_AUDIO_CAPTURE});
      else pendingMic.deny();
      pendingMic = null;
    } else if (req == REQ_MIC && wantVoice) {
      wantVoice = false;
      if (ok) { String r = startVoiceNow(); js("window.__voice&&__voice('started'," + JSONObject.quote(r) + ")"); }
      else js("window.__voice&&__voice('state','error','mic')");
    } else if (req == REQ_SCAN) {
      js("window.__bt&&__bt('perm'," + ok + ")");
    } else if (req == REQ_MIC && castWant) {
      if (ok) askCapture(); else { castWant = false; js("window.__linkCast&&__linkCast('denied',0)"); }
    } else if (req == REQ_MIC && wantArm) {
      if (ok) { wantArm = false; setArm(true); } else { wantArm = false; js("window.__clip&&__clip('error','Eepy Pal needs the audio permission to grab clips')"); }
    } else if (req == REQ_BT) {
      if (ok) { String s = ble.start(); if (!"starting".equals(s) && !"on".equals(s)) js("window.__ble&&__ble('error'," + JSONObject.quote(s) + ")"); }
      else js("window.__ble&&__ble('error','Bluetooth permission was not allowed.')");
    }
  }

  /* ---- Android plumbing ---- */
  /** Several sounds at once (a chopped kit from Eepy Ears): one folder in Saved, in order. */
  private void kit(Intent i) {
    java.util.ArrayList<Uri> l = i.getParcelableArrayListExtra(Intent.EXTRA_STREAM); if (l == null || l.isEmpty()) return; String fo = i.getStringExtra("folder"); final String folder = fo == null || fo.isEmpty() ? "Shared" : fo;
    new Thread(() -> {
      org.json.JSONArray a = new org.json.JSONArray(); int n = 0;
      for (Uri u : l) { if (++n > 64 || u == null || !"content".equals(u.getScheme())) continue; try {
        File f = File.createTempFile("imp", ".bin", getCacheDir());
        try (InputStream in = getContentResolver().openInputStream(u); OutputStream out = new FileOutputStream(f)) { byte[] b = new byte[65536]; int k; while ((k = in.read(b)) > 0) out.write(b, 0, k); }
        String tok = Long.toString(System.nanoTime(), 36); synchronized (imports) { imports.put(tok, f); }
        a.put(new JSONObject().put("u", HOME + "import/" + tok).put("n", String.valueOf(u.getLastPathSegment())));
      } catch (Exception ignored) { } }
      String js = "window.__kit&&__kit(" + a + "," + JSONObject.quote(folder) + ")"; if (loaded) js(js); else ui.postDelayed(() -> js(js), 2500);
    }).start();
  }
  private void share(Intent i) {
    if (i != null && Intent.ACTION_SEND_MULTIPLE.equals(i.getAction())) { kit(i); return; }
    if (i == null || !Intent.ACTION_SEND.equals(i.getAction())) return;
    Uri st = i.getParcelableExtra(Intent.EXTRA_STREAM);
    if (st != null) { importUri(st, st.getLastPathSegment()); return; }
    String t = i.getStringExtra(Intent.EXTRA_TEXT);
    if (t == null) return;
    if (loaded) open(t); else pending = t;
  }
  @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); share(i); }

  @Override protected void onActivityResult(int req, int res, Intent d) {
    super.onActivityResult(req, res, d);
    if (req == REQ_HOME) {      // an instant "no" is Android skipping the box after "don't ask again": open the list instead
      if (res != RESULT_OK && System.currentTimeMillis() - homeAsked < 700) HomeActivity.homeList(this);
      js("window.__homeSet&&__homeSet()"); return;
    }
    if (req == REQ_PROJ) {
      if (res == RESULT_OK && d != null) startForegroundService(new Intent(this, ClipService.class).putExtra("code", res).putExtra("data", d));
      else { wantArm = false; drawRec(0, 0); js("window.__clip&&__clip('error','Capture was not allowed')"); if (castWant) { castWant = false; js("window.__linkCast&&__linkCast('denied',0)"); } }
      return;
    }
    if (req != REQ_FILE || picker == null) return;
    picker.onReceiveValue(res == RESULT_OK && d != null && d.getData() != null ? new Uri[] {d.getData()} : null);
    picker = null;
  }

  @Override public boolean dispatchGenericMotionEvent(MotionEvent e) {
    if (e.getAction() == MotionEvent.ACTION_SCROLL) {
      float v = e.getAxisValue(MotionEvent.AXIS_VSCROLL), h = e.getAxisValue(MotionEvent.AXIS_HSCROLL), r = e.getAxisValue(MotionEvent.AXIS_SCROLL);
      if (keyLog) js("window.__key&&__key(" + JSONObject.quote(String.format(java.util.Locale.US, "SCROLL v=%.2f h=%.2f r=%.2f", v, h, r)) + ",'motion'," + JSONObject.quote(sourceName(e.getSource())) + ")");
      float d = r != 0 ? -r : v != 0 ? v : -h;
      if (d != 0) diag("SCROLL " + e.getSource() + (r != 0 ? "r" : v != 0 ? "v" : "h"), String.format(java.util.Locale.US, "SCROLL v=%.2f h=%.2f r=%.2f", v, h, r) + "\nsrc " + sourceName(e.getSource()) + " dev " + (e.getDevice() != null ? e.getDevice().getName() : "?"),
          ytBox.getVisibility() == View.VISIBLE ? "YouTube view" : (held() || !wheelVolume) ? "app wheel (" + (d > 0 ? "+1" : "-1") + ")" : "left to Android");
      if (d != 0) seen("SCROLL " + (r != 0 ? "rotary" : v != 0 ? "vertical" : "horizontal") + " " + (d > 0 ? "+" : "-"), sourceName(e.getSource()));
      if (d != 0 && (held() || !wheelVolume) && ytBox.getVisibility() != View.VISIBLE) { if (held()) wheelUsed = true; js("window.__wheel&&__wheel(" + (d > 0 ? 1 : -1) + ")"); return true; }
    } else if ((e.getSource() & InputDevice.SOURCE_CLASS_POINTER) == 0) {
      diag("MOTION " + e.getSource(), "MOTION action " + e.getActionMasked() + "\nsrc " + sourceName(e.getSource()) + " dev " + (e.getDevice() != null ? e.getDevice().getName() : "?"), "not used by the app");
    }
    return super.dispatchGenericMotionEvent(e);
  }
  private static String sourceName(int s) {
    if ((s & InputDevice.SOURCE_ROTARY_ENCODER) == InputDevice.SOURCE_ROTARY_ENCODER) return "rotary";
    if ((s & InputDevice.SOURCE_MOUSE) == InputDevice.SOURCE_MOUSE) return "mouse";
    if ((s & InputDevice.SOURCE_DPAD) == InputDevice.SOURCE_DPAD) return "dpad";
    if ((s & InputDevice.SOURCE_KEYBOARD) == InputDevice.SOURCE_KEYBOARD) return "keys";
    return "0x" + Integer.toHexString(s);
  }

  @Override public boolean dispatchKeyEvent(KeyEvent e) {
    int k = e.getKeyCode();
    boolean inYt = ytBox.getVisibility() == View.VISIBLE;
    if (keyLog) js("window.__key&&__key(" + JSONObject.quote(KeyEvent.keyCodeToString(k) + " (" + k + ") " + (e.getAction() == KeyEvent.ACTION_DOWN ? "down" : "up") + (e.getRepeatCount() > 0 ? " x" + e.getRepeatCount() : "")) + ",'key'," + JSONObject.quote(sourceName(e.getSource())) + ")");
    if (learnKey && e.getAction() == KeyEvent.ACTION_UP && k != KeyEvent.KEYCODE_BACK) {
      learnKey = false; recKey = k; prefs.edit().putInt("recKey", k).apply();
      js("window.__recKey&&__recKey(" + JSONObject.quote(KeyEvent.keyCodeToString(k)) + ")");
      return true;
    }
    // The R1's side button arrives as PAIRING (Muse's key map) when Muse's "Side button controls" service is off,
    // or as F1/F12/BUTTON_1 with other remaps. With Muse's service on, Muse keeps it and only sends BACK on a tap.
    boolean sideKey = k == KeyEvent.KEYCODE_PAIRING || k == KeyEvent.KEYCODE_F1 || k == KeyEvent.KEYCODE_F12 || k == KeyEvent.KEYCODE_BUTTON_1;
    if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) {
      int wdd = wheelDir(k);
      diag("KEY " + k, keyRaw(e), sideKey || k == KeyEvent.KEYCODE_BACK ? "side button" : wdd == 0 ? "not the wheel: left to Android"
          : inYt ? "YouTube view" : ((k == KeyEvent.KEYCODE_VOLUME_UP || k == KeyEvent.KEYCODE_VOLUME_DOWN) && wheelVolume && !held()) ? "R1 volume (wheel mode = volume)" : "app wheel (" + (wdd > 0 ? "+1" : "-1") + ")");
    }
    if (dialogOut != null && (sideKey || k == KeyEvent.KEYCODE_BACK)) {      // the page is waiting for an answer: the side button means Cancel
      if (e.getAction() == KeyEvent.ACTION_UP) { sideHeld = wheelUsed = false; dialogOut.run(); js("window.__side&&__side('up')"); }
      return true;
    }
    if (sideKey) {   // the side button (remapped from POWER, see the README): JS decides what it does
      if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) { sideHeld = true; sideDown = sideAt = SystemClock.uptimeMillis(); js("window.__side&&__side('down')"); }
      else if (e.getAction() == KeyEvent.ACTION_UP) {
        sideHeld = false; js("window.__side&&__side('up'," + (SystemClock.uptimeMillis() - sideDown) + ")");
        if (!wheelUsed && SystemClock.uptimeMillis() - sideDown < 400) { if (!inYt) js("window.__back?__back():0"); else if (yt.canGoBack()) yt.goBack(); else closeYt(); }   // a plain tap still goes back
        else if (!wheelUsed && !inYt) js("window.__popOut&&__popOut()");                 // a slow press still closes whatever menu is open
        wheelUsed = false;
      }
      return true;
    }
    int wd = wheelDir(k);
    if (wd != 0 && dialogOut != null) return true;
    if (wd != 0) {
      boolean vol = k == KeyEvent.KEYCODE_VOLUME_UP || k == KeyEvent.KEYCODE_VOLUME_DOWN;
      boolean down = e.getAction() == KeyEvent.ACTION_DOWN || e.getAction() == KeyEvent.ACTION_MULTIPLE;
      if (down) seen(KeyEvent.keyCodeToString(k).replace("KEYCODE_", ""), sourceName(e.getSource()));
      if (vol && wheelVolume && !held()) {                                   // wheel = R1 volume, done here so CipherOS's volume panel never pops over the app
        if (down) js("window.__volKey&&__volKey(" + wd + ")");
        return true;
      }
      if (held()) wheelUsed = true;
      if (down) {
        if (inYt && !vol) yt.scrollBy(0, -wd * 160);
        else if (inYt && vol) js("window.__volKey&&__volKey(" + wd + ")");
        else if (!inYt) js("window.__wheel&&__wheel(" + wd + ")");
        else return super.dispatchKeyEvent(e);
      }
      return true;
    }
    if (k == KeyEvent.KEYCODE_BACK) {
      // On the R1 the side button is BACK. Holding it while turning the wheel changes scenes; a plain press still goes back.
      if (e.getAction() == KeyEvent.ACTION_DOWN) {
        if (e.getRepeatCount() == 0) { sideHeld = true; sideAt = SystemClock.uptimeMillis(); wheelUsed = false; js("window.__side&&__side('down')"); }
        return true;
      }
      if (e.getAction() == KeyEvent.ACTION_UP) {
        sideHeld = false; js("window.__side&&__side('up')");
        if (wheelUsed) { wheelUsed = false; return true; }
        if (!inYt) js("window.__back?__back():0");
        else if (yt.canGoBack()) yt.goBack();
        else closeYt();
      }
      return true;
    }
    if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0 && k != KeyEvent.KEYCODE_BACK) seen(KeyEvent.keyCodeToString(k).replace("KEYCODE_", "") + " (not the wheel)", sourceName(e.getSource()));
    return super.dispatchKeyEvent(e);
  }

  private String startVoiceNow() {
    if (!voiceAndroid) return whisper.start();
    final String[] r = {"none"};
    if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) return voice.start();
    java.util.concurrent.CountDownLatch l = new java.util.concurrent.CountDownLatch(1);
    ui.post(() -> { try { r[0] = voice.start(); } catch (Exception e) { r[0] = "none"; } l.countDown(); });
    try { l.await(); } catch (InterruptedException e) { }
    return r[0];
  }

  /** Every key the R1's wheel might send, on any OS build: +1 = up/forward, -1 = down/back. */
  static int wheelDir(int k) {
    switch (k) {
      case KeyEvent.KEYCODE_DPAD_UP: case KeyEvent.KEYCODE_DPAD_RIGHT: case KeyEvent.KEYCODE_VOLUME_UP: case KeyEvent.KEYCODE_PAGE_UP:
      case KeyEvent.KEYCODE_NAVIGATE_PREVIOUS: case KeyEvent.KEYCODE_SYSTEM_NAVIGATION_UP: case KeyEvent.KEYCODE_CHANNEL_UP: case KeyEvent.KEYCODE_ZOOM_IN:
        return 1;
      case KeyEvent.KEYCODE_DPAD_DOWN: case KeyEvent.KEYCODE_DPAD_LEFT: case KeyEvent.KEYCODE_VOLUME_DOWN: case KeyEvent.KEYCODE_PAGE_DOWN:
      case KeyEvent.KEYCODE_NAVIGATE_NEXT: case KeyEvent.KEYCODE_SYSTEM_NAVIGATION_DOWN: case KeyEvent.KEYCODE_CHANNEL_DOWN: case KeyEvent.KEYCODE_ZOOM_OUT:
        return -1;
      default: return 0;
    }
  }
  private long sideAt;
  /** Side button held (stale holds expire, in case Android never sent the release). */
  private boolean held() { if (sideHeld && SystemClock.uptimeMillis() - sideAt > 8000) sideHeld = false; return sideHeld; }
  /** On-screen readout of a raw input, once per distinct input and at most 6 per launch, so it can be screenshotted. */
  private void diag(String id, String raw, String did) {
    if (!diagSeen.add(id)) return;                              // quiet check: logged only, never shown
    android.util.Log.d("EPPocket", "wheel check: " + raw.replace('\n', ' ') + " -> " + did);
  }
  private static String keyRaw(KeyEvent e) {
    InputDevice dv = e.getDevice();
    return KeyEvent.keyCodeToString(e.getKeyCode()).replace("KEYCODE_", "") + " code " + e.getKeyCode() + " scan " + e.getScanCode()
        + "\nsrc " + sourceName(e.getSource()) + " dev " + (dv != null ? dv.getName() : "?") + (e.getFlags() != 0 ? " flags 0x" + Integer.toHexString(e.getFlags()) : "");
  }
  private long lastSeen;
  private void seen(String what, String src) {
    long t = SystemClock.uptimeMillis(); if (t - lastSeen < 60) return; lastSeen = t;
    js("window.__wheelSeen&&__wheelSeen(" + JSONObject.quote(what) + "," + JSONObject.quote(src) + ")");
  }

  @Override protected void onDestroy() {
    String[] ids;
    synchronized (devs) { ids = devs.keySet().toArray(new String[0]); }
    for (String id : ids) detach(id);
    ble.stop();
    voice.stop();
    whisper.stop();
    share.stop();
    linkServer.stop();
    linkClient.close();
    screen.stop();
    cast.stop();
    r1Tx.shutdownNow();
    try { if (audCb != null) getSystemService(android.media.AudioManager.class).unregisterAudioDeviceCallback(audCb); } catch (Exception ignored) { }
    try { if (midi != null && midiCb != null) midi.unregisterDeviceCallback(midiCb); } catch (Exception ignored) { }
    speakerCopy.stop();
    usbCopy.stop();
    epIn.stop();
    try { btScan(false); } catch (Exception e) { }
    stopService(new Intent(this, BridgeService.class));
    stopRec();
    link.stop();
    if (Monitor.AVAILABLE) Monitor.nStop();
    if (stems.busy()) stems.cancel();
    ClipService.release();
    stopService(new Intent(this, ClipService.class));
    ClipService.listener = null;
    sched.quit();
    web.destroy();
    yt.destroy();
    super.onDestroy();
  }
}

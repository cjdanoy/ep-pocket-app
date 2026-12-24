package com.danoy.eppocket;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** "Dream Deck": the phone's window into Eepy Pal on the R1. Same app, its own icon. */
public class ScreenActivity extends Activity {
  static final int BG = 0xFF141414, FG = 0xFFE8E4D8, DIM = 0xFF8A8678, ACC = 0xFFFF6A1F;
  private SharedPreferences prefs;
  private final Handler ui = new Handler(Looper.getMainLooper());
  private final ExecutorService net = Executors.newSingleThreadExecutor();
  private ScreenLink.Client client;
  private Mirror mirror;
  private View play, setup;
  private TextView status, found, msg;
  private EditText addr, code;
  private volatile boolean resumed, wantLink;
  private NsdManager nsd; private NsdManager.DiscoveryListener disc;
  private final List<String[]> seen = new ArrayList<>();      // [name, host]
  private float dp;
  private volatile String remoteState = "{}";
  private WebView macros; private View bar; private Button tScreen, tMacros;

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    prefs = getSharedPreferences("screenClient", MODE_PRIVATE);
    dp = getResources().getDisplayMetrics().density;
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    getWindow().setStatusBarColor(BG); getWindow().setNavigationBarColor(BG);
    client = new ScreenLink.Client(new ScreenLink.Client.View2() {
      public void frame(byte[] jpg, int len) {
        Bitmap bm = BitmapFactory.decodeByteArray(jpg, 0, len);
        if (bm != null) ui.post(() -> mirror.show(bm));
      }
      public void note(String s) { ui.post(() -> mirror.note(s)); }
      public void remote(String json) { remoteState = json; }
      public void state(String s, String why) { ui.post(() -> { if ("lost".equals(s)) { mirror.note("lost"); retry(1500); } }); }
    });
    FrameLayout root = new FrameLayout(this); root.setBackgroundColor(BG);
    root.addView(play = buildPlay()); root.addView(setup = buildSetup());
    setContentView(root);
    nsd = (NsdManager) getSystemService(Context.NSD_SERVICE);
  }

  /* ---------- the mirror + wheel + side button ---------- */
  private View buildPlay() {
    LinearLayout col = new LinearLayout(this); col.setOrientation(LinearLayout.VERTICAL);
    LinearLayout top = new LinearLayout(this); top.setGravity(Gravity.CENTER_VERTICAL); top.setPadding(px(12), px(6), px(6), px(2));
    status = text("", 13, DIM); top.addView(status, new LinearLayout.LayoutParams(0, -2, 1));
    Button fs = button("⤢", v -> full(true)); top.addView(fs, new LinearLayout.LayoutParams(px(44), px(40)));
    tScreen = button("SCREEN", v -> mode(false)); tMacros = button("MACROS", v -> mode(true));
    top.addView(tScreen, new LinearLayout.LayoutParams(px(86), px(40))); top.addView(tMacros, new LinearLayout.LayoutParams(px(86), px(40)));
    Button x = button("✕", v -> { wantLink = false; client.close(); showSetup("Disconnected."); }); top.addView(x, new LinearLayout.LayoutParams(px(48), px(40)));
    col.addView(top);
    mirror = new Mirror(this); col.addView(mirror, new LinearLayout.LayoutParams(-1, 0, 1));
    FrameLayout mBox = new FrameLayout(this); mBox.setId(View.generateViewId()); macrosBox = mBox; mBox.setVisibility(View.GONE);
    col.addView(mBox, new LinearLayout.LayoutParams(-1, 0, 1));
    LinearLayout bar = new LinearLayout(this); this.bar = bar; bar.setPadding(px(8), px(6), px(8), px(8));
    View side = new View(this) {
      final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG); boolean down;
      @Override protected void onDraw(Canvas c) {
        p.setColor(down ? ACC : 0xFF2A2A2A); float r = px(14); c.drawRoundRect(new RectF(0, 0, getWidth(), getHeight()), r, r, p);
        p.setColor(down ? BG : FG); p.setTextSize(px(15)); p.setTypeface(Typeface.DEFAULT_BOLD); p.setTextAlign(Paint.Align.CENTER);
        c.drawText("SIDE", getWidth() / 2f, getHeight() / 2f - px(2), p);
        p.setTypeface(Typeface.DEFAULT); p.setTextSize(px(11)); p.setColor(down ? BG : DIM); c.drawText("tap = back · hold + wheel", getWidth() / 2f, getHeight() / 2f + px(16), p);
      }
      @Override public boolean onTouchEvent(MotionEvent e) {
        int a = e.getActionMasked();
        if (a == MotionEvent.ACTION_DOWN) { down = true; client.key(0, 3); performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY); invalidate(); }
        else if (a == MotionEvent.ACTION_UP || a == MotionEvent.ACTION_CANCEL) { down = false; client.key(1, 3); invalidate(); }
        return true;
      }
    };
    bar.addView(side, new LinearLayout.LayoutParams(0, px(84), 0.38f));
    View gap = new View(this); bar.addView(gap, new LinearLayout.LayoutParams(px(10), 1));
    bar.addView(new Wheel(this), new LinearLayout.LayoutParams(0, px(84), 0.62f));
    col.addView(bar);
    topBar = top;
    FrameLayout wrap = new FrameLayout(this); wrap.addView(col, new FrameLayout.LayoutParams(-1, -1));
    exitFull = button("⤡", v -> full(false)); exitFull.setAlpha(0.55f); exitFull.setVisibility(View.GONE);
    wrap.addView(exitFull, new FrameLayout.LayoutParams(px(44), px(44), Gravity.TOP | Gravity.END));
    playCol = col;
    wrap.setVisibility(View.GONE);
    return wrap;
  }
  private View topBar, playCol; private Button exitFull;
  /** Full screen: hide the bars and Android's status/nav bars; the mirror gets every pixel. */
  @SuppressWarnings("deprecation")
  private void full(boolean on) {
    prefs.edit().putBoolean("full", on).apply();
    topBar.setVisibility(on ? View.GONE : View.VISIBLE);
    if (bar != null && macrosBox.getVisibility() != View.VISIBLE) bar.setVisibility(on ? View.GONE : View.VISIBLE);
    exitFull.setVisibility(on ? View.VISIBLE : View.GONE);
    getWindow().getDecorView().setSystemUiVisibility(on
        ? View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        : View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
  }
  private FrameLayout macrosBox;

  /* ---------- Macros: the big-button remote (transport, tempo, clock, volume, record, looper, scenes, settings) ---------- */
  private void mode(boolean mac) {
    prefs.edit().putBoolean("macros", mac).apply();
    if (mac && macros == null) {
      macros = new WebView(this);
      WebSettings ws = macros.getSettings(); ws.setJavaScriptEnabled(true); ws.setDomStorageEnabled(true);
      macros.setBackgroundColor(BG);
      macros.addJavascriptInterface(new Object() {
        @JavascriptInterface public String state() { return remoteState; }
        @JavascriptInterface public void cmd(String json) { if (json != null) client.command(json); }
      }, "DD");
      String html;
      try (InputStream in = getAssets().open("phone.html")) {
        java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream(); byte[] k = new byte[8192]; int n; while ((n = in.read(k)) > 0) b.write(k, 0, n);
        html = b.toString("UTF-8");
      } catch (Exception e) { html = "<body style='background:#141414;color:#e8e4d8'>Macros didn't load</body>"; }
      String shim = "<script>localStorage.ep_pin='deck';"
          + "window.fetch=async(u,o)=>{u=String(u);"
          + "if(u.startsWith('/state'))return new Response(DD.state(),{status:200,headers:{'Content-Type':'application/json'}});"
          + "if(u.startsWith('/cmd')){DD.cmd((o&&o.body)||'{}');return new Response('ok')}"
          + "if(u.startsWith('/list'))return new Response('{\"clips\":[],\"saved\":[]}');"
          + "return new Response('',{status:404})};</script>"
          + "<style>#login,nav button[data-p=files],h1{display:none!important}body{padding-top:4px}</style>";
      html = html.replaceFirst("<head>", "<head>" + java.util.regex.Matcher.quoteReplacement(shim));
      macros.loadDataWithBaseURL("https://dreamdeck.local/", html, "text/html", "UTF-8", null);
      macrosBox.addView(macros, new FrameLayout.LayoutParams(-1, -1));
    }
    mirror.setVisibility(mac ? View.GONE : View.VISIBLE); bar.setVisibility(mac || prefs.getBoolean("full", false) ? View.GONE : View.VISIBLE);
    macrosBox.setVisibility(mac ? View.VISIBLE : View.GONE);
    tScreen.setBackgroundColor(mac ? 0xFF2A2A2A : ACC); tScreen.setTextColor(mac ? FG : BG);
    tMacros.setBackgroundColor(mac ? ACC : 0xFF2A2A2A); tMacros.setTextColor(mac ? BG : FG);
  }

  /** The R1's screen, drawn with sharp pixels, and where touches go back to the R1. */
  class Mirror extends View {
    private Bitmap bm; private String note = "";
    private final RectF dst = new RectF(); private final Paint p = new Paint();
    Mirror(Context c) { super(c); p.setFilterBitmap(false); }
    void show(Bitmap b) { bm = b; if ("lost".equals(note)) note = ""; invalidate(); }
    void note(String n) { note = n; invalidate(); }
    @Override protected void onDraw(Canvas c) {
      int W = getWidth(), H = getHeight();
      if (bm != null) {
        float sw = client.w > 0 ? client.w : bm.getWidth(), sh = client.h > 0 ? client.h : bm.getHeight();
        float s = Math.min(W / sw, H / sh);                // as big as the space allows (the phone's width is usually the limit)
        float dw = sw * s, dh = sh * s;
        dst.set((W - dw) / 2, 0, (W + dw) / 2, dh);
        c.drawBitmap(bm, null, dst, p);
      }
      String t = "asleep".equals(note) ? "The R1's screen is off or Eepy Pal isn't in front." : "lost".equals(note) ? "Reconnecting…" : "starting".equals(note) ? "Starting…" : bm == null ? "Waiting for the R1…" : "";
      if (!t.isEmpty()) {
        Paint q = new Paint(Paint.ANTI_ALIAS_FLAG); q.setColor(0xCC000000); c.drawRect(0, H / 2f - px(30), W, H / 2f + px(30), q);
        q.setColor(FG); q.setTextSize(px(15)); q.setTextAlign(Paint.Align.CENTER); c.drawText(t, W / 2f, H / 2f + px(5), q);
      }
    }
    @Override public boolean onTouchEvent(MotionEvent e) {
      if (dst.width() <= 0) return true;
      int a = e.getActionMasked();
      switch (a) {
        case MotionEvent.ACTION_DOWN: case MotionEvent.ACTION_POINTER_DOWN: { int i = e.getActionIndex(); send(0, e, i); break; }
        case MotionEvent.ACTION_MOVE: for (int i = 0; i < e.getPointerCount(); i++) send(1, e, i); break;
        case MotionEvent.ACTION_UP: case MotionEvent.ACTION_POINTER_UP: { int i = e.getActionIndex(); send(2, e, i); break; }
        case MotionEvent.ACTION_CANCEL: client.touch(3, 0, 0, 0); break;
      }
      return true;
    }
    private void send(int a, MotionEvent e, int i) {
      client.touch(a, e.getPointerId(i) & 127, (e.getX(i) - dst.left) / dst.width(), (e.getY(i) - dst.top) / dst.height());
    }
  }

  /** Drag up/down like the R1's wheel; a quick tap on the top or bottom half = one click. */
  class Wheel extends View {
    private final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG); private float y0, acc, off; private boolean moved; private long t0;
    Wheel(Context c) { super(c); }
    @Override protected void onDraw(Canvas c) {
      float r = px(14); p.setColor(0xFF2A2A2A); c.drawRoundRect(new RectF(0, 0, getWidth(), getHeight()), r, r, p);
      p.setColor(0xFF3A3A3A); float step = px(14);
      for (float y = (off % step + step) % step; y < getHeight(); y += step) c.drawRect(px(14), y, getWidth() - px(14), y + px(3), p);
      p.setColor(FG); p.setTextSize(px(13)); p.setTextAlign(Paint.Align.CENTER);
      c.drawText("▲ WHEEL ▼", getWidth() / 2f, getHeight() / 2f + px(5), p);
    }
    @Override public boolean onTouchEvent(MotionEvent e) {
      float tick = px(26);
      switch (e.getActionMasked()) {
        case MotionEvent.ACTION_DOWN: y0 = e.getY(); acc = 0; moved = false; t0 = e.getEventTime(); break;
        case MotionEvent.ACTION_MOVE: {
          float d = y0 - e.getY(); y0 = e.getY(); acc += d; off -= d; invalidate();
          while (acc >= tick) { acc -= tick; click(1); moved = true; }
          while (acc <= -tick) { acc += tick; click(2); moved = true; }
          break;
        }
        case MotionEvent.ACTION_UP:
          if (!moved && e.getEventTime() - t0 < 350) click(e.getY() < getHeight() / 2f ? 1 : 2);
          break;
      }
      return true;
    }
    private void click(int what) { client.key(0, what); client.key(1, what); performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK); }
  }

  /* ---------- connecting ---------- */
  private View buildSetup() {
    ScrollView sc = new ScrollView(this);
    LinearLayout col = new LinearLayout(this); col.setOrientation(LinearLayout.VERTICAL); col.setPadding(px(22), px(28), px(22), px(22));
    TextView t = text("Dream Deck", 26, FG); t.setTypeface(Typeface.DEFAULT_BOLD); col.addView(t);
    col.addView(text("Your R1's Eepy Pal on this phone, live. Tap, slide and hold here and it happens on the R1.", 14, DIM));
    col.addView(text("\nOn the R1: CONF → 🌙 Dream Deck → turn it on. It shows a 4-digit code.", 14, FG));
    found = text("Looking for R1s on this Wi-Fi…", 14, DIM); col.addView(found);
    LinearLayout list = new LinearLayout(this); list.setOrientation(LinearLayout.VERTICAL); list.setId(View.generateViewId()); col.addView(list); foundList = list;
    col.addView(text("\nR1 address", 13, DIM));
    addr = edit("e.g. 192.168.1.23", InputType.TYPE_CLASS_TEXT); addr.setText(prefs.getString("host", "")); col.addView(addr);
    col.addView(text("Code from the R1", 13, DIM));
    code = edit("4 digits", InputType.TYPE_CLASS_NUMBER); col.addView(code);
    Button go = button("Connect", v -> { String h = addr.getText().toString().trim(), c = code.getText().toString().trim();
      String tok = prefs.getString("token", null);
      if (c.isEmpty() && tok != null && !h.isEmpty()) { link(h, tok); return; }     // already paired: no code needed
      if (h.isEmpty() || c.isEmpty()) { msg.setText("Pick an R1 (or type its address) and enter the code."); return; } link(h, c); });
    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, px(56)); lp.topMargin = px(12); col.addView(go, lp);
    msg = text("", 14, ACC); col.addView(msg);
    col.addView(text("\nOnce connected, this phone stays paired: next time just open Dream Deck. The R1 can unpair phones in CONF.", 13, DIM));
    sc.addView(col);
    return sc;
  }
  private LinearLayout foundList;

  private void showSetup(String m) { if (exitFull != null && exitFull.getVisibility() == View.VISIBLE) full(false); play.setVisibility(View.GONE); setup.setVisibility(View.VISIBLE); msg.setText(m == null ? "" : m); startDiscovery(); }
  private void showPlay() { setup.setVisibility(View.GONE); play.setVisibility(View.VISIBLE); stopDiscovery(); mode(prefs.getBoolean("macros", false)); full(prefs.getBoolean("full", false) && !prefs.getBoolean("macros", false)); }

  /** connect with a code (first time) or the saved key */
  private void link(String host, String cred) {
    wantLink = true; msg.setText("Connecting…");
    net.execute(() -> {
      String r = client.connect(host, cred, Build.MODEL);
      ui.post(() -> {
        if ("ok".equals(r)) {
          prefs.edit().putString("host", host).putString("token", client.token).putString("rid", client.rid).apply();
          status.setText("● " + host); status.setTextColor(0xFF7BD88F); showPlay();
        } else if ("no".equals(r)) {
          if (cred.length() > 8) { prefs.edit().remove("token").apply(); showSetup("The R1 doesn't know this phone any more. Enter the code it shows."); }
          else showSetup("Wrong code. Check the 4 digits on the R1.");
          wantLink = false;
        } else if (play.getVisibility() == View.VISIBLE) { status.setText("○ reconnecting…"); status.setTextColor(DIM); retry(2000); }
        else { msg.setText(r); findAgain(); }
      });
    });
  }
  private void retry(long ms) {
    if (!wantLink) return;
    ui.removeCallbacks(retryR); ui.postDelayed(retryR, ms);
  }
  private final Runnable retryR = () -> {
    if (!resumed || !wantLink || client.connected()) return;
    String tok = prefs.getString("token", null), h = prefs.getString("host", null);
    if (tok == null || h == null) { showSetup(null); return; }
    findAgain();
    link(prefs.getString("host", h), tok);
  };

  @Override protected void onResume() {
    super.onResume(); resumed = true;
    if (!prefs.getBoolean("full", false)) getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    String tok = prefs.getString("token", null), h = prefs.getString("host", null);
    if (tok != null && h != null) { wantLink = true; showPlay(); status.setText("○ connecting…"); status.setTextColor(DIM); startDiscovery(); link(h, tok); }
    else showSetup(null);
  }
  @Override protected void onPause() {
    super.onPause(); resumed = false; ui.removeCallbacks(retryR); stopDiscovery();
    net.execute(() -> client.close());           // free the R1 while the phone isn't looking
  }

  /* ---------- finding R1s (they announce themselves on the Wi-Fi) ---------- */
  private void startDiscovery() {
    if (disc != null || nsd == null) return;
    disc = new NsdManager.DiscoveryListener() {
      public void onStartDiscoveryFailed(String t, int e) { ui.post(() -> { disc = null; found.setText("Couldn't search the Wi-Fi; type the R1's address."); }); }
      public void onStopDiscoveryFailed(String t, int e) { }
      public void onDiscoveryStarted(String t) { }
      public void onDiscoveryStopped(String t) { }
      public void onServiceLost(NsdServiceInfo si) { }
      @SuppressWarnings("deprecation")
      public void onServiceFound(NsdServiceInfo si) {
        if (!si.getServiceName().startsWith("Eepy Pal R1")) return;
        try {
          nsd.resolveService(si, new NsdManager.ResolveListener() {
            public void onResolveFailed(NsdServiceInfo i, int e) { }
            public void onServiceResolved(NsdServiceInfo i) {
              java.net.InetAddress ad = i.getHost();
              if (Build.VERSION.SDK_INT >= 34) for (java.net.InetAddress x : i.getHostAddresses()) if (x instanceof java.net.Inet4Address) { ad = x; break; }     // the plain 192.168… one when there is one
              if (ad == null) return;
              String host = ad.getHostAddress(), name = i.getServiceName();
              ui.post(() -> addFound(name, host));
            }
          });
        } catch (Exception ignored) { }
      }
    };
    try { nsd.discoverServices(ScreenLink.NSD_TYPE, NsdManager.PROTOCOL_DNS_SD, disc); } catch (Exception e) { disc = null; }
  }
  private void stopDiscovery() { NsdManager.DiscoveryListener d = disc; disc = null; if (d != null) try { nsd.stopServiceDiscovery(d); } catch (Exception ignored) { } }
  private void findAgain() { stopDiscovery(); seen.clear(); if (foundList != null) foundList.removeAllViews(); startDiscovery(); }

  private void addFound(String name, String host) {
    String rid = prefs.getString("rid", "");
    if (!rid.isEmpty() && (name.endsWith(" " + rid) || name.contains(" " + rid + " (")) && !host.equals(prefs.getString("host", ""))) {
      prefs.edit().putString("host", host).apply();          // our R1 got a new address: follow it
      if (wantLink && !client.connected()) retry(100);
    }
    for (String[] s : seen) if (s[1].equals(host)) return;
    seen.add(new String[] {name, host});
    found.setText("Found on this Wi-Fi (tap one):");
    Button b = button("📟 " + name.replace("Eepy Pal ", "") + "  ·  " + host, v -> { addr.setText(host); code.requestFocus(); });
    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, px(50)); lp.topMargin = px(6);
    foundList.addView(b, lp);
  }

  @Override protected void onDestroy() { if (macros != null) macros.destroy(); stopDiscovery(); client.close(); net.shutdownNow(); super.onDestroy(); }

  /* ---------- tiny UI helpers ---------- */
  private int px(float v) { return Math.round(v * dp); }
  private TextView text(String s, float sp, int col) { TextView t = new TextView(this); t.setText(s); t.setTextSize(sp); t.setTextColor(col); t.setPadding(0, px(4), 0, px(4)); return t; }
  private EditText edit(String hint, int type) {
    EditText e = new EditText(this); e.setHint(hint); e.setInputType(type); e.setTextColor(FG); e.setHintTextColor(DIM); e.setSingleLine(true);
    e.setBackgroundColor(0xFF242424); e.setPadding(px(12), px(12), px(12), px(12)); e.setTextSize(17);
    e.setLayoutParams(new ViewGroup.LayoutParams(-1, -2));
    return e;
  }
  private Button button(String s, View.OnClickListener f) {
    Button b = new Button(this); b.setText(s); b.setAllCaps(false); b.setTextColor(FG); b.setTextSize(15); b.setBackgroundColor(0xFF2A2A2A); b.setOnClickListener(f);
    return b;
  }
}

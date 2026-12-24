package com.danoy.eppocket;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.view.PixelCopy;
import android.view.View;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.IntBuffer;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** Dream Deck: a phone shows Eepy Pal's screen from the R1, live, and its touches, wheel and side
 *  button act on the R1. Only Eepy Pal's own window is copied (PixelCopy), so the R1 asks for no permission.
 *  Port 8135, same Wi-Fi only. First connection needs the 4-digit code shown on the R1; after that the
 *  phone keeps a pairing key and connects by itself.
 *  Frames: 1 byte type, 3 bytes length (big-endian), payload.
 *   R1 → phone: 3 = JPEG frame, 6 = text status.
 *   phone → R1: 4 = touch [action, pointer id, x u16, y u16] (x,y as 0..65535 of the screen),
 *               5 = key [action (0 down 1 up), what (1 wheel up, 2 wheel down, 3 side)], 7 = ping. */
class ScreenLink {
  static final int PORT = 8135;
  static final String NSD_TYPE = "_eppocket._tcp.";

  /* =================== R1 side =================== */
  static class Server {
    interface Host {
      void touch(int action, int id, float nx, float ny);
      void key(int action, int what);
      void viewer(String name);          // null = nobody watching
      void command(String json);         // Macros: a remote command
      String state();                    // Macros: the latest remote snapshot (JSON)
    }
    private final Activity act; private final Host host; private final SharedPreferences prefs;
    private volatile ServerSocket ss; private volatile Socket cur; private volatile boolean on;
    private volatile String pin = "", viewerName;
    private volatile boolean visible = true;
    private volatile int fails;
    private NsdManager.RegistrationListener nsdReg;
    private final HandlerThread copyTh = new HandlerThread("screen-copy");
    private Handler copyH;
    Server(Activity act, Host host) {
      this.act = act; this.host = host;
      prefs = act.getSharedPreferences("screen", Context.MODE_PRIVATE);
    }
    boolean on() { return on; }
    String pin() { return pin; }
    String viewer() { return viewerName; }
    int paired() { return prefs.getStringSet("tokens", new HashSet<>()).size(); }
    void forget() { prefs.edit().remove("tokens").apply(); Socket c = cur; if (c != null) try { c.close(); } catch (IOException ignored) { } }
    void setVisible(boolean v) { visible = v; }

    synchronized void start() {
      if (on) return;
      pin = String.format(java.util.Locale.US, "%04d", new SecureRandom().nextInt(10000));
      try { ss = new ServerSocket(); ss.setReuseAddress(true); ss.bind(new java.net.InetSocketAddress(PORT), 2); } catch (IOException e) { ss = null; return; }
      on = true;
      if (copyH == null) { copyTh.start(); copyH = new Handler(copyTh.getLooper()); }
      final ServerSocket s0 = ss;
      Thread t = new Thread(() -> {
        while (on && s0 == ss) {
          try {
            Socket s = s0.accept();
            InetAddress ra = s.getInetAddress();
            if (!R1Link.isLocal(ra)) { s.close(); continue; }
            Thread c = new Thread(() -> serve(s), "screen-c"); c.setDaemon(true); c.start();
          } catch (IOException e) { if (!on || s0 != ss) return; }
        }
      }, "screen"); t.setDaemon(true); t.start();
      advertise();
    }
    synchronized void stop() {
      on = false;
      try { if (ss != null) ss.close(); } catch (IOException ignored) { } ss = null;
      Socket c = cur; cur = null; if (c != null) { try { c.close(); } catch (IOException ignored) { } viewerName = null; host.viewer(null); }
      unadvertise();
    }
    private void advertise() {
      try {
        NsdServiceInfo si = new NsdServiceInfo();
        si.setServiceName("Eepy Pal R1 " + id());
        si.setServiceType(NSD_TYPE); si.setPort(PORT);
        nsdReg = new NsdManager.RegistrationListener() {
          public void onRegistrationFailed(NsdServiceInfo i, int e) { }
          public void onUnregistrationFailed(NsdServiceInfo i, int e) { }
          public void onServiceRegistered(NsdServiceInfo i) { }
          public void onServiceUnregistered(NsdServiceInfo i) { }
        };
        ((NsdManager) act.getSystemService(Context.NSD_SERVICE)).registerService(si, NsdManager.PROTOCOL_DNS_SD, nsdReg);
      } catch (Exception e) { nsdReg = null; }
    }
    private void unadvertise() {
      NsdManager.RegistrationListener r = nsdReg; nsdReg = null;
      if (r != null) try { ((NsdManager) act.getSystemService(Context.NSD_SERVICE)).unregisterService(r); } catch (Exception ignored) { }
    }
    /** a short id that stays the same for this R1, so the phone can find it again when its address changes */
    String id() {
      String i = prefs.getString("id", null);
      if (i == null) { i = Integer.toHexString(0x1000 + new SecureRandom().nextInt(0xefff)); prefs.edit().putString("id", i).apply(); }
      return i;
    }

    private void serve(Socket s) {
      boolean mine = false;
      try {
        s.setSoTimeout(10000); s.setTcpNoDelay(true);
        DataInputStream in = new DataInputStream(new BufferedInputStream(s.getInputStream(), 1 << 14));
        OutputStream out = s.getOutputStream();
        String[] hello = R1Link.readLine(in).trim().split(" ", 4);   // EPSCREEN 1 <code or key> <phone name>
        if (hello.length < 3 || !"EPSCREEN".equals(hello[0])) { s.close(); return; }
        String cred = hello[2], name = hello.length > 3 ? hello[3] : "Phone";
        Set<String> toks = new HashSet<>(prefs.getStringSet("tokens", new HashSet<>()));
        String token;
        if (cred.length() > 8 && toks.contains(cred)) token = cred;
        else if (cred.equals(pin) && !pin.isEmpty()) {
          byte[] r = new byte[16]; new SecureRandom().nextBytes(r);
          StringBuilder b = new StringBuilder(); for (byte x : r) b.append(String.format("%02x", x & 255));
          token = b.toString(); toks.add(token); prefs.edit().putStringSet("tokens", toks).apply();
        } else {
          out.write("NO\n".getBytes(StandardCharsets.UTF_8)); out.flush(); s.close();
          if (++fails >= 20) { pin = String.format(java.util.Locale.US, "%04d", new SecureRandom().nextInt(10000)); fails = 0; }   // guessing? new code
          return;
        }
        Socket old = cur; cur = s; mine = true; if (old != null) try { old.close(); } catch (IOException ignored) { }
        View dv = act.getWindow().getDecorView();
        out.write(("OK " + token + " " + dv.getWidth() + " " + dv.getHeight() + " " + id() + "\n").getBytes(StandardCharsets.UTF_8)); out.flush();
        viewerName = name; host.viewer(name);
        s.setSoTimeout(30000);
        Thread sender = new Thread(() -> sendLoop(s, out), "screen-send"); sender.setDaemon(true); sender.start();
        byte[] buf = new byte[8192];
        while (on && cur == s) {
          int type = in.read(); if (type < 0) break;
          int len = (in.readUnsignedByte() << 16) | (in.readUnsignedByte() << 8) | in.readUnsignedByte();
          if (len > buf.length) throw new IOException("frame too big");
          in.readFully(buf, 0, len);
          if (type == 4 && len >= 6) host.touch(buf[0], buf[1], ((buf[2] & 255) << 8 | (buf[3] & 255)) / 65535f, ((buf[4] & 255) << 8 | (buf[5] & 255)) / 65535f);
          else if (type == 5 && len >= 2) host.key(buf[0], buf[1]);
          else if (type == 8 && len > 0) host.command(new String(buf, 0, len, StandardCharsets.UTF_8));
        }
      } catch (IOException ignored) {
      } finally {
        try { s.close(); } catch (IOException ignored) { }
        if (mine && cur == s) { cur = null; viewerName = null; host.viewer(null); }
      }
    }

    /** Copy Eepy Pal's window, send it as a JPEG when it changed (and at least every 2 s), up to ~30 fps. */
    private void sendLoop(Socket s, OutputStream out) {
      Bitmap bmp = null; int[] last = null; IntBuffer ib = null;
      long lastSent = 0, lastState = 0; String lastNote = "", stateSent = "";
      ByteArrayOutputStream jpg = new ByteArrayOutputStream(64 << 10);
      android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);
      try {
        while (on && cur == s) {
          long t0 = SystemClock.uptimeMillis();
          View dv = act.getWindow().getDecorView();
          int w = dv.getWidth(), h = dv.getHeight();
          if (SystemClock.uptimeMillis() - lastState > 450) {           // Macros snapshot, when it changed (and every 3 s)
            String st = host.state(); long nw = SystemClock.uptimeMillis();
            if (st != null && (!st.equals(stateSent) || nw - lastState > 3000)) { frame(out, 9, st.getBytes(StandardCharsets.UTF_8)); stateSent = st; }
            lastState = nw;
          }
          String note = !visible ? "asleep" : w <= 0 ? "starting" : "";
          if (!note.equals(lastNote) || (!note.isEmpty() && SystemClock.uptimeMillis() - lastSent > 2000)) { frame(out, 6, note.getBytes(StandardCharsets.UTF_8)); lastNote = note; if (!note.isEmpty()) lastSent = SystemClock.uptimeMillis(); }
          if (!note.isEmpty()) { Thread.sleep(250); continue; }
          float sc = Math.min(1f, 720f / Math.max(w, h));           // a big phone running as the host: keep frames small
          int bw = Math.max(1, Math.round(w * sc)), bh = Math.max(1, Math.round(h * sc));
          if (bmp == null || bmp.getWidth() != bw || bmp.getHeight() != bh) {
            bmp = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888); last = null; ib = IntBuffer.allocate(bw * bh);
          }
          final Bitmap b = bmp; final int[] res = {-1}; final CountDownLatch done = new CountDownLatch(1);
          try { PixelCopy.request(act.getWindow(), new Rect(0, 0, w, h), b, r -> { res[0] = r; done.countDown(); }, copyH); }
          catch (Exception e) { Thread.sleep(200); continue; }
          if (!done.await(500, TimeUnit.MILLISECONDS) || res[0] != PixelCopy.SUCCESS) { Thread.sleep(100); continue; }
          ib.rewind(); b.copyPixelsToBuffer(ib);
          int[] px = ib.array();
          long now = SystemClock.uptimeMillis();
          boolean changed = last == null || !Arrays.equals(px, last);
          if (changed || now - lastSent > 2000) {
            jpg.reset(); b.compress(Bitmap.CompressFormat.JPEG, 82, jpg);
            frame(out, 3, jpg.toByteArray());
            lastSent = now;
            if (changed) { if (last == null || last.length != px.length) last = new int[px.length]; System.arraycopy(px, 0, last, 0, px.length); }
          }
          long wait = 50 - (SystemClock.uptimeMillis() - t0);
          if (wait > 0) Thread.sleep(wait);
        }
      } catch (Exception ignored) {
      } finally { try { s.close(); } catch (IOException ignored) { } }
    }
    private static void frame(OutputStream o, int type, byte[] b) throws IOException {
      synchronized (o) { o.write(new byte[] {(byte) type, (byte) (b.length >> 16), (byte) (b.length >> 8), (byte) b.length}); o.write(b); o.flush(); }
    }
  }

  /* =================== phone side =================== */
  static class Client {
    interface View2 { void frame(byte[] jpg, int len); void note(String s); void state(String s, String why); void remote(String json); }
    private final View2 v;
    private volatile Socket s; private volatile OutputStream out;
    int w, h; String token, rid;
    Client(View2 v) { this.v = v; }
    boolean connected() { return s != null; }
    /** Blocking. cred = the 4-digit code or the saved pairing key. Returns "ok", "no" (code/key refused) or a reason. */
    String connect(String host, String cred, String me) {
      close();
      try {
        Socket so = new Socket(); so.connect(new java.net.InetSocketAddress(host, PORT), 3000); so.setTcpNoDelay(true); so.setSoTimeout(5000);
        OutputStream o = so.getOutputStream();
        o.write(("EPSCREEN 1 " + cred + " " + me.replace('\n', ' ') + "\n").getBytes(StandardCharsets.UTF_8)); o.flush();
        DataInputStream in = new DataInputStream(new BufferedInputStream(so.getInputStream(), 1 << 16));
        String[] r = R1Link.readLine(in).trim().split(" ");
        if ("NO".equals(r[0])) { so.close(); return "no"; }
        if (r.length < 4 || !"OK".equals(r[0])) { so.close(); return "The R1 hung up. Is Dream Deck still on there?"; }     // not a wrong code: keep the pairing
        token = r[1]; w = Integer.parseInt(r[2]); h = Integer.parseInt(r[3]); rid = r.length > 4 ? r[4] : "";
        so.setSoTimeout(8000);                 // the R1 sends at least one frame every 2 s
        s = so; out = o;
        Thread rd = new Thread(() -> {
          byte[] buf = new byte[1 << 20]; String why = "";
          try {
            while (s == so) {
              int type = in.read(); if (type < 0) break;
              int len = (in.readUnsignedByte() << 16) | (in.readUnsignedByte() << 8) | in.readUnsignedByte();
              if (len > buf.length) throw new IOException("frame too big");
              in.readFully(buf, 0, len);
              if (type == 3) v.frame(buf, len);
              else if (type == 6) v.note(new String(buf, 0, len, StandardCharsets.UTF_8));
              else if (type == 9) v.remote(new String(buf, 0, len, StandardCharsets.UTF_8));
            }
          } catch (IOException e) { why = e.getMessage(); }
          if (s == so) { close(); v.state("lost", why); }
        }, "screen-read");
        rd.setDaemon(true); rd.start();
        Thread pg = new Thread(() -> { while (s == so) { send(7, new byte[0]); try { Thread.sleep(5000); } catch (InterruptedException e) { return; } } }, "screen-ping");
        pg.setDaemon(true); pg.start();
        return "ok";
      } catch (Exception e) { return "Couldn't reach the R1 (" + e.getMessage() + ")"; }
    }
    void close() { Socket so = s; s = null; out = null; if (so != null) try { so.close(); } catch (IOException ignored) { } }
    void touch(int action, int id, float nx, float ny) {
      int x = Math.max(0, Math.min(65535, Math.round(nx * 65535))), y = Math.max(0, Math.min(65535, Math.round(ny * 65535)));
      send(4, new byte[] {(byte) action, (byte) id, (byte) (x >> 8), (byte) x, (byte) (y >> 8), (byte) y});
    }
    void key(int action, int what) { send(5, new byte[] {(byte) action, (byte) what}); }
    void command(String json) { byte[] b = json.getBytes(StandardCharsets.UTF_8); if (b.length < 8000) send(8, b); }
    private final java.util.concurrent.ExecutorService tx = java.util.concurrent.Executors.newSingleThreadExecutor();
    private void send(int type, byte[] b) {
      final OutputStream o = out; final Socket so = s; if (o == null || so == null) return;
      try { tx.execute(() -> { try { synchronized (o) { o.write(new byte[] {(byte) type, (byte) (b.length >> 16), (byte) (b.length >> 8), (byte) b.length}); o.write(b); o.flush(); } } catch (IOException e) { if (s == so) { close(); v.state("lost", e.getMessage()); } } }); } catch (Exception ignored) { }
    }
  }
}

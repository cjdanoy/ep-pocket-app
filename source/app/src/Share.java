package com.danoy.eppocket;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/** Phone sharing over Wi-Fi: while the Share screen is on, the R1 serves a small page on the local network.
 *  Open it on the phone, type the 4-digit code shown on the R1, then download clips and sounds or upload files.
 *  Only devices on the same local network can connect, every request needs the code, and it switches itself off
 *  after 15 minutes without use. */
class Share {
  interface Host { void received(File f, String name); void command(String json); void stopped(); }
  static final int PORT = 8133;
  private final File clipsDir, savedDir, tmpDir;
  private final Host host;
  private volatile ServerSocket ss;
  private volatile boolean on;
  private volatile long lastUse;
  private volatile String pin = "";
  private int fails;                                   // wrong codes since sharing started: 4 digits must not be guessable
  private String url = "";
  volatile String state = "{}";                    // the R1's latest remote state, pushed by the page

  Share(File clipsDir, File savedDir, File tmpDir, Host host) { this.clipsDir = clipsDir; this.savedDir = savedDir; this.tmpDir = tmpDir; this.host = host; }

  synchronized String start() {
    if (on) return info();
    String ip = localIp();
    if (ip == null) return "{\"error\":\"Connect the R1 to Wi-Fi first\"}";
    try {
      ss = new ServerSocket(PORT, 8, InetAddress.getByName(ip));
    } catch (IOException e) { try { return new JSONObject().put("error", "Couldn't start sharing: " + e.getMessage()).toString(); } catch (Exception x) { return "{\"error\":\"Couldn't start sharing\"}"; } }
    pin = String.format("%04d", new SecureRandom().nextInt(10000));
    url = "http://" + ip + ":" + PORT;
    on = true; fails = 0; lastUse = System.currentTimeMillis();
    final ServerSocket sock = ss;
    Thread t = new Thread(() -> accept(sock), "share"); t.setDaemon(true); t.start();
    Thread w = new Thread(() -> { while (on) { try { Thread.sleep(30000); } catch (InterruptedException e) { return; } if (System.currentTimeMillis() - lastUse > 15 * 60_000L) stop(); } }, "share-idle");
    w.setDaemon(true); w.start();
    return info();
  }
  synchronized void stop() { boolean was = on; on = false; try { if (ss != null) ss.close(); } catch (IOException ignored) { } ss = null; if (was) host.stopped(); }
  String pin() { return pin; }
  boolean running() { return on; }
  String info() { try { return new JSONObject().put("on", on).put("url", url).put("pin", pin).toString(); } catch (Exception e) { return "{}"; } }

  static String localIp() {
    try {
      for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
        if (!ni.isUp() || ni.isLoopback()) continue;
        String n = ni.getName();
        for (InetAddress a : Collections.list(ni.getInetAddresses()))
          if (a instanceof Inet4Address && a.isSiteLocalAddress() && (n.startsWith("wlan") || n.startsWith("ap") || n.startsWith("swlan"))) return a.getHostAddress();
      }
      for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces()))
        for (InetAddress a : Collections.list(ni.getInetAddresses()))
          if (a instanceof Inet4Address && a.isSiteLocalAddress()) return a.getHostAddress();
    } catch (Exception ignored) { }
    return null;
  }

  private void accept(ServerSocket sock) {
    while (on && sock == ss) {
      try {
        Socket s = sock.accept();
        InetAddress ra = s.getInetAddress();
        if (!(ra.isSiteLocalAddress() || ra.isLoopbackAddress() || ra.isLinkLocalAddress())) { s.close(); continue; }
        Thread t = new Thread(() -> { try { handle(s); } catch (Exception ignored) { } finally { try { s.close(); } catch (IOException ignored) { } } });
        t.setDaemon(true); t.start();
      } catch (IOException e) { if (!on || sock != ss) return; }
    }
  }

  private static String readLine(InputStream in) throws IOException {
    ByteArrayOutputStream b = new ByteArrayOutputStream(); int c;
    while ((c = in.read()) >= 0) { if (c == '\n') break; if (c != '\r') b.write(c); if (b.size() > 8192) throw new IOException("line too long"); }
    return b.toString("UTF-8");
  }
  private static Map<String, String> query(String q) {
    Map<String, String> m = new HashMap<>();
    if (q == null) return m;
    for (String kv : q.split("&")) { int i = kv.indexOf('='); try { if (i > 0) m.put(URLDecoder.decode(kv.substring(0, i), "UTF-8"), URLDecoder.decode(kv.substring(i + 1), "UTF-8")); } catch (Exception ignored) { } }
    return m;
  }
  private static void reply(OutputStream o, int code, String type, byte[] body, String extra) throws IOException {
    String h = "HTTP/1.1 " + code + (code == 200 ? " OK" : code == 401 ? " Unauthorized" : code == 404 ? " Not Found" : " Error") + "\r\n"
        + "Content-Type: " + type + "\r\nContent-Length: " + body.length + "\r\nConnection: close\r\nCache-Control: no-store\r\n" + (extra == null ? "" : extra) + "\r\n";
    o.write(h.getBytes(StandardCharsets.UTF_8)); o.write(body); o.flush();
  }
  private static File inDir(File dir, String name) {
    try { File f = new File(dir, name).getCanonicalFile(); return f.getParentFile().equals(dir.getCanonicalFile()) && f.isFile() ? f : null; } catch (IOException e) { return null; }
  }
  private static JSONArray listDir(File d) throws Exception {
    JSONArray a = new JSONArray(); File[] fs = d.listFiles(); if (fs == null) return a;
    java.util.Arrays.sort(fs, (x, y) -> Long.compare(y.lastModified(), x.lastModified()));
    for (File f : fs) if (f.isFile() && !f.getName().startsWith(".")) a.put(new JSONObject().put("name", f.getName()).put("size", f.length()));
    return a;
  }

  private void handle(Socket s) throws Exception {
    s.setSoTimeout(30000);
    InputStream in = new BufferedInputStream(s.getInputStream());
    OutputStream out = s.getOutputStream();
    String[] req = readLine(in).split(" ");
    if (req.length < 2) return;
    String method = req[0], target = req[1], path = target, q = null;
    int qi = target.indexOf('?'); if (qi >= 0) { path = target.substring(0, qi); q = target.substring(qi + 1); }
    Map<String, String> hd = new HashMap<>();
    for (String l; !(l = readLine(in)).isEmpty(); ) { int c = l.indexOf(':'); if (c > 0) hd.put(l.substring(0, c).trim().toLowerCase(), l.substring(c + 1).trim()); }
    Map<String, String> qs = query(q);
    lastUse = System.currentTimeMillis();
    if ("/".equals(path)) { String pg = PAGE_OVERRIDE != null ? PAGE_OVERRIDE : PAGE_FALLBACK; reply(out, 200, "text/html; charset=utf-8", pg.getBytes(StandardCharsets.UTF_8), null); return; }
    String given = qs.containsKey("pin") ? qs.get("pin") : hd.get("x-pin");
    if (!pin.equals(given)) {
      boolean tooMany; synchronized (this) { tooMany = ++fails >= 25; }
      if (tooMany) stop();                              // someone is guessing: switch sharing off (the R1 shows it stopped)
      reply(out, 401, "application/json", "{\"error\":\"wrong code\"}".getBytes(StandardCharsets.UTF_8), null); return;
    }
    if ("/state".equals(path)) { reply(out, 200, "application/json", state.getBytes(StandardCharsets.UTF_8), null); return; }
    if ("POST".equals(method) && "/cmd".equals(path)) {
      int len = Integer.parseInt(hd.getOrDefault("content-length", "0"));
      if (len <= 0 || len > 65536) { reply(out, 413, "text/plain", "bad".getBytes(StandardCharsets.UTF_8), null); return; }
      byte[] b = new byte[len]; int got = 0; while (got < len) { int n = in.read(b, got, len - got); if (n < 0) break; got += n; }
      host.command(new String(b, 0, got, StandardCharsets.UTF_8));
      reply(out, 200, "application/json", "{\"ok\":true}".getBytes(StandardCharsets.UTF_8), null); return;
    }
    if ("/list".equals(path)) {
      String body = new JSONObject().put("clips", listDir(clipsDir)).put("saved", listDir(savedDir)).toString();
      reply(out, 200, "application/json", body.getBytes(StandardCharsets.UTF_8), null); return;
    }
    if ("GET".equals(method) && (path.startsWith("/f/clips/") || path.startsWith("/f/saved/"))) {
      File dir = path.startsWith("/f/clips/") ? clipsDir : savedDir;
      String name = URLDecoder.decode(path.substring(9), "UTF-8");
      File f = inDir(dir, name);
      if (f == null) { reply(out, 404, "text/plain", "not found".getBytes(StandardCharsets.UTF_8), null); return; }
      String h = "HTTP/1.1 200 OK\r\nContent-Type: audio/wav\r\nContent-Length: " + f.length() + "\r\nConnection: close\r\n"
          + "Content-Disposition: attachment; filename=\"" + f.getName().replaceAll("[^A-Za-z0-9 ._-]", "_") + "\"\r\n\r\n";
      out.write(h.getBytes(StandardCharsets.UTF_8));
      try (InputStream fi = new FileInputStream(f)) { byte[] b = new byte[65536]; int n; while ((n = fi.read(b)) > 0) { out.write(b, 0, n); lastUse = System.currentTimeMillis(); } }
      out.flush(); return;
    }
    if ("PUT".equals(method) && "/up".equals(path)) {
      long len = Long.parseLong(hd.getOrDefault("content-length", "-1"));
      if (len <= 0 || len > 300L * 1024 * 1024) { reply(out, 400 + 13, "text/plain", "too big".getBytes(StandardCharsets.UTF_8), null); return; }
      String name = qs.getOrDefault("name", "from phone");
      File f = File.createTempFile("share", ".bin", tmpDir);
      try (OutputStream fo = new FileOutputStream(f)) {
        byte[] b = new byte[65536]; long left = len;
        while (left > 0) { int n = in.read(b, 0, (int) Math.min(b.length, left)); if (n < 0) throw new IOException("cut off"); fo.write(b, 0, n); left -= n; lastUse = System.currentTimeMillis(); }
      }
      host.received(f, name);
      reply(out, 200, "application/json", "{\"ok\":true}".getBytes(StandardCharsets.UTF_8), null); return;
    }
    reply(out, 404, "text/plain", "not found".getBytes(StandardCharsets.UTF_8), null);
  }

  static volatile String PAGE_OVERRIDE = null;   // the phone page, loaded from assets/phone.html
  static final String PAGE_FALLBACK = "<!doctype html><html><head><meta name=viewport content='width=device-width,initial-scale=1'><title>EP Pocket</title>"
      + "<style>body{background:#141414;color:#e8e4d8;font:15px system-ui,sans-serif;margin:0;padding:16px;max-width:640px}"
      + "h1{font:600 18px monospace;letter-spacing:2px;color:#ff5a1f;margin:0 0 12px}h2{font:600 13px monospace;letter-spacing:1px;color:#f4a6b8;margin:18px 0 6px}"
      + "input,button{font:inherit;padding:10px 12px;border-radius:0;border:2px solid #34322e;background:#1d1c1a;color:#e8e4d8}"
      + "button{background:#ff5a1f;color:#141414;border-color:#ff5a1f;font-weight:600}a{color:#9ee6c9;text-decoration:none}"
      + ".row{display:flex;justify-content:space-between;gap:8px;padding:9px 0;border-bottom:1px solid #262421}.dim{color:#8c8a84;font-size:13px}#msg{color:#9ee6c9;min-height:1.4em}</style></head><body>"
      + "<h1>EP POCKET · SHARE</h1><div id=login><p>Type the code shown on the R1.</p><input id=pin inputmode=numeric maxlength=4 placeholder=0000> <button onclick=go()>Open</button></div>"
      + "<div id=app hidden><h2>SEND TO THE R1</h2><input type=file id=up multiple accept='audio/*'> <p class=dim>Files land in Sounds → Clips on the R1.</p><div id=msg></div>"
      + "<h2>CLIPS ON THE R1</h2><div id=clips></div><h2>SAVED SOUNDS</h2><div id=saved></div></div>"
      + "<script>let P=localStorage.ep_pin||'';const $=i=>document.getElementById(i),kb=n=>n>1e6?(n/1e6).toFixed(1)+' MB':Math.round(n/1e3)+' KB';"
      + "async function go(){P=$('pin').value||P;const r=await fetch('/list?pin='+P);if(!r.ok){$('pin').value='';alert('Wrong code');return}localStorage.ep_pin=P;$('login').hidden=true;$('app').hidden=false;show(await r.json())}"
      + "function rows(el,dir,a){el.innerHTML=a.length?'':'<p class=dim>Nothing yet</p>';for(const f of a){const d=document.createElement('div');d.className='row';d.innerHTML='<span></span><a>Download</a>';d.firstChild.textContent=f.name+' · '+kb(f.size);d.lastChild.href='/f/'+dir+'/'+encodeURIComponent(f.name)+'?pin='+P;d.lastChild.download=f.name;el.append(d)}}"
      + "function show(j){rows($('clips'),'clips',j.clips);rows($('saved'),'saved',j.saved)}"
      + "$('up').onchange=async e=>{for(const f of e.target.files){$('msg').textContent='Sending '+f.name+'…';const r=await fetch('/up?pin='+P+'&name='+encodeURIComponent(f.name),{method:'PUT',body:f});$('msg').textContent=r.ok?'Sent '+f.name:'Failed: '+f.name}e.target.value='';setTimeout(async()=>show(await (await fetch('/list?pin='+P)).json()),2500)};"
      + "if(P)go()</script></body></html>";
}

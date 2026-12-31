package com.danoy.eepyears;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.*;

/** The page an iPad (or any browser) on the same Wi-Fi opens to take recordings or drop audio in. On only while its screen is
 *  on, needs the 4-digit code, answers only devices on this network, and closes itself after 15 minutes without use. */
final class Drop {
  interface Host { String list(); File file(String name, boolean m4a) throws IOException; void got(File tmp, String name); void stopped(); }
  static final int PORT = 8136;
  private final Host h; private final File tmp; private final String page; private volatile ServerSocket ss; private volatile long used; private int bad; volatile String pin = "", url = "";
  Drop(Host h, File tmp, String page) { this.h = h; this.tmp = tmp; this.page = page; }
  boolean on() { return ss != null; }
  synchronized String start() {
    if (ss != null) return ""; InetAddress ip = ip(); if (ip == null) return "Connect to Wi-Fi first";
    try { ss = new ServerSocket(); ss.setReuseAddress(true); ss.bind(new InetSocketAddress(ip, PORT), 8); } catch (IOException e) { ss = null; return "Couldn't start: " + e.getMessage(); }
    pin = String.format(Locale.US, "%04d", new SecureRandom().nextInt(10000)); url = ip.getHostAddress() + ":" + PORT; bad = 0; used = System.currentTimeMillis(); final ServerSocket s = ss;
    th(() -> { while (s == ss) try { Socket c = s.accept(); InetAddress a = c.getInetAddress(); if (!a.isSiteLocalAddress() && !a.isLinkLocalAddress() && !a.isLoopbackAddress()) { c.close(); continue; } th(() -> { try { c.setSoTimeout(30000); serve(c); } catch (Exception ignored) { } finally { try { c.close(); } catch (IOException ignored) { } } }); } catch (IOException e) { if (s != ss || s.isClosed()) return; } });
    th(() -> { while (s == ss) { try { Thread.sleep(20000); } catch (InterruptedException e) { return; } if (s == ss && System.currentTimeMillis() - used > 15 * 60000L) stop(); } }); return "";
  }
  synchronized void stop() { ServerSocket s = ss; ss = null; if (s != null) { try { s.close(); } catch (IOException ignored) { } h.stopped(); } }
  private static void th(Runnable r) { Thread t = new Thread(r, "ears-drop"); t.setDaemon(true); t.start(); }
  private static InetAddress ip() {
    InetAddress any = null;
    try { for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) { if (!n.isUp() || n.isLoopback()) continue; for (InetAddress a : Collections.list(n.getInetAddresses())) if (a instanceof Inet4Address && a.isSiteLocalAddress()) { if (n.getName().matches("(wlan|swlan|ap).*")) return a; if (any == null) any = a; } } } catch (SocketException ignored) { }
    return any;
  }
  private static String line(InputStream in) throws IOException { StringBuilder b = new StringBuilder(); for (int c; (c = in.read()) >= 0 && c != '\n'; ) { if (c != '\r') b.append((char) c); if (b.length() > 8192) throw new IOException(); } return b.toString(); }
  private static void head(OutputStream o, String st, String type, long len, String more) throws IOException { o.write(("HTTP/1.1 " + st + "\r\nContent-Type: " + type + "\r\nContent-Length: " + len + "\r\nConnection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n" + more + "\r\n").getBytes(StandardCharsets.UTF_8)); }
  private static void text(OutputStream o, String st, String type, String s) throws IOException { byte[] b = s.getBytes(StandardCharsets.UTF_8); head(o, st, type, b.length, ""); o.write(b); o.flush(); }
  private void serve(Socket s) throws Exception {
    InputStream in = new BufferedInputStream(s.getInputStream(), 65536); OutputStream o = new BufferedOutputStream(s.getOutputStream(), 65536);
    String[] q = line(in).split(" "); if (q.length < 2) return; Map<String, String> hd = new HashMap<>(), a = new HashMap<>(); for (String l; !(l = line(in)).isEmpty(); ) { int c = l.indexOf(':'); if (c > 0) hd.put(l.substring(0, c).toLowerCase(Locale.US), l.substring(c + 1).trim()); }
    int k = q[1].indexOf('?'); String path = k < 0 ? q[1] : q[1].substring(0, k); if (k >= 0) for (String kv : q[1].substring(k + 1).split("&")) { int e = kv.indexOf('='); if (e > 0) a.put(kv.substring(0, e), URLDecoder.decode(kv.substring(e + 1), "UTF-8")); }
    if (path.equals("/")) { text(o, "200 OK", "text/html; charset=utf-8", page); return; }
    if (!pin.equals(a.get("pin"))) { boolean many; synchronized (this) { many = ++bad >= 25; } if (many) stop(); text(o, "401 Unauthorized", "text/plain", "wrong code"); return; }
    used = System.currentTimeMillis();
    if (path.equals("/list")) text(o, "200 OK", "application/json", h.list());
    else if (path.equals("/get")) {
      File f; try { f = h.file(a.get("f"), "m4a".equals(a.get("as"))); } catch (IOException e) { text(o, "404 Not Found", "text/plain", "gone"); return; }
      long len = f.length(), from = 0, to = len - 1; String r = hd.get("range"); boolean part = false;
      if (r != null && r.matches("bytes=\\d*-\\d*") && r.length() > 7) { String[] z = r.substring(6).split("-", -1); if (z[0].isEmpty()) from = Math.max(0, len - Long.parseLong(z[1])); else { from = Long.parseLong(z[0]); if (!z[1].isEmpty()) to = Math.min(to, Long.parseLong(z[1])); } part = true; if (from > to) { head(o, "416 Range Not Satisfiable", "text/plain", 0, "Content-Range: bytes */" + len + "\r\n"); o.flush(); return; } }
      head(o, part ? "206 Partial Content" : "200 OK", f.getName().endsWith(".m4a") ? "audio/mp4" : "audio/wav", to - from + 1, "Accept-Ranges: bytes\r\n" + (part ? "Content-Range: bytes " + from + "-" + to + "/" + len + "\r\n" : "") + ("1".equals(a.get("dl")) ? "Content-Disposition: attachment; filename*=UTF-8''" + URLEncoder.encode(f.getName(), "UTF-8").replace("+", "%20") + "\r\n" : ""));
      try (RandomAccessFile x = new RandomAccessFile(f, "r")) { x.seek(from); byte[] b = new byte[65536]; for (long left = to - from + 1; left > 0; ) { int n = x.read(b, 0, (int) Math.min(b.length, left)); if (n < 0) break; o.write(b, 0, n); left -= n; used = System.currentTimeMillis(); } } o.flush();
    } else if (path.equals("/put") && q[0].equals("PUT")) {
      long left = Long.parseLong(hd.containsKey("content-length") ? hd.get("content-length") : "0"); if (left <= 0 || left > tmp.getUsableSpace() - 100_000_000L) { text(o, "507 Insufficient Storage", "text/plain", "no room"); return; }
      File t = File.createTempFile("ears-in", ".tmp", tmp); try (OutputStream w = new FileOutputStream(t)) { byte[] b = new byte[65536]; while (left > 0) { int n = in.read(b, 0, (int) Math.min(b.length, left)); if (n < 0) break; w.write(b, 0, n); left -= n; used = System.currentTimeMillis(); } } if (left > 0) { t.delete(); return; }
      h.got(t, a.get("name") == null ? "import" : a.get("name")); text(o, "200 OK", "text/plain", "ok");
    } else text(o, "404 Not Found", "text/plain", "");
  }
}

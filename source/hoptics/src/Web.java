package com.danoy.hoptics;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.json.JSONArray;
import org.json.JSONObject;

/** Picture search and downloads. Two free libraries that need no account: Wikimedia Commons and Openverse. */
final class Web {
  private Web() {}
  private static final String UA = "Hoptics/2.0 (https://github.com/cjdanoy/ep-pocket-app; personal photo filter app)";
  private static String enc(String s) { try { return URLEncoder.encode(s, "UTF-8"); } catch (UnsupportedEncodingException e) { return ""; } }

  /** Follows redirects itself, so a link can never lead off https. */
  static HttpURLConnection open(String u, String accept) throws IOException {
    for (int i = 0; i < 6; i++) {
      URL url = new URL(u); if (!"https".equalsIgnoreCase(url.getProtocol())) throw new IOException("Only https pictures work");
      HttpURLConnection c = (HttpURLConnection) url.openConnection(); c.setInstanceFollowRedirects(false); c.setConnectTimeout(12000); c.setReadTimeout(20000); c.setRequestProperty("User-Agent", UA); c.setRequestProperty("Accept", accept);
      int s = c.getResponseCode(); if (s >= 300 && s < 400 && c.getHeaderField("Location") != null) { u = new URL(url, c.getHeaderField("Location")).toString(); c.disconnect(); continue; }
      if (s == 429) { c.disconnect(); throw new IOException("Too many searches for now, try again in a bit"); } if (s != 200) { c.disconnect(); throw new IOException("The site said no (" + s + ")"); }
      return c;
    }
    throw new IOException("That link goes in circles");
  }
  private static String text(String u) throws IOException { HttpURLConnection c = open(u, "application/json"); try (InputStream in = c.getInputStream()) { ByteArrayOutputStream o = new ByteArrayOutputStream(); pump(in, o, 6_000_000); return new String(o.toByteArray(), StandardCharsets.UTF_8); } finally { c.disconnect(); } }
  static void pump(InputStream in, OutputStream o, long max) throws IOException { byte[] b = new byte[32768]; long t = 0; for (int n; (n = in.read(b)) > 0; ) { t += n; if (t > max) throw new IOException("That picture is too big"); o.write(b, 0, n); } }
  static void save(String u, File f) throws IOException { HttpURLConnection c = open(u, "image/*,*/*;q=0.5"); try (InputStream in = c.getInputStream(); OutputStream o = new FileOutputStream(f)) { String t = String.valueOf(c.getContentType()); if (t.startsWith("text/")) throw new IOException("That link isn't a picture"); pump(in, o, 40_000_000); } finally { c.disconnect(); } }

  private static String strip(String s) { return s.replaceAll("<[^>]*>", "").replace("&amp;", "&").replace("&quot;", "\"").replaceAll("\\s+", " ").trim(); }
  private static String cut(String s, int n) { return s.length() > n ? s.substring(0, n) + "…" : s; }
  private static JSONObject item(String thumb, String full, String alt, String title, String by, String lic) throws org.json.JSONException { return new JSONObject().put("t", thumb).put("u", full).put("alt", alt).put("n", cut(title, 80)).put("by", cut(by, 60)).put("lic", lic); }

  static List<JSONObject> commons(String q, int page) throws Exception {
    for (int go = 0; ; go++) { String s = text("https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=20&gsroffset=" + page * 20 + "&gsrsearch=" + enc("filetype:bitmap " + q) + "&prop=imageinfo&iiprop=url%7Csize%7Cmime%7Cextmetadata&iiextmetadatafilter=Artist%7CLicenseShortName&iiurlwidth=330"); if (new JSONObject(s).has("error")) { if (go < 2) { Thread.sleep(700 + go * 900); continue; } throw new IOException("Wikimedia is busy right now, try again in a moment"); } return commonsParse(s); }
  }
  static List<JSONObject> commonsParse(String s) throws Exception {
    ArrayList<JSONObject> l = new ArrayList<>(), p = new ArrayList<>(); JSONObject r = new JSONObject(s).optJSONObject("query"); if (r == null) return l; JSONObject pages = r.optJSONObject("pages"); if (pages == null) return l;
    for (Iterator<String> k = pages.keys(); k.hasNext(); ) p.add(pages.getJSONObject(k.next())); p.sort((a, b) -> a.optInt("index") - b.optInt("index"));
    for (JSONObject x : p) {
      JSONArray ia = x.optJSONArray("imageinfo"); JSONObject i = ia == null ? null : ia.optJSONObject(0); if (i == null) continue; String th = i.optString("thumburl"), url = i.optString("url"), m = i.optString("mime"); if (!th.startsWith("https") || !m.matches("image/(jpeg|png|webp|gif|tiff)")) continue;
      int w = i.optInt("width"); String big = th.contains("/330px-") && w > 1280 ? th.replace("/330px-", "/1280px-") : url; JSONObject e = i.optJSONObject("extmetadata"); String by = "", lic = ""; if (e != null) { JSONObject a = e.optJSONObject("Artist"), c = e.optJSONObject("LicenseShortName"); if (a != null) by = strip(a.optString("value")); if (c != null) lic = strip(c.optString("value")); }
      l.add(item(th, big, m.equals("image/tiff") ? th : url, x.optString("title").replaceFirst("^File:", "").replaceFirst("\\.[A-Za-z]{3,4}$", ""), by, lic));
    }
    return l;
  }
  static List<JSONObject> openverse(String q, int page) throws Exception { return openverseParse(text("https://api.openverse.org/v1/images/?page_size=20&page=" + (page + 1) + "&q=" + enc(q))); }
  static List<JSONObject> openverseParse(String s) throws Exception {
    ArrayList<JSONObject> l = new ArrayList<>(); JSONArray a = new JSONObject(s).optJSONArray("results"); if (a == null) return l;
    for (int i = 0; i < a.length(); i++) { JSONObject x = a.getJSONObject(i); String u = x.optString("url"), t = x.optString("thumbnail"); if (!u.startsWith("https") || !t.startsWith("https") || u.toLowerCase(Locale.US).endsWith(".svg")) continue; String lic = x.optString("license"); l.add(item(t, u, t, x.optString("title", "Untitled"), x.isNull("creator") ? "" : x.optString("creator"), lic.isEmpty() ? "" : lic.equals("cc0") || lic.equals("pdm") ? "Public domain" : "CC " + lic.toUpperCase(Locale.US))); }
    return l;
  }
  /** Both at once, dealt out alternately. One being down doesn't spoil the other. */
  static JSONArray find(String q, int page, String where) throws Exception {
    List<JSONObject> a = null, b = null; Exception bad = null; if (!where.equals("openverse")) try { a = commons(q, page); } catch (Exception e) { bad = e; } if (!where.equals("commons")) try { b = openverse(q, page); } catch (Exception e) { bad = e; }
    if (a == null && b == null) throw bad instanceof UnknownHostException ? new IOException("No internet") : bad; JSONArray o = new JSONArray(); for (int i = 0; i < 40; i++) { if (a != null && i < a.size()) o.put(a.get(i)); if (b != null && i < b.size()) o.put(b.get(i)); } return o;
  }
}

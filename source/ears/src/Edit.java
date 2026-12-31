package com.danoy.eepyears;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.IOException;
import java.util.ArrayList;

/** Edits stream from one file into another a piece at a time, so a three-hour recording edits like a ten-second one. */
final class Edit {
  private Edit() {}
  interface Progress { void at(double p); }
  static final int N = 4096, PK = 512;

  /** op: keep, cut, silence, fadein, fadeout, gain (v dB), norm (peak to v dB), reverse, fx, mono. a..b in frames.
   *  Returns the markers where they belong in the new file. */
  static long[] apply(File in, File out, String op, long a, long b, double v, Dsp.Set fx, long[] marks, Progress pr) throws IOException {
    Wav.Reader r = new Wav.Reader(in); Wav.Writer w = null; boolean ok = false;
    try {
      a = Math.max(0, Math.min(a, r.frames)); b = b <= a ? r.frames : Math.min(b, r.frames);
      final long F = r.frames; final int sr = r.rate, ch = r.ch; float[] d = new float[N * ch];
      if (op.equals("keep") && b - a < 1 || op.equals("cut") && b - a >= F) throw new IOException("Nothing would be left");
      w = new Wav.Writer(out, sr, op.equals("mono") ? 1 : ch, r.bits);
      ArrayList<Long> m = new ArrayList<>(); final int ease = Math.max(1, sr * 3 / 1000);                                  // 3 ms, so a cut never clicks
      if (op.equals("keep") || op.equals("cut")) {
        boolean keep = op.equals("keep"); long[][] seg = keep ? new long[][] {{a, b}} : new long[][] {{0, a}, {b, F}};
        for (long x : marks) if (keep) { if (x >= a && x < b) m.add(x - a); } else if (x < a) m.add(x); else if (x >= b) m.add(x - (b - a));
        for (long[] s : seg) for (long p = s[0]; p < s[1]; ) {
          int n = r.read(p, d, 0, (int) Math.min(N, s[1] - p)); if (n <= 0) break;
          for (int i = 0; i < n; i++) { long q = p + i; double g = 1; if (s[0] > 0 && q - s[0] < ease) g = (double) (q - s[0]) / ease; if (s[1] < F && s[1] - q <= ease) g = Math.min(g, (double) (s[1] - 1 - q) / ease); if (g < 1) for (int c = 0; c < ch; c++) d[i * ch + c] *= (float) g; }
          w.write(d, 0, n); p += n; tell(pr, p, F);
        }
      } else if (op.equals("reverse")) {
        for (long x : marks) m.add(x >= a && x < b ? a + b - 1 - x : x);
        copy(r, w, d, 0, a, pr);
        for (long e = b; e > a; ) { int n = (int) Math.min(N, e - a); r.read(e - n, d, 0, n); for (int i = 0, j = n - 1; i < j; i++, j--) for (int c = 0; c < ch; c++) { float t = d[i * ch + c]; d[i * ch + c] = d[j * ch + c]; d[j * ch + c] = t; } w.write(d, 0, n); e -= n; tell(pr, b - e + a, F); }
        copy(r, w, d, b, F, pr);
      } else if (op.equals("fx")) {
        for (long x : marks) m.add(x);
        copy(r, w, d, 0, a, pr);
        Dsp x = new Dsp(sr, ch, fx); int lat = x.latency(); long want = b - a + (b == F && fx.rev > 0 ? sr * 2L : 0), made = 0, fed = 0;
        for (int skip = lat; made < want; ) {
          int n = a + fed < b ? r.read(a + fed, d, 0, (int) Math.min(N, b - a - fed)) : 0; if (n == 0) { n = N; java.util.Arrays.fill(d, 0); } fed += n;
          x.run(d, 0, n); int o = Math.min(skip, n); skip -= o; int k = (int) Math.min(n - o, want - made); if (k > 0) { w.write(d, o * ch, k); made += k; } tell(pr, a + made, F);
        }
        copy(r, w, d, b, F, pr);
      } else {
        for (long x : marks) m.add(x);
        double g = 1; if (op.equals("gain")) g = Dsp.db(v); if (op.equals("norm")) { double pk = 0; for (long p = a; p < b; ) { int n = r.read(p, d, 0, (int) Math.min(N, b - p)); if (n <= 0) break; for (int i = 0; i < n * ch; i++) pk = Math.max(pk, Math.abs(d[i])); p += n; } if (pk < 1e-6) throw new IOException("That part is silent"); g = Dsp.db(v) / pk; }
        for (long p = 0; p < F; ) {
          int n = r.read(p, d, 0, N); if (n <= 0) break;
          for (int i = 0; i < n; i++) {
            long q = p + i;
            if (op.equals("mono")) { float s = 0; for (int c = 0; c < ch; c++) s += d[i * ch + c]; d[i] = s / ch; continue; }
            if (q < a || q >= b) continue;
            double t = (double) (q - a) / Math.max(1, b - a), k = op.equals("fadein") ? Math.sin(t * Math.PI / 2) : op.equals("fadeout") ? Math.cos(t * Math.PI / 2) : op.equals("silence") ? Math.max(0, 1 - Math.min(q - a, b - 1 - q) / (double) ease) : g;
            for (int c = 0; c < ch; c++) d[i * ch + c] *= (float) k;
          }
          w.write(d, 0, n); p += n; tell(pr, p, F);
        }
      }
      long[] mk = new long[m.size()]; for (int i = 0; i < mk.length; i++) mk[i] = m.get(i); java.util.Arrays.sort(mk);
      w.close(mk); ok = true; return mk;
    } finally { r.close(); if (!ok) { if (w != null) try { w.close(null); } catch (IOException ignored) { } out.delete(); } }
  }
  /** One chop. Hardly any fade at the front, so the hit keeps its snap; a short one at the end, so it never clicks. */
  static void slice(Wav.Reader r, File out, long a, long b) throws IOException {
    a = Math.max(0, a); b = Math.min(b, r.frames); if (b <= a) throw new IOException("That slice is empty"); Wav.Writer w = new Wav.Writer(out, r.rate, r.ch, r.bits); int in = Math.max(1, r.rate / 4000), end = Math.max(1, r.rate / 500); float[] d = new float[N * r.ch];
    try { for (long p = a; p < b; ) { int n = r.read(p, d, 0, (int) Math.min(N, b - p)); if (n <= 0) break; for (int i = 0; i < n; i++) { double g = Math.min(1, Math.min((p + i - a + 1.0) / in, (b - 1.0 - p - i) / end)); if (g < 1) for (int c = 0; c < r.ch; c++) d[i * r.ch + c] *= (float) g; } w.write(d, 0, n); p += n; } } finally { w.close(null); }
  }
  /** Where the hits are between a and b: the strongest jumps in loudness, at least 60 ms apart, each moved back to a quiet spot. */
  static long[] hits(Wav.Reader r, long a, long b, int most) throws IOException {
    a = Math.max(0, a); b = Math.min(b <= a ? r.frames : b, r.frames); b = Math.min(b, a + 600L * r.rate); final int hop = 256; int n = (int) ((b - a) / hop); if (n < 3) return new long[] {a};
    float[] d = new float[hop * r.ch]; double[] f = new double[n], en = new double[n]; double prev = 0, was = 0, top = 0;
    for (int i = 0; i < n; i++) { int k = r.read(a + (long) i * hop, d, 0, hop); double s = 0, h = 0; for (int j = 0; j < k; j++) { double v = 0; for (int c = 0; c < r.ch; c++) v += d[j * r.ch + c]; v /= r.ch; s += v * v; h += (v - prev) * (v - prev); prev = v; } double e = Math.log10(1e-6 + s * .4 + h * .6); en[i] = s; top = Math.max(top, s); f[i] = i == 0 ? 0 : Math.max(0, e - was); was = e; }
    ArrayList<Integer> c = new ArrayList<>(); for (int i = 1; i < n - 1; i++) { double m = 0; int k = 0; for (int j = Math.max(0, i - 16); j < Math.min(n, i + 16); j++) { m += f[j]; k++; } if (en[i] + en[i + 1] > top * .002 && f[i] > m / k * 1.8 + .08 && f[i] >= f[i - 1] && f[i] >= f[i + 1]) c.add(i); }
    c.sort((x, y) -> Double.compare(f[y], f[x])); int gap = Math.max(1, (int) (.06 * r.rate / hop)); ArrayList<Integer> p = new ArrayList<>(); for (int i : c) { boolean ok = i > gap / 2; for (int q : p) if (Math.abs(q - i) < gap) ok = false; if (ok) p.add(i); if (p.size() >= most - 1) break; }
    long[] o = new long[p.size() + 1]; o[0] = a; int z = 1;
    for (int i : p) { long at = a + (long) i * hop, from = Math.max(a, at - 96), best = at; int k = r.read(from, d.length < 385 * r.ch ? d = new float[385 * r.ch] : d, 0, (int) (at - from)); double lo = 9; for (int j = 0; j < k; j++) { double v = 0; for (int x = 0; x < r.ch; x++) v += Math.abs(d[j * r.ch + x]); if (v <= lo) { lo = v; best = from + j; } } o[z++] = best; }
    java.util.Arrays.sort(o); return o;
  }
  private static void copy(Wav.Reader r, Wav.Writer w, float[] d, long a, long b, Progress pr) throws IOException { while (a < b) { int n = r.read(a, d, 0, (int) Math.min(N, b - a)); if (n <= 0) return; w.write(d, 0, n); a += n; tell(pr, a, r.frames); } }
  private static void tell(Progress p, long x, long of) { if (p != null) p.at(of > 0 ? Math.min(1, (double) x / of) : 1); }

  /** Loudest sample per PK frames, kept next to the recording, so the waveform draws at once at any length. */
  static short[] peakFile(File wav, File pk) throws IOException {
    if (pk.exists() && pk.lastModified() >= wav.lastModified()) try (DataInputStream i = new DataInputStream(new java.io.BufferedInputStream(new java.io.FileInputStream(pk), 65536))) { short[] s = new short[(int) (pk.length() / 2)]; for (int k = 0; k < s.length; k++) s[k] = i.readShort(); return s; }
    Wav.Reader r = new Wav.Reader(wav);
    try {
      short[] s = new short[(int) ((r.frames + PK - 1) / PK)]; float[] d = new float[PK * 16 * r.ch]; int k = 0;
      for (long p = 0; p < r.frames; ) { int n = r.read(p, d, 0, PK * 16); if (n <= 0) break; for (int i = 0; i < n; i += PK) { float m = 0; for (int j = i * r.ch, e = Math.min(n, i + PK) * r.ch; j < e; j++) m = Math.max(m, Math.abs(d[j])); s[k++] = (short) Math.min(32767, m * 32767); } p += n; }
      try (DataOutputStream o = new DataOutputStream(new java.io.BufferedOutputStream(new java.io.FileOutputStream(pk), 65536))) { for (short x : s) o.writeShort(x); }
      return s;
    } finally { r.close(); }
  }
  /** n columns (0..1) for frames a..b. */
  static float[] columns(File wav, File pk, int n, long a, long b) throws IOException {
    float[] out = new float[n]; double w = (double) (b - a) / n;
    if (w >= PK) { short[] s = peakFile(wav, pk); for (int i = 0; i < n; i++) { int x = (int) ((a + i * w) / PK), y = Math.max(x + 1, (int) ((a + (i + 1) * w) / PK)); for (; x < y && x < s.length; x++) out[i] = Math.max(out[i], s[x] / 32767f); } return out; }
    Wav.Reader r = new Wav.Reader(wav);
    try { int len = (int) (b - a); float[] d = new float[len * r.ch]; len = r.read(a, d, 0, len); for (int i = 0; i < len; i++) { int c = Math.min(n - 1, (int) (i / w)); for (int k = 0; k < r.ch; k++) out[c] = Math.max(out[c], Math.abs(d[i * r.ch + k])); } return out; } finally { r.close(); }
  }
}

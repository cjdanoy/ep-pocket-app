package com.danoy.eepyears;

import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;

/** WAV in and out: 16-bit, 24-bit and 32-bit float. The writer keeps the header right while it records, so a dead battery
 *  loses at most the last second. Markers are saved inside the file ("cue " chunk), where DAWs and iPad apps look for them. */
final class Wav {
  private Wav() {}

  static final class Writer {
    final int rate, ch, bits; long frames; private final RandomAccessFile f; private byte[] b = new byte[0]; private long lastHead; private int rnd = 1;
    Writer(File file, int rate, int ch, int bits) throws IOException { this.rate = rate; this.ch = ch; this.bits = bits; f = new RandomAccessFile(file, "rw"); f.setLength(0); head(0); }
    private void head(long extra) throws IOException {
      long data = frames * ch * bits / 8; byte[] h = new byte[44];
      s(h, 0, "RIFF"); i4(h, 4, 36 + data + (data & 1) + extra); s(h, 8, "WAVEfmt "); i4(h, 16, 16); i2(h, 20, bits == 32 ? 3 : 1); i2(h, 22, ch); i4(h, 24, rate); i4(h, 28, (long) rate * ch * bits / 8); i2(h, 32, ch * bits / 8); i2(h, 34, bits); s(h, 36, "data"); i4(h, 40, data);
      f.seek(0); f.write(h); f.seek(44 + data);
    }
    void write(float[] d, int off, int n) throws IOException {
      int c = n * ch, by = bits / 8; if (b.length < c * by) b = new byte[c * by];
      for (int i = 0, p = 0; i < c; i++, p += by) {
        float x = d[off + i];
        if (bits == 32) { int v = Float.floatToRawIntBits(x); b[p] = (byte) v; b[p + 1] = (byte) (v >> 8); b[p + 2] = (byte) (v >> 16); b[p + 3] = (byte) (v >> 24); }
        else if (bits == 24) { int v = (int) Math.max(-8388608, Math.min(8388607, Math.round(x * 8388608.0))); b[p] = (byte) v; b[p + 1] = (byte) (v >> 8); b[p + 2] = (byte) (v >> 16); }
        else { rnd = rnd * 1664525 + 1013904223; int r1 = rnd >>> 16; rnd = rnd * 1664525 + 1013904223; double di = (r1 - (rnd >>> 16)) / 65536.0;      // a little dither, so quiet tails stay smooth
          int v = x == 0 ? 0 : (int) Math.max(-32768, Math.min(32767, Math.round(x * 32768.0 + di))); b[p] = (byte) v; b[p + 1] = (byte) (v >> 8); }
      }
      f.write(b, 0, c * by); frames += n;
      if (frames - lastHead >= rate) { lastHead = frames; head(0); }
    }
    long bytes() { return 44 + frames * ch * bits / 8; }
    void close(long[] marks) throws IOException {
      int m = marks == null ? 0 : marks.length; long data = frames * ch * bits / 8;
      if (m > 0) {
        byte[] c = new byte[12 + 24 * m]; s(c, 0, "cue "); i4(c, 4, 4 + 24 * m); i4(c, 8, m);
        for (int i = 0; i < m; i++) { int p = 12 + 24 * i; i4(c, p, i + 1); i4(c, p + 4, marks[i]); s(c, p + 8, "data"); i4(c, p + 20, marks[i]); }
        f.seek(44 + data); if ((data & 1) == 1) f.write(0); f.write(c); head(c.length);
      } else { f.seek(44 + data); if ((data & 1) == 1) f.write(0); head(0); }
      f.close();
    }
  }

  static final class Reader {
    final int rate, ch, bits; final long frames; long[] marks = new long[0]; private final long start; private final boolean flt; private final RandomAccessFile f; private byte[] b = new byte[0];
    Reader(File file) throws IOException {
      f = new RandomAccessFile(file, "r");
      try {
        byte[] h = new byte[12]; f.readFully(h); if (h[0] != 'R' || h[8] != 'W') throw new IOException("not a WAV file");
        int r = 0, c = 0, bi = 0, fm = 0; long st = 0, len = 0, p = 12; byte[] k = new byte[8];
        while (p + 8 <= f.length()) {
          f.seek(p); f.readFully(k); long n = u4(k, 4); String id = new String(k, 0, 4, "US-ASCII");
          if (id.equals("fmt ")) { byte[] q = new byte[(int) Math.min(40, n)]; f.readFully(q); fm = u2(q, 0); c = u2(q, 2); r = (int) u4(q, 4); bi = u2(q, 14); if (fm == 0xFFFE && q.length >= 26) fm = u2(q, 24); }
          else if (id.equals("data")) { st = p + 8; len = Math.min(n, f.length() - st); if (n == 0) len = f.length() - st; }
          else if (id.equals("cue ") && n >= 4 && n < 1 << 20) { byte[] q = new byte[(int) Math.min(n, f.length() - p - 8)]; f.readFully(q); int m = (int) Math.min(u4(q, 0), (q.length - 4) / 24); marks = new long[m]; for (int i = 0; i < m; i++) marks[i] = u4(q, 4 + 24 * i + 20); }
          p += 8 + n + (n & 1);
        }
        if (st == 0 || c < 1 || r < 1 || !(fm == 1 && (bi == 16 || bi == 24 || bi == 32) || fm == 3 && bi == 32)) throw new IOException("this kind of WAV isn't supported");
        rate = r; ch = c; bits = bi; flt = fm == 3; start = st; frames = len / (c * bi / 8);
      } catch (IOException | RuntimeException e) { f.close(); throw e instanceof IOException ? (IOException) e : new IOException("broken WAV file"); }
    }
    /** Up to n frames from frame `at`; returns how many there were. */
    int read(long at, float[] d, int off, int n) throws IOException {
      n = (int) Math.max(0, Math.min(n, frames - at)); if (n == 0) return 0;
      int by = bits / 8, c = n * ch; if (b.length < c * by) b = new byte[c * by];
      f.seek(start + at * ch * by); f.readFully(b, 0, c * by);
      for (int i = 0, p = 0; i < c; i++, p += by) {
        if (bits == 16) d[off + i] = (short) (b[p] & 255 | b[p + 1] << 8) / 32768f;
        else if (bits == 24) d[off + i] = (b[p] & 255 | (b[p + 1] & 255) << 8 | b[p + 2] << 16) / 8388608f;
        else { int v = b[p] & 255 | (b[p + 1] & 255) << 8 | (b[p + 2] & 255) << 16 | b[p + 3] << 24; d[off + i] = flt ? Float.intBitsToFloat(v) : v / 2147483648f; }
      }
      return n;
    }
    void close() { try { f.close(); } catch (IOException ignored) { } }
  }
  private static void s(byte[] b, int p, String t) { for (int i = 0; i < t.length(); i++) b[p + i] = (byte) t.charAt(i); }
  private static void i2(byte[] b, int p, int v) { b[p] = (byte) v; b[p + 1] = (byte) (v >> 8); }
  private static void i4(byte[] b, int p, long v) { for (int i = 0; i < 4; i++) b[p + i] = (byte) (v >> 8 * i); }
  private static int u2(byte[] b, int p) { return b[p] & 255 | (b[p + 1] & 255) << 8; }
  private static long u4(byte[] b, int p) { return (b[p] & 255L) | (b[p + 1] & 255L) << 8 | (b[p + 2] & 255L) << 16 | (b[p + 3] & 255L) << 24; }
}

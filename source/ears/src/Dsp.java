package com.danoy.eepyears;

/** The effects chain. One class does the live input, the preview and the final render, so what you hear is what you get.
 *  Order: gain, low cut, hum notch, gate, EQ, compressor, reverb, limiter. Interleaved floats, any length per call. */
final class Dsp {
  /** Settings; a value at its "off" setting costs nothing. */
  static final class Set {
    double gain;                          // dB
    double hp;                            // low cut Hz, 0 = off
    double hum;                           // 50 or 60, 0 = off
    double gate = -90;                    // dB, -90 = off
    double lo, mid, midF = 1500, hi;      // EQ dB, dB, Hz, dB
    double thr, ratio = 1;                // compressor: threshold dB, ratio (1 = off)
    double mk;                            // make-up dB
    double rev, revSize = 0.6;            // 0..1
    boolean lim;                          // limiter at -1 dBFS
    boolean any() { return gain != 0 || hp > 0 || hum > 0 || gate > -90 || lo != 0 || mid != 0 || hi != 0 || ratio > 1 || mk != 0 || rev > 0 || lim; }
  }

  private static final class Biquad {
    double b0 = 1, b1, b2, a1, a2; final double[] x1 = new double[2], x2 = new double[2];
    float run(int c, double x) { double y = b0 * x + x1[c]; x1[c] = b1 * x - a1 * y + x2[c]; x2[c] = b2 * x - a2 * y; return (float) y; }
    Biquad set(double b0, double b1, double b2, double a0, double a1, double a2) { this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0; return this; }
  }
  private static Biquad hp(double sr, double f, double q) { double w = 2 * Math.PI * Math.min(f, sr * .45) / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q); return new Biquad().set((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al); }
  private static Biquad notch(double sr, double f, double q) { double w = 2 * Math.PI * f / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q); return new Biquad().set(1, -2 * c, 1, 1 + al, -2 * c, 1 - al); }
  private static Biquad peak(double sr, double f, double q, double db) { double A = Math.pow(10, db / 40), w = 2 * Math.PI * Math.min(f, sr * .45) / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q); return new Biquad().set(1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A); }
  private static Biquad shelf(double sr, double f, double db, boolean high) {
    double A = Math.pow(10, db / 40), w = 2 * Math.PI * Math.min(f, sr * .45) / sr, c = Math.cos(w), al = Math.sin(w) / 2 * Math.sqrt(2), r = 2 * Math.sqrt(A) * al, s = high ? -1 : 1;
    return new Biquad().set(A * ((A + 1) - s * (A - 1) * c + r), s * 2 * A * ((A - 1) - s * (A + 1) * c), A * ((A + 1) - s * (A - 1) * c - r),
        (A + 1) + s * (A - 1) * c + r, -s * 2 * ((A - 1) + s * (A + 1) * c), (A + 1) + s * (A - 1) * c - r);
  }

  private final int sr, ch, look;
  private final Set s;
  private final java.util.ArrayList<Biquad> pre = new java.util.ArrayList<>(), eq = new java.util.ArrayList<>();
  private final double gain, mk, gateLin;
  private double gEnv, gGain = 1, cEnv;                              // gate and compressor followers
  private final double gA, gR, cA, cR;
  // limiter: a 5 ms look-ahead, so it turns down before a peak arrives
  private final float[] ring; private int rp; private final double[] need; private double lGain = 1, low = 1; private final double lR;
  // reverb: 6 combs into 2 allpasses, a side
  private final float[][][] comb = new float[2][][], ap = new float[2][][]; private final int[][] ci = new int[2][6], ai = new int[2][2]; private final float[][] cl = new float[2][6];
  double grDb;                                                        // how much the compressor + limiter are turning down, for the meter

  Dsp(int sr, int ch, Set s) {
    this.sr = sr; this.ch = ch; this.s = s; look = s.lim ? sr / 200 : 0;
    gain = db(s.gain); mk = db(s.mk); gateLin = db(s.gate);
    if (s.hp > 0) { pre.add(hp(sr, s.hp, .541)); pre.add(hp(sr, s.hp, 1.307)); }       // 24 dB/octave
    if (s.hum > 0) for (int k = 1; k <= 5; k++) pre.add(notch(sr, s.hum * k, 12 * k));
    if (s.lo != 0) eq.add(shelf(sr, 160, s.lo, false));
    if (s.mid != 0) eq.add(peak(sr, s.midF, .9, s.mid));
    if (s.hi != 0) eq.add(shelf(sr, 6000, s.hi, true));
    gA = co(2); gR = co(120); cA = co(8); cR = co(150); lR = co(80);
    ring = new float[Math.max(1, look) * ch]; need = new double[Math.max(1, look)]; java.util.Arrays.fill(need, 1);
    if (s.rev > 0) for (int c = 0; c < 2; c++) {
      int[] L = {1557, 1617, 1491, 1422, 1277, 1356}, P = {225, 556}; comb[c] = new float[6][]; ap[c] = new float[2][];
      for (int i = 0; i < 6; i++) comb[c][i] = new float[(int) ((L[i] + c * 23) * (long) sr / 44100)];
      for (int i = 0; i < 2; i++) ap[c][i] = new float[(int) ((P[i] + c * 23) * (long) sr / 44100)];
    }
  }
  static double db(double d) { return Math.pow(10, d / 20); }
  private double co(double ms) { return Math.exp(-1 / (ms / 1000 * sr)); }
  /** Frames the output runs behind the input. */
  int latency() { return Math.max(0, look - 1); }

  void run(float[] d, int off, int frames) {
    final boolean gate = s.gate > -90, cmp = s.ratio > 1;
    double gr = 0;
    for (int n = 0, p = off; n < frames; n++, p += ch) {
      double pk = 0;
      for (int c = 0; c < ch; c++) { float x = (float) (d[p + c] * gain); for (Biquad q : pre) x = q.run(c, x); d[p + c] = x; pk = Math.max(pk, Math.abs(x)); }
      if (gate) {
        gEnv = pk > gEnv ? pk : gR * gEnv + (1 - gR) * pk;
        double tgt = gEnv >= gateLin ? 1 : Math.max(.03, Math.pow(gEnv / gateLin, 2)); gGain = tgt > gGain ? gA * gGain + (1 - gA) * tgt : gR * gGain + (1 - gR) * tgt;
        for (int c = 0; c < ch; c++) d[p + c] *= (float) gGain;
      }
      if (!eq.isEmpty()) for (int c = 0; c < ch; c++) { float x = d[p + c]; for (Biquad q : eq) x = q.run(c, x); d[p + c] = x; }
      double g = 1;
      if (cmp) {
        pk = 0; for (int c = 0; c < ch; c++) pk = Math.max(pk, Math.abs(d[p + c]));
        cEnv = pk > cEnv ? cA * cEnv + (1 - cA) * pk : cR * cEnv + (1 - cR) * pk;
        double over = 20 * Math.log10(Math.max(1e-6, cEnv)) - s.thr, red = over <= -3 ? 0 : over < 3 ? (over + 3) * (over + 3) / 12 : over;     // 6 dB soft knee
        double r = red * (1 - 1 / s.ratio); g = db(-r); gr = Math.max(gr, r);
      }
      g *= mk; if (g != 1) for (int c = 0; c < ch; c++) d[p + c] *= (float) g;
      if (s.rev > 0) {
        float in = 0; for (int c = 0; c < ch; c++) in += d[p + c]; in *= .06f / ch * 2; float fb = (float) (.7 + .27 * s.revSize);
        for (int c = 0; c < ch; c++) {
          float w = 0;
          for (int i = 0; i < 6; i++) { float[] b = comb[c][i]; int k = ci[c][i]; float y = b[k]; cl[c][i] = y * .75f + cl[c][i] * .25f; b[k] = in + cl[c][i] * fb + 1e-20f; ci[c][i] = k + 1 == b.length ? 0 : k + 1; w += y; }
          for (int i = 0; i < 2; i++) { float[] b = ap[c][i]; int k = ai[c][i]; float y = b[k]; b[k] = w + y * .5f; w = y - w * .5f; ai[c][i] = k + 1 == b.length ? 0 : k + 1; }
          d[p + c] = (float) (d[p + c] * (1 - s.rev * .4) + w * s.rev * 1.6);
        }
      }
      if (look > 0) {
        pk = 0; for (int c = 0; c < ch; c++) pk = Math.max(pk, Math.abs(d[p + c]));
        double was = need[rp], v0 = pk > .891 ? .891 / pk : 1, m = low; need[rp] = v0;                      // m = the loudest thing in the next 5 ms
        if (v0 <= m) m = v0; else if (was <= m) { m = 1; for (double v : need) if (v < m) m = v; } low = m;
        lGain = m < lGain ? Math.max(m, lGain - (1 - m) / (look * .5) - 1e-9) : lR * lGain + (1 - lR) * m;
        int next = rp + 1 == look ? 0 : rp + 1;
        for (int c = 0; c < ch; c++) { float x = d[p + c]; float y = (float) (ring[next * ch + c] * lGain); ring[rp * ch + c] = x; d[p + c] = Math.max(-.891f, Math.min(.891f, y)); }
        rp = next; gr = Math.max(gr, -20 * Math.log10(Math.max(1e-4, lGain)));
      }
    }
    grDb = gr;
  }
}

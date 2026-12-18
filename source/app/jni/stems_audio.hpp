// Rabbit Punch stem splitter: WAV I/O and resampling.
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>
namespace stems {
constexpr int DM_RATE = 44100, OUT_RATE = 48000;
/* ---------- WAV I/O (16-bit PCM, any rate, 1 or 2 channels) ---------- */
inline uint32_t rd32(const uint8_t* p) { return p[0] | p[1] << 8 | p[2] << 16 | (uint32_t)p[3] << 24; }
inline uint16_t rd16(const uint8_t* p) { return p[0] | p[1] << 8; }

inline bool readWav(const std::string& path, std::vector<float>& L, std::vector<float>& R, int& rate, std::string& err) {
  FILE* f = std::fopen(path.c_str(), "rb");
  if (!f) { err = "Can't open the clip"; return false; }
  std::vector<uint8_t> b;
  std::fseek(f, 0, SEEK_END); long n = std::ftell(f); std::fseek(f, 0, SEEK_SET);
  if (n > 0) { b.resize(n); if (std::fread(b.data(), 1, n, f) != (size_t)n) b.clear(); }
  std::fclose(f);
  if (b.size() < 44 || std::memcmp(b.data(), "RIFF", 4) || std::memcmp(b.data() + 8, "WAVE", 4)) { err = "Not a WAV file"; return false; }
  int ch = 0, bits = 0; rate = 0;
  size_t p = 12;
  while (p + 8 <= b.size()) {
    uint32_t len = rd32(&b[p + 4]);
    if (!std::memcmp(&b[p], "fmt ", 4) && p + 24 <= b.size()) { ch = rd16(&b[p + 10]); rate = rd32(&b[p + 12]); bits = rd16(&b[p + 22]); }
    else if (!std::memcmp(&b[p], "data", 4)) {
      if (bits != 16 || ch < 1 || ch > 2 || rate <= 0) { err = "Only 16-bit WAV clips can be split"; return false; }
      size_t avail = std::min<size_t>(len, b.size() - p - 8), frames = avail / (2 * ch);
      L.resize(frames); R.resize(frames);
      const uint8_t* d = &b[p + 8];
      for (size_t i = 0; i < frames; ++i) {
        float l = (int16_t)rd16(d + i * 2 * ch) / 32768.f;
        L[i] = l; R[i] = ch == 2 ? (int16_t)rd16(d + i * 4 + 2) / 32768.f : l;
      }
      return true;
    }
    p += 8 + len + (len & 1);
  }
  err = "The WAV has no audio data"; return false;
}

inline bool writeWav(const std::string& path, const std::vector<float>& L, const std::vector<float>& R, int rate) {
  FILE* f = std::fopen(path.c_str(), "wb");
  if (!f) return false;
  uint32_t n = (uint32_t)L.size(), data = n * 4;
  uint8_t h[44];
  auto w32 = [&](int o, uint32_t v) { for (int i = 0; i < 4; i++) h[o + i] = (uint8_t)(v >> (8 * i)); };
  auto w16 = [&](int o, uint16_t v) { h[o] = (uint8_t)v; h[o + 1] = (uint8_t)(v >> 8); };
  std::memcpy(h, "RIFF", 4); w32(4, 36 + data); std::memcpy(h + 8, "WAVEfmt ", 8); w32(16, 16); w16(20, 1); w16(22, 2);
  w32(24, rate); w32(28, rate * 4); w16(32, 4); w16(34, 16); std::memcpy(h + 36, "data", 4); w32(40, data);
  bool ok = std::fwrite(h, 1, 44, f) == 44;
  std::vector<int16_t> buf(8192);
  for (uint32_t i = 0; ok && i < n; i += 4096) {
    uint32_t m = std::min<uint32_t>(4096, n - i);
    for (uint32_t k = 0; k < m; ++k) {
      buf[2 * k] = (int16_t)std::lrint(std::max(-1.f, std::min(1.f, L[i + k])) * 32767.f);
      buf[2 * k + 1] = (int16_t)std::lrint(std::max(-1.f, std::min(1.f, R[i + k])) * 32767.f);
    }
    ok = std::fwrite(buf.data(), 4, m, f) == m;
  }
  return std::fclose(f) == 0 && ok;
}

/* ---------- windowed-sinc resampler (table-driven) ---------- */
inline std::vector<float> resample(const std::vector<float>& in, int from, int to) {
  if (from == to || in.empty()) return in;
  const double ratio = (double)to / from, scale = std::min(1.0, ratio), cutoff = 0.97 * scale;
  const int half = 32;
  const double width = half / scale;
  const int RES = 512, TN = (int)std::ceil(width * RES) + 2;
  std::vector<float> tab(TN);
  for (int k = 0; k < TN; ++k) {
    double d = (double)k / RES, x = d * cutoff, u = d / width;
    double sinc = x < 1e-9 ? 1.0 : std::sin(M_PI * x) / (M_PI * x);
    tab[k] = u >= 1 ? 0.f : (float)(sinc * (0.42 + 0.5 * std::cos(M_PI * u) + 0.08 * std::cos(2 * M_PI * u)));
  }
  const size_t outN = (size_t)std::llround(in.size() * ratio);
  std::vector<float> out(outN);
  const long W = (long)std::ceil(width), n = (long)in.size();
  for (size_t j = 0; j < outN; ++j) {
    double t = j / ratio; long c = (long)t;
    float acc = 0, ws = 0;
    for (long i = std::max(0L, c - W); i <= std::min(n - 1, c + W + 1); ++i) {
      double d = std::fabs(t - i) * RES; int k = (int)d; if (k + 1 >= TN) continue;
      float f = (float)(d - k), kv = tab[k] + (tab[k + 1] - tab[k]) * f;
      acc += in[i] * kv; ws += kv;
    }
    out[j] = ws != 0 ? acc / ws : 0.f;
  }
  return out;
}

}

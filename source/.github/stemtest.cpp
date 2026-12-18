// CI check for the stem splitter: synthetic mix -> stems, timing, and sanity numbers.
#include "../app/jni/stems_audio.hpp"
#include <chrono>
#include <cstdio>
#include <random>
#include <string>
#include <vector>
namespace stems { std::string run(const std::string&, const std::string&, const std::string&, int, std::vector<std::string>&); }
int main(int argc, char** argv) {
  const std::string model = argv[1]; const int threads = argc > 2 ? atoi(argv[2]) : 2; const double sec = argc > 3 ? atof(argv[3]) : 12;
  const int R = 48000, N = (int)(sec * R);
  std::vector<float> L(N), Rr(N), bass(N);
  std::mt19937 rng(1); std::normal_distribution<float> nz(0, 1);
  for (int i = 0; i < N; ++i) {
    double t = (double)i / R, beat = std::fmod(t, 0.5);
    float kick = beat < 0.15 ? 0.6f * std::exp(-beat * 30) * std::sin(2 * M_PI * (50 + 120 * std::exp(-beat * 40)) * beat) : 0;
    double h = std::fmod(t + 0.25, 0.5); float hat = h < 0.04 ? 0.15f * std::exp(-h * 120) * nz(rng) : 0;
    bass[i] = 0.25f * std::sin(2 * M_PI * 55 * t);
    float voice = 0.18f * std::sin(2 * M_PI * (220 + 6 * std::sin(2 * M_PI * 5 * t)) * t) * (0.6 + 0.4 * std::sin(2 * M_PI * 0.5 * t));
    L[i] = kick + hat + bass[i] + voice; Rr[i] = kick + hat * 0.8f + bass[i] + voice;
  }
  stems::writeWav("/tmp/mix.wav", L, Rr, R);
  std::vector<std::string> out;
  auto t0 = std::chrono::steady_clock::now();
  std::string err = stems::run(model, "/tmp/mix.wav", "/tmp/mix", threads, out);
  double s = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
  if (!err.empty()) { printf("ERROR %s\n", err.c_str()); return 1; }
  printf("threads=%d clip=%.1fs took %.1fs (%.2fx realtime)\n", threads, sec, s, s / sec);
  std::vector<float> sumL(N, 0); double eB = 0, eBb = 0;
  for (auto& f : out) {
    std::vector<float> a, b; int r; std::string e; stems::readWav(f, a, b, r, e);
    double en = 0; for (size_t i = 0; i < a.size() && i < (size_t)N; ++i) { sumL[i] += a[i]; en += a[i] * a[i]; }
    printf("  %s rate=%d frames=%zu rms=%.4f\n", f.c_str(), r, a.size(), std::sqrt(en / a.size()));
    if (f.find("-bass.wav") != std::string::npos) for (int i = R; i < N - R; ++i) { eB += (a[i] - bass[i]) * (a[i] - bass[i]); eBb += bass[i] * bass[i]; }
  }
  double es = 0, em = 0; for (int i = R; i < N - R; ++i) { es += (sumL[i] - L[i]) * (sumL[i] - L[i]); em += L[i] * L[i]; }
  printf("stems sum vs mix SNR %.1f dB; bass stem vs true bass SNR %.1f dB\n", 10 * log10(em / es), 10 * log10(eBb / eB));
  return 0;
}

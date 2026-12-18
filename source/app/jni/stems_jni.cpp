// Rabbit Punch: on-device stem splitting with demucs.cpp (MIT, github.com/sevagh/demucs.cpp),
// running Meta's Hybrid Transformer Demucs v4 weights (MIT).
// Input: a 16-bit PCM WAV clip. Output: one 16-bit stereo 48 kHz WAV per stem.
#include "model.hpp"
#include "stems_audio.hpp"
#include <Eigen/Dense>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>
#ifndef STEMS_NO_JNI
#include <jni.h>
#endif

namespace stems {

/* ---------- separation ---------- */
struct Cancelled {};
std::unique_ptr<demucscpp::demucs_model> gModel;
std::string gModelPath;
std::mutex gModelM;
std::atomic<bool> gCancel{false};
std::atomic<float> gProgress{0};
std::mutex gStatusM;
std::string gStatus;

void status(const std::string& s) { std::lock_guard<std::mutex> l(gStatusM); gStatus = s; }

bool load(const std::string& path, std::string& err) {
  std::lock_guard<std::mutex> l(gModelM);
  if (gModel && gModelPath == path) return true;
  gModel.reset();
  std::unique_ptr<demucscpp::demucs_model> m(new demucscpp::demucs_model());
  if (!demucscpp::load_demucs_model(path, m.get())) { err = "The stem model file didn't load (re-download it)"; return false; }
  gModel = std::move(m); gModelPath = path;
  return true;
}

// Splits mix (2 x N at 44.1 kHz) into pieces short enough for one Demucs pass each,
// runs them on `threads` workers and overlap-adds the results.
Eigen::Tensor3dXf separate(const Eigen::MatrixXf& mix, int threads) {
  const auto& model = *gModel;
  const int N = (int)mix.cols(), S = model.is_4sources ? 4 : 6;
  const int OV = (int)(DM_RATE * 0.75), CORE = (int)(DM_RATE * 6.0);
  struct Piece { int a, b; };                   // padded range
  std::vector<Piece> pieces;
  for (int s = 0; s < N; s += CORE) pieces.push_back({std::max(0, s - OV), std::min(N, s + CORE + OV)});
  const int P = (int)pieces.size();
  threads = std::max(1, std::min(threads, P));

  Eigen::Tensor3dXf out(S, 2, N); out.setZero();
  std::vector<float> wsum(N, 0.f);
  std::vector<float> prog(P, 0.f);
  std::mutex outM;
  std::atomic<int> next{0};
  std::atomic<bool> failed{false}, cancelled{false};
  std::string failMsg;

  auto report = [&]() {
    float t = 0; for (float p : prog) t += p;
    gProgress = t / P;
  };
  auto worker = [&]() {
    for (;;) {
      int i = next++;
      if (i >= P || failed || cancelled) return;
      const Piece pc = pieces[i];
      Eigen::MatrixXf seg = mix.block(0, pc.a, 2, pc.b - pc.a);
      try {
        demucscpp::ProgressCallback cb = [&, i](float p, const std::string&) {
          if (gCancel) throw Cancelled();
          prog[i] = std::min(1.f, std::max(0.f, p)) * 0.99f;
          report();
        };
        Eigen::Tensor3dXf r = demucscpp::demucs_inference(model, seg, cb);
        const int len = pc.b - pc.a;
        std::lock_guard<std::mutex> l(outM);
        for (int j = 0; j < len; ++j) {
          // trapezoid weight: fade over the overlap on interior edges only
          float w = 1.f;
          if (pc.a > 0) w = std::min(w, (j + 1.f) / (2.f * OV));
          if (pc.b < N) w = std::min(w, (len - j) / (2.f * OV));
          const int g = pc.a + j;
          for (int s = 0; s < S; ++s) for (int c = 0; c < 2; ++c) out(s, c, g) += r(s, c, j) * w;
          wsum[g] += w;
        }
        prog[i] = 1.f; report();
      } catch (const Cancelled&) { cancelled = true; return; }
      catch (const std::exception& e) { if (!failed.exchange(true)) failMsg = e.what(); return; }
      catch (...) { if (!failed.exchange(true)) failMsg = "Unknown error in the model"; return; }
    }
  };
  std::vector<std::thread> pool;
  for (int t = 0; t < threads; ++t) pool.emplace_back(worker);
  for (auto& t : pool) t.join();
  if (cancelled) throw Cancelled();
  if (failed) throw std::runtime_error(failMsg);
  for (int g = 0; g < N; ++g) if (wsum[g] > 0) for (int s = 0; s < S; ++s) for (int c = 0; c < 2; ++c) out(s, c, g) /= wsum[g];
  return out;
}

static const char* NAMES[6] = {"drums", "bass", "other", "vocals", "guitar", "piano"};

// Returns "" on success (names in `outNames`), else an error message. "cancelled" if cancelled.
std::string run(const std::string& model, const std::string& in, const std::string& outBase, int threads, std::vector<std::string>& outNames) {
  gCancel = false; gProgress = 0;
  std::string err;
  status("Loading the model");
  if (!load(model, err)) return err;
  std::vector<float> L, R; int rate = 0;
  status("Reading the clip");
  if (!readWav(in, L, R, rate, err)) return err;
  if (L.size() < (size_t)rate / 2) return "That clip is too short to split";
  status("Preparing");
  std::vector<float> L4 = resample(L, rate, DM_RATE), R4 = resample(R, rate, DM_RATE);
  const int N = (int)L4.size();
  Eigen::MatrixXf mix(2, N);
  for (int i = 0; i < N; ++i) { mix(0, i) = L4[i]; mix(1, i) = R4[i]; }
  L.clear(); R.clear(); L.shrink_to_fit(); R.shrink_to_fit();
  Eigen::Tensor3dXf res;
  status("Splitting");
  try { res = separate(mix, threads); }
  catch (const Cancelled&) { return "cancelled"; }
  catch (const std::exception& e) { return std::string("The split failed: ") + e.what(); }
  const int S = (int)res.dimension(0);
  status("Saving stems");
  for (int s = 0; s < S; ++s) {
    std::vector<float> a(N), b(N);
    for (int i = 0; i < N; ++i) { a[i] = res(s, 0, i); b[i] = res(s, 1, i); }
    std::vector<float> a8 = resample(a, DM_RATE, OUT_RATE), b8 = resample(b, DM_RATE, OUT_RATE);
    std::string path = outBase + "-" + NAMES[s] + ".wav";
    if (!writeWav(path, a8, b8, OUT_RATE)) return "Couldn't save the " + std::string(NAMES[s]) + " stem";
    outNames.push_back(path);
  }
  gProgress = 1; status("Done");
  return "";
}

} // namespace stems

#ifndef STEMS_NO_JNI
#define FN(name) Java_com_danoy_eppocket_Stems_##name
static std::string jstr(JNIEnv* env, jstring s) {
  if (!s) return "";
  const char* c = env->GetStringUTFChars(s, nullptr); std::string r = c ? c : "";
  if (c) env->ReleaseStringUTFChars(s, c); return r;
}
extern "C" {
// Returns a JSON object: {"ok":true,"files":[...]} or {"ok":false,"error":"..."}
JNIEXPORT jstring JNICALL FN(nRun)(JNIEnv* env, jclass, jstring model, jstring in, jstring outBase, jint threads) {
  std::vector<std::string> names;
  std::string err = stems::run(jstr(env, model), jstr(env, in), jstr(env, outBase), threads, names);
  auto esc = [](const std::string& s) { std::string o; for (char c : s) { if (c == '"' || c == '\\') o += '\\'; if ((unsigned char)c >= 0x20) o += c; } return o; };
  std::string o;
  if (err.empty()) { o = "{\"ok\":true,\"files\":["; for (size_t i = 0; i < names.size(); ++i) o += (i ? ",\"" : "\"") + esc(names[i]) + "\""; o += "]}"; }
  else o = "{\"ok\":false,\"error\":\"" + esc(err) + "\"}";
  return env->NewStringUTF(o.c_str());
}
JNIEXPORT void JNICALL FN(nCancel)(JNIEnv*, jclass) { stems::gCancel = true; }
JNIEXPORT jfloat JNICALL FN(nProgress)(JNIEnv*, jclass) { return stems::gProgress.load(); }
JNIEXPORT jstring JNICALL FN(nStatus)(JNIEnv* env, jclass) { std::lock_guard<std::mutex> l(stems::gStatusM); return env->NewStringUTF(stems::gStatus.c_str()); }
JNIEXPORT void JNICALL FN(nUnload)(JNIEnv*, jclass) { std::lock_guard<std::mutex> l(stems::gModelM); stems::gModel.reset(); stems::gModelPath.clear(); }
}
#endif

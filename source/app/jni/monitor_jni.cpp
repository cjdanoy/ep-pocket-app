// EP Pocket monitor mode: K.O. II USB audio in -> chosen output, low latency via AAudio.
// Optionally records the incoming audio to a 16-bit stereo WAV clip.
#include <aaudio/AAudio.h>
#include <jni.h>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace {

// Single-producer single-consumer ring of stereo float frames.
struct Ring {
  std::vector<float> d; size_t cap = 0;
  std::atomic<size_t> w{0}, r{0};
  void init(size_t frames) { cap = frames; d.assign(frames * 2, 0.f); w = 0; r = 0; }
  size_t fill() const { return w.load(std::memory_order_acquire) - r.load(std::memory_order_acquire); }
  size_t push(const float* s, size_t n) {
    size_t W = w.load(std::memory_order_relaxed), R = r.load(std::memory_order_acquire), room = cap - (W - R);
    if (n > room) n = room;
    for (size_t i = 0; i < n; ++i) { size_t k = ((W + i) % cap) * 2; d[k] = s[2 * i]; d[k + 1] = s[2 * i + 1]; }
    w.store(W + n, std::memory_order_release); return n;
  }
  const float* at(size_t idx) const { return &d[(idx % cap) * 2]; }
};

AAudioStream* gIn = nullptr; AAudioStream* gOut = nullptr;
std::mutex gM;               // guards start/stop/state against each other
Ring gMon, gRec;
std::atomic<bool> gRunning{false}, gDisconnected{false}, gMute{false};
std::atomic<int> gInCh{2}, gInRate{48000}, gOutRate{48000};
std::atomic<long long> gUnder{0}, gDrop{0};
std::atomic<int> gPeak{0};
std::atomic<int> gTarget{0};           // target ring fill in frames
double gFrac = 0;                      // output-side fractional read position
std::vector<float> gTmp;

// recording
std::atomic<bool> gRecOn{false};
std::thread gRecThread;
std::string gRecPath;
std::atomic<long long> gRecFrames{0};

aaudio_data_callback_result_t inCb(AAudioStream*, void*, void* data, int32_t n) {
  const float* s = (const float*)data; int ch = gInCh;
  if ((int)gTmp.size() < n * 2) return AAUDIO_CALLBACK_RESULT_CONTINUE;   // sized at start; never allocate here
  float pk = 0;
  for (int i = 0; i < n; ++i) {
    float l = s[i * ch], r = ch > 1 ? s[i * ch + 1] : l;
    gTmp[2 * i] = l; gTmp[2 * i + 1] = r;
    float a = std::fabs(l) > std::fabs(r) ? std::fabs(l) : std::fabs(r); if (a > pk) pk = a;
  }
  int p = (int)(pk * 32767); if (p > gPeak) gPeak = p;
  size_t pushed = gMon.push(gTmp.data(), n);
  if (pushed < (size_t)n) gDrop += n - pushed;
  if (gRecOn) gRec.push(gTmp.data(), n);
  return AAUDIO_CALLBACK_RESULT_CONTINUE;
}

aaudio_data_callback_result_t outCb(AAudioStream*, void*, void* data, int32_t n) {
  float* o = (float*)data;
  const double step = (double)gInRate / gOutRate;
  size_t R = gMon.r.load(std::memory_order_relaxed), avail = gMon.w.load(std::memory_order_acquire) - R;
  // Keep latency bounded: if far ahead, jump forward to the target fill.
  size_t tgt = (size_t)gTarget;
  if (avail > tgt * 3 + (size_t)n * 2) { size_t skip = avail - tgt; R += skip; avail -= skip; gDrop += skip; }
  const bool mute = gMute;
  for (int i = 0; i < n; ++i) {
    size_t i0 = (size_t)gFrac;
    if (i0 + 1 >= avail) {             // underrun: hold silence until more arrives
      for (; i < n; ++i) { o[2 * i] = 0; o[2 * i + 1] = 0; }
      gUnder++; break;
    }
    float f = (float)(gFrac - i0);
    const float* a = gMon.at(R + i0); const float* b = gMon.at(R + i0 + 1);
    o[2 * i] = mute ? 0 : a[0] + (b[0] - a[0]) * f;
    o[2 * i + 1] = mute ? 0 : a[1] + (b[1] - a[1]) * f;
    gFrac += step;
  }
  size_t adv = (size_t)gFrac; gFrac -= adv;
  gMon.r.store(R + adv, std::memory_order_release);
  return AAUDIO_CALLBACK_RESULT_CONTINUE;
}

void errCb(AAudioStream*, void*, aaudio_result_t e) { if (e == AAUDIO_ERROR_DISCONNECTED) gDisconnected = true; }

AAudioStream* open(aaudio_direction_t dir, int device, int rate, int ch, std::string& err) {
  for (int attempt = 0; attempt < 2; ++attempt) {
    AAudioStreamBuilder* b = nullptr;
    if (AAudio_createStreamBuilder(&b) != AAUDIO_OK) { err = "AAudio isn't available"; return nullptr; }
    AAudioStreamBuilder_setDirection(b, dir);
    if (device > 0) AAudioStreamBuilder_setDeviceId(b, device);
    AAudioStreamBuilder_setFormat(b, AAUDIO_FORMAT_PCM_FLOAT);
    AAudioStreamBuilder_setChannelCount(b, ch);
    if (rate > 0) AAudioStreamBuilder_setSampleRate(b, rate);
    AAudioStreamBuilder_setPerformanceMode(b, AAUDIO_PERFORMANCE_MODE_LOW_LATENCY);
    AAudioStreamBuilder_setSharingMode(b, attempt == 0 ? AAUDIO_SHARING_MODE_EXCLUSIVE : AAUDIO_SHARING_MODE_SHARED);
    if (dir == AAUDIO_DIRECTION_INPUT) { if (__builtin_available(android 28, *)) { AAudioStreamBuilder_setInputPreset(b, AAUDIO_INPUT_PRESET_UNPROCESSED); } }
    AAudioStreamBuilder_setDataCallback(b, dir == AAUDIO_DIRECTION_INPUT ? inCb : outCb, nullptr);
    AAudioStreamBuilder_setErrorCallback(b, errCb, nullptr);
    AAudioStream* s = nullptr;
    aaudio_result_t r = AAudioStreamBuilder_openStream(b, &s);
    AAudioStreamBuilder_delete(b);
    if (r == AAUDIO_OK) return s;
    err = AAudio_convertResultToText(r);
  }
  return nullptr;
}

void closeAll() {
  gRunning = false;
  if (gIn) { AAudioStream_requestStop(gIn); AAudioStream_close(gIn); gIn = nullptr; }
  if (gOut) { AAudioStream_requestStop(gOut); AAudioStream_close(gOut); gOut = nullptr; }
}

void recLoop(std::string path) {
  FILE* f = std::fopen(path.c_str(), "wb");
  if (!f) { gRecOn = false; return; }
  uint8_t h[44] = {0}; std::fwrite(h, 1, 44, f);
  std::vector<int16_t> buf; long long frames = 0;
  auto drain = [&]() {
    size_t R = gRec.r.load(), n = gRec.w.load() - R;
    if (!n) return;
    buf.resize(n * 2);
    for (size_t i = 0; i < n; ++i) {
      const float* s = gRec.at(R + i);
      for (int c = 0; c < 2; ++c) { float x = s[c] > 1 ? 1 : s[c] < -1 ? -1 : s[c]; buf[2 * i + c] = (int16_t)std::lrint(x * 32767); }
    }
    gRec.r.store(R + n);
    std::fwrite(buf.data(), 4, n, f); frames += n; gRecFrames = frames;
  };
  while (gRecOn) { drain(); std::this_thread::sleep_for(std::chrono::milliseconds(40)); }
  drain();
  uint32_t data = (uint32_t)(frames * 4), rate = (uint32_t)gInRate.load();
  auto w32 = [&](int o, uint32_t v) { for (int i = 0; i < 4; i++) h[o + i] = (uint8_t)(v >> (8 * i)); };
  auto w16 = [&](int o, uint16_t v) { h[o] = (uint8_t)v; h[o + 1] = (uint8_t)(v >> 8); };
  std::memcpy(h, "RIFF", 4); w32(4, 36 + data); std::memcpy(h + 8, "WAVEfmt ", 8); w32(16, 16); w16(20, 1); w16(22, 2);
  w32(24, rate); w32(28, rate * 4); w16(32, 4); w16(34, 16); std::memcpy(h + 36, "data", 4); w32(40, data);
  std::fseek(f, 0, SEEK_SET); std::fwrite(h, 1, 44, f); std::fclose(f);
}

std::string jstr(JNIEnv* env, jstring s) {
  if (!s) return "";
  const char* c = env->GetStringUTFChars(s, nullptr); std::string r = c ? c : "";
  if (c) env->ReleaseStringUTFChars(s, c); return r;
}
} // namespace

#define FN(name) Java_com_danoy_eppocket_Monitor_##name
extern "C" {

// Returns "" or an error message.
JNIEXPORT jstring JNICALL FN(nStart)(JNIEnv* env, jclass, jint inDev, jint outDev) {
  std::lock_guard<std::mutex> lk(gM);
  closeAll();
  gDisconnected = false; gUnder = 0; gDrop = 0; gPeak = 0; gFrac = 0;
  std::string err;
  gIn = open(AAUDIO_DIRECTION_INPUT, inDev, 48000, 2, err);
  if (!gIn) gIn = open(AAUDIO_DIRECTION_INPUT, inDev, 48000, 1, err);
  if (!gIn) return env->NewStringUTF(("Couldn't open the K.O. II input: " + err).c_str());
  gInCh = AAudioStream_getChannelCount(gIn); gInRate = AAudioStream_getSampleRate(gIn);
  gOut = open(AAUDIO_DIRECTION_OUTPUT, outDev, gInRate, 2, err);
  if (!gOut) { closeAll(); return env->NewStringUTF(("Couldn't open the output: " + err).c_str()); }
  gOutRate = AAudioStream_getSampleRate(gOut);
  int burst = AAudioStream_getFramesPerBurst(gOut);
  AAudioStream_setBufferSizeInFrames(gOut, burst * 2);
  int inBurst = AAudioStream_getFramesPerBurst(gIn);
  gTarget = std::max(inBurst, burst) * 2;
  gMon.init(gInRate / 2);                      // 0.5 s headroom
  gRec.init(gInRate * 2);                      // 2 s for the writer thread
  gTmp.assign(std::max(8192, AAudioStream_getBufferCapacityInFrames(gIn)) * 2, 0.f);
  gRunning = true;
  if (AAudioStream_requestStart(gIn) != AAUDIO_OK || AAudioStream_requestStart(gOut) != AAUDIO_OK) { closeAll(); return env->NewStringUTF("Couldn't start audio"); }
  return env->NewStringUTF("");
}

JNIEXPORT void JNICALL FN(nStop)(JNIEnv*, jclass) {
  std::lock_guard<std::mutex> lk(gM);
  if (gRecOn) { gRecOn = false; if (gRecThread.joinable()) gRecThread.join(); }
  closeAll();
}

JNIEXPORT void JNICALL FN(nMute)(JNIEnv*, jclass, jboolean m) { gMute = m; }

JNIEXPORT jboolean JNICALL FN(nRecStart)(JNIEnv* env, jclass, jstring path) {
  std::lock_guard<std::mutex> lk(gM);
  if (!gRunning || gRecOn) return JNI_FALSE;
  if (gRecThread.joinable()) gRecThread.join();
  gRec.r.store(gRec.w.load());
  gRecFrames = 0; gRecPath = jstr(env, path); gRecOn = true;
  gRecThread = std::thread(recLoop, gRecPath);
  return JNI_TRUE;
}

// Returns the frames recorded (0 = nothing).
JNIEXPORT jlong JNICALL FN(nRecStop)(JNIEnv*, jclass) {
  std::lock_guard<std::mutex> lk(gM);
  if (!gRecOn) return 0;
  gRecOn = false; if (gRecThread.joinable()) gRecThread.join();
  return gRecFrames.load();
}

// {"on":..,"inRate":..,"outRate":..,"inCh":..,"latencyMs":..,"peak":..,"under":..,"drop":..,"disc":..,"rec":..,"recSec":..}
JNIEXPORT jstring JNICALL FN(nState)(JNIEnv* env, jclass) {
  std::lock_guard<std::mutex> lk(gM);
  double lat = 0;
  if (gIn && gOut) {
    int inBuf = AAudioStream_getBufferSizeInFrames(gIn), outBuf = AAudioStream_getBufferSizeInFrames(gOut);
    lat = 1000.0 * ((double)inBuf / gInRate + (double)gMon.fill() / gInRate + (double)outBuf / gOutRate);
  }
  char b[400];
  std::snprintf(b, sizeof b, "{\"on\":%s,\"inRate\":%d,\"outRate\":%d,\"inCh\":%d,\"latencyMs\":%.1f,\"peak\":%d,\"under\":%lld,\"drop\":%lld,\"disc\":%s,\"rec\":%s,\"recSec\":%.1f}",
    gRunning ? "true" : "false", gInRate.load(), gOutRate.load(), gInCh.load(), lat, gPeak.exchange(0), gUnder.load(), gDrop.load(),
    gDisconnected ? "true" : "false", gRecOn ? "true" : "false", (double)gRecFrames / gInRate);
  return env->NewStringUTF(b);
}
}

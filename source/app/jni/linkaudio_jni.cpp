// EP Pocket: receive Ableton Link Audio and hand it to Java as interleaved stereo int16.
// Uses Ableton Link (GPLv2+, https://github.com/Ableton/link).
#include <ableton/LinkAudio.hpp>
#include <jni.h>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdio>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

namespace {
std::mutex gApi;                       // guards gLink / gSources
std::unique_ptr<ableton::LinkAudio> gLink;
constexpr int SLOTS = 4;
std::unique_ptr<ableton::LinkAudioSource> gSources[SLOTS];

// One ring of stereo frames per input slot, written on Link's thread, read by the Java mixer thread.
constexpr size_t RING = 48000 * 2 * 2; // ~2 s of stereo at 48 kHz
struct Ring {
  std::vector<int16_t> d = std::vector<int16_t>(RING);
  size_t w = 0, r = 0, fill = 0;
  std::mutex m;
  std::atomic<int> rate{0};
};
Ring gRings[SLOTS];
std::condition_variable gRingCv;
std::mutex gCvM;
std::atomic<double> gTempo{0};

void push(int slot, const int16_t* s, size_t frames, size_t ch, int rate) {
  Ring& g = gRings[slot];
  {
    std::lock_guard<std::mutex> l(g.m);
    if (rate != g.rate.load()) { g.w = g.r = g.fill = 0; g.rate = rate; }
    for (size_t i = 0; i < frames; ++i) {
      int16_t L = s[i * ch], R = ch > 1 ? s[i * ch + 1] : L;
      if (g.fill + 2 > RING) { g.r = (g.r + 2) % RING; g.fill -= 2; }
      g.d[g.w] = L; g.d[(g.w + 1) % RING] = R;
      g.w = (g.w + 2) % RING; g.fill += 2;
    }
  }
  gRingCv.notify_one();
}
void clearRing(int slot) { Ring& g = gRings[slot]; std::lock_guard<std::mutex> l(g.m); g.w = g.r = g.fill = 0; }

std::string esc(const std::string& s) {
  std::string o;
  for (unsigned char c : s) {
    if (c == '"' || c == '\\') { o += '\\'; o += (char)c; }
    else if (c < 0x20) { char b[8]; std::snprintf(b, sizeof b, "\\u%04x", c); o += b; }
    else o += (char)c;
  }
  return o;
}
std::string hex(const std::array<std::uint8_t, 8>& a) {
  static const char* d = "0123456789abcdef";
  std::string o;
  for (auto b : a) { o += d[b >> 4]; o += d[b & 15]; }
  return o;
}
} // namespace

#define FN(name) Java_com_danoy_eppocket_LinkAudioBridge_##name

extern "C" {

JNIEXPORT jboolean JNICALL FN(nStart)(JNIEnv* env, jclass, jstring jname) {
  std::lock_guard<std::mutex> l(gApi);
  if (gLink) return JNI_TRUE;
  const char* c = env->GetStringUTFChars(jname, nullptr);
  std::string name = c ? c : "EP Pocket";
  if (c) env->ReleaseStringUTFChars(jname, c);
  try {
    gLink.reset(new ableton::LinkAudio(120.0, name));
    gLink->enable(true);
    gLink->enableLinkAudio(true);
    gLink->enableStartStopSync(true);
  } catch (...) { gLink.reset(); return JNI_FALSE; }
  return JNI_TRUE;
}

JNIEXPORT void JNICALL FN(nStop)(JNIEnv*, jclass) {
  std::lock_guard<std::mutex> l(gApi);
  for (auto& src : gSources) src.reset();
  if (gLink) { gLink->enableLinkAudio(false); gLink->enable(false); }
  gLink.reset();
  for (int i = 0; i < SLOTS; ++i) { clearRing(i); gRings[i].rate = 0; }
  gRingCv.notify_all();
}

JNIEXPORT jstring JNICALL FN(nChannels)(JNIEnv* env, jclass) {
  std::lock_guard<std::mutex> l(gApi);
  std::string o = "[";
  if (gLink) {
    bool first = true;
    for (const auto& c : gLink->channels()) {
      if (!first) o += ",";
      first = false;
      o += "{\"id\":\"" + hex(c.id) + "\",\"name\":\"" + esc(c.name) + "\",\"peer\":\"" + esc(c.peerName) + "\"}";
    }
  }
  o += "]";
  return env->NewStringUTF(o.c_str());
}

JNIEXPORT jint JNICALL FN(nPeers)(JNIEnv*, jclass) {
  std::lock_guard<std::mutex> l(gApi);
  return gLink ? (jint)gLink->numPeers() : -1;
}

JNIEXPORT jboolean JNICALL FN(nListen)(JNIEnv* env, jclass, jint slot, jstring jid) {
  if (slot < 0 || slot >= SLOTS) return JNI_FALSE;
  std::lock_guard<std::mutex> l(gApi);
  gSources[slot].reset();
  clearRing(slot);
  if (!gLink || !jid) return JNI_FALSE;
  const char* c = env->GetStringUTFChars(jid, nullptr);
  std::string s = c ? c : "";
  if (c) env->ReleaseStringUTFChars(jid, c);
  if (s.size() != 16) return JNI_FALSE;
  ableton::ChannelId id{};
  for (size_t i = 0; i < 8; ++i) {
    unsigned v = 0;
    if (std::sscanf(s.c_str() + i * 2, "%2x", &v) != 1) return JNI_FALSE;
    id[i] = (std::uint8_t)v;
  }
  try {
    const int sl = slot;
    gSources[slot].reset(new ableton::LinkAudioSource(*gLink, id, [sl](ableton::LinkAudioSource::BufferHandle b) {
      if (!b.samples || b.info.numChannels == 0) return;
      gTempo = b.info.tempo;
      push(sl, b.samples, b.info.numFrames, b.info.numChannels, (int)b.info.sampleRate);
    }));
  } catch (...) { gSources[slot].reset(); return JNI_FALSE; }
  return JNI_TRUE;
}

// Wait up to ms for any slot to have audio.
JNIEXPORT void JNICALL FN(nWait)(JNIEnv*, jclass, jint ms) {
  std::unique_lock<std::mutex> l(gCvM);
  gRingCv.wait_for(l, std::chrono::milliseconds(ms));
}
// Copy up to out.length/2 stereo frames from a slot, without waiting. Returns frames copied.
JNIEXPORT jint JNICALL FN(nRead)(JNIEnv* env, jclass, jint slot, jshortArray out) {
  if (slot < 0 || slot >= SLOTS) return 0;
  jsize cap = env->GetArrayLength(out) & ~1;
  std::vector<int16_t> tmp;
  {
    Ring& g = gRings[slot];
    std::lock_guard<std::mutex> l(g.m);
    size_t n = std::min<size_t>(g.fill, (size_t)cap);
    tmp.resize(n);
    for (size_t i = 0; i < n; ++i) tmp[i] = g.d[(g.r + i) % RING];
    g.r = (g.r + n) % RING; g.fill -= n;
  }
  if (!tmp.empty()) env->SetShortArrayRegion(out, 0, (jsize)tmp.size(), tmp.data());
  return (jint)(tmp.size() / 2);
}

JNIEXPORT jint JNICALL FN(nRate)(JNIEnv*, jclass, jint slot) { return slot >= 0 && slot < SLOTS ? gRings[slot].rate.load() : 0; }
JNIEXPORT jdouble JNICALL FN(nTempo)(JNIEnv*, jclass) { return gTempo.load(); }
JNIEXPORT jint JNICALL FN(nBuffered)(JNIEnv*, jclass, jint slot) { if (slot < 0 || slot >= SLOTS) return 0; std::lock_guard<std::mutex> l(gRings[slot].m); return (jint)(gRings[slot].fill / 2); }

// ---- tempo / beat / transport for driving the EP's MIDI clock ----
// [tempo, beatNow, playing, beatAtStartTime, peers, phaseNow]
JNIEXPORT jdoubleArray JNICALL FN(nClock)(JNIEnv* env, jclass, jdouble q) {
  double v[6] = {0, 0, 0, 0, -1, 0};
  {
    std::lock_guard<std::mutex> l(gApi);
    if (gLink) {
      auto now = gLink->clock().micros();
      auto st = gLink->captureAppSessionState();
      v[0] = st.tempo(); v[1] = st.beatAtTime(now, q); v[2] = st.isPlaying() ? 1 : 0;
      v[3] = st.beatAtTime(st.timeForIsPlaying(), q); v[4] = (double)gLink->numPeers(); v[5] = st.phaseAtTime(now, q);
    }
  }
  jdoubleArray a = env->NewDoubleArray(6);
  env->SetDoubleArrayRegion(a, 0, 6, v);
  return a;
}
JNIEXPORT void JNICALL FN(nSetTempo)(JNIEnv*, jclass, jdouble bpm) {
  std::lock_guard<std::mutex> l(gApi);
  if (!gLink) return;
  auto st = gLink->captureAppSessionState(); st.setTempo(bpm, gLink->clock().micros()); gLink->commitAppSessionState(st);
}
JNIEXPORT void JNICALL FN(nPlay)(JNIEnv*, jclass, jboolean play, jdouble q) {
  std::lock_guard<std::mutex> l(gApi);
  if (!gLink) return;
  auto st = gLink->captureAppSessionState();
  if (play) st.setIsPlayingAndRequestBeatAtTime(true, gLink->clock().micros(), 0, q);   // start: everyone begins at beat 0 of the next bar
  else st.setIsPlaying(false, gLink->clock().micros());                                  // stop: just stop, don't move the grid
  gLink->commitAppSessionState(st);
}
JNIEXPORT void JNICALL FN(nStartStopSync)(JNIEnv*, jclass, jboolean on) {
  std::lock_guard<std::mutex> l(gApi);
  if (gLink) gLink->enableStartStopSync(on);
}

} // extern "C"

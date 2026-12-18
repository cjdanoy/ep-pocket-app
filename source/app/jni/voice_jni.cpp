// Offline speech for EP Pocket: whisper.cpp (MIT) with the tiny English model.
// Java hands over short 16 kHz mono phrases (already cut out by a voice-activity gate); this returns the text.
#include <jni.h>
#include <mutex>
#include <string>
#include <thread>
#include <algorithm>
#include "whisper.h"

static std::mutex gM;
static whisper_context *gCtx = nullptr;

extern "C" JNIEXPORT jboolean JNICALL Java_com_danoy_eppocket_VoiceWhisper_nLoad(JNIEnv *env, jclass, jstring path) {
  std::lock_guard<std::mutex> l(gM);
  if (gCtx) return JNI_TRUE;
  const char *p = env->GetStringUTFChars(path, nullptr);
  whisper_context_params cp = whisper_context_default_params();
  cp.use_gpu = false;
  gCtx = whisper_init_from_file_with_params(p, cp);
  env->ReleaseStringUTFChars(path, p);
  return gCtx ? JNI_TRUE : JNI_FALSE;
}

extern "C" JNIEXPORT void JNICALL Java_com_danoy_eppocket_VoiceWhisper_nFree(JNIEnv *, jclass) {
  std::lock_guard<std::mutex> l(gM);
  if (gCtx) { whisper_free(gCtx); gCtx = nullptr; }
}

extern "C" JNIEXPORT jstring JNICALL Java_com_danoy_eppocket_VoiceWhisper_nRun(JNIEnv *env, jclass, jfloatArray pcm, jstring prompt) {
  std::lock_guard<std::mutex> l(gM);
  if (!gCtx) return env->NewStringUTF("");
  const jsize n = env->GetArrayLength(pcm);
  jfloat *x = env->GetFloatArrayElements(pcm, nullptr);
  const char *pr = env->GetStringUTFChars(prompt, nullptr);
  whisper_full_params p = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
  p.n_threads = std::max(1, std::min(4, (int) std::thread::hardware_concurrency()));
  p.language = "en";
  p.translate = false;
  p.no_context = true;
  p.no_timestamps = true;
  p.single_segment = true;
  p.print_progress = false; p.print_realtime = false; p.print_special = false; p.print_timestamps = false;
  p.suppress_blank = true;
  p.suppress_nst = true;
  p.temperature_inc = 0.0f;                     // one pass, no fallbacks: speed over everything
  p.initial_prompt = pr;
  // Only look at as much audio as we have (the model normally always chews through 30 s).
  const int ctx = (int) (n / 16000.0f * 50.0f) + 64;
  p.audio_ctx = std::min(1500, std::max(256, ctx));
  std::string out;
  if (whisper_full(gCtx, p, x, n) == 0) {
    const int s = whisper_full_n_segments(gCtx);
    for (int i = 0; i < s; i++) out += whisper_full_get_segment_text(gCtx, i);
  }
  env->ReleaseStringUTFChars(prompt, pr);
  env->ReleaseFloatArrayElements(pcm, x, JNI_ABORT);
  return env->NewStringUTF(out.c_str());
}

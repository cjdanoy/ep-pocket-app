/* EP Pocket: PO-32 Tonic transfers and drum preview, using libpo32 (MIT, https://github.com/larme/libpo32). */
#include <jni.h>
#include <stdlib.h>
#include <string.h>
#include "po32.h"
#include "po32_synth.h"

#define FN(name) Java_com_danoy_eppocket_Po32_##name
#define RATE 44100u

static void toParams(const float *v, po32_patch_params_t *p) {
  float *d = (float *)p;   /* 21 floats in declaration order */
  for (int i = 0; i < PO32_PARAM_COUNT; i++) { float x = v[i]; d[i] = x < 0 ? 0 : x > 1 ? 1 : x; }
}

static po32_status_t add(po32_builder_t *b, uint16_t tag, const void *pkt) {
  po32_packet_t enc;
  po32_status_t s = po32_packet_encode(tag, pkt, &enc);
  if (s != PO32_OK) return s;
  return po32_builder_append(b, &enc);
}

/* Build one transfer and render it to 44.1 kHz mono float audio.
   slots[n]: instrument numbers 1-16; left/right: n*21 normalized params (right may be null = same as left);
   pitch/morph: n knob values 0-255 or -1 to leave alone;
   patNums[m]: pattern numbers 1-16; patSteps: m*16*4 ints (instrument 0-16 per lane-step: lane-major), patAcc: m*16 accent flags;
   tempo/swing12 only sent when sendState. */
JNIEXPORT jfloatArray JNICALL FN(nTransfer)(JNIEnv *env, jclass cls, jintArray jslots, jfloatArray jl, jfloatArray jr,
                                            jintArray jpitch, jintArray jmorph, jintArray jpat, jintArray jsteps, jintArray jacc,
                                            jint tempo, jint swing12, jboolean sendState) {
  (void)cls;
  jsize n = jslots ? (*env)->GetArrayLength(env, jslots) : 0, m = jpat ? (*env)->GetArrayLength(env, jpat) : 0;
  jint *slots = n ? (*env)->GetIntArrayElements(env, jslots, NULL) : NULL;
  jfloat *L = n ? (*env)->GetFloatArrayElements(env, jl, NULL) : NULL;
  jfloat *R = (n && jr) ? (*env)->GetFloatArrayElements(env, jr, NULL) : NULL;
  jint *pitch = (n && jpitch) ? (*env)->GetIntArrayElements(env, jpitch, NULL) : NULL;
  jint *morph = (n && jmorph) ? (*env)->GetIntArrayElements(env, jmorph, NULL) : NULL;
  jint *pat = m ? (*env)->GetIntArrayElements(env, jpat, NULL) : NULL;
  jint *steps = m ? (*env)->GetIntArrayElements(env, jsteps, NULL) : NULL;
  jint *acc = (m && jacc) ? (*env)->GetIntArrayElements(env, jacc, NULL) : NULL;

  size_t cap = 65536; uint8_t *frame = (uint8_t *)malloc(cap); size_t flen = 0;
  po32_builder_t b; po32_builder_init(&b, frame, cap);
  po32_status_t st = PO32_OK;

  for (jsize i = 0; i < n && st == PO32_OK; i++) {
    po32_patch_packet_t pp; memset(&pp, 0, sizeof pp);
    pp.instrument = (uint8_t)slots[i];
    pp.side = PO32_PATCH_LEFT; toParams(L + i * PO32_PARAM_COUNT, &pp.params);
    st = add(&b, PO32_TAG_PATCH, &pp);
    if (st != PO32_OK) break;
    pp.side = PO32_PATCH_RIGHT; toParams((R ? R : L) + i * PO32_PARAM_COUNT, &pp.params);
    st = add(&b, PO32_TAG_PATCH, &pp);
    if (st == PO32_OK && pitch && pitch[i] >= 0) { po32_knob_packet_t k = {(uint8_t)slots[i], PO32_KNOB_PITCH, (uint8_t)pitch[i]}; st = add(&b, PO32_TAG_KNOB, &k); }
    if (st == PO32_OK && morph && morph[i] >= 0) { po32_knob_packet_t k = {(uint8_t)slots[i], PO32_KNOB_MORPH, (uint8_t)morph[i]}; st = add(&b, PO32_TAG_KNOB, &k); }
  }
  for (jsize j = 0; j < m && st == PO32_OK; j++) {
    po32_pattern_packet_t pp; po32_pattern_init(&pp, (uint8_t)pat[j]);
    for (int lane = 0; lane < PO32_PATTERN_LANE_COUNT; lane++)
      for (int s = 0; s < PO32_PATTERN_STEP_COUNT; s++) {
        int ins = steps[(j * PO32_PATTERN_LANE_COUNT + lane) * PO32_PATTERN_STEP_COUNT + s];
        if (ins >= 1 && ins <= 16) po32_pattern_set_trigger(&pp, (uint8_t)s, (uint8_t)ins, 1u);
      }
    if (acc) for (int s = 0; s < PO32_PATTERN_STEP_COUNT; s++) if (acc[j * PO32_PATTERN_STEP_COUNT + s]) po32_pattern_set_accent(&pp, (uint8_t)s, 1);
    st = add(&b, PO32_TAG_PATTERN, &pp);
  }
  if (st == PO32_OK && sendState) {
    po32_state_packet_t sp; memset(&sp, 0, sizeof sp);
    po32_morph_pairs_default(sp.morph_pairs, PO32_STATE_MORPH_PAIR_COUNT);
    sp.tempo = (uint8_t)(tempo < 30 ? 30 : tempo > 250 ? 250 : tempo);
    sp.swing_times_12 = (uint8_t)(swing12 < 0 ? 0 : swing12);
    for (jsize j = 0; j < m && j < PO32_PATTERN_STEP_COUNT; j++) sp.pattern_numbers[j] = (uint8_t)pat[j];
    sp.pattern_count = (size_t)(m < PO32_PATTERN_STEP_COUNT ? m : PO32_PATTERN_STEP_COUNT);
    st = add(&b, PO32_TAG_STATE, &sp);
  }
  if (st == PO32_OK) st = po32_builder_finish(&b, &flen);

  if (slots) (*env)->ReleaseIntArrayElements(env, jslots, slots, JNI_ABORT);
  if (L) (*env)->ReleaseFloatArrayElements(env, jl, L, JNI_ABORT);
  if (R) (*env)->ReleaseFloatArrayElements(env, jr, R, JNI_ABORT);
  if (pitch) (*env)->ReleaseIntArrayElements(env, jpitch, pitch, JNI_ABORT);
  if (morph) (*env)->ReleaseIntArrayElements(env, jmorph, morph, JNI_ABORT);
  if (pat) (*env)->ReleaseIntArrayElements(env, jpat, pat, JNI_ABORT);
  if (steps) (*env)->ReleaseIntArrayElements(env, jsteps, steps, JNI_ABORT);
  if (acc) (*env)->ReleaseIntArrayElements(env, jacc, acc, JNI_ABORT);
  if (st != PO32_OK) { free(frame); return NULL; }

  size_t count = po32_render_sample_count(flen, RATE);
  float *out = (float *)malloc(count * sizeof(float));
  if (!out || po32_render_dpsk_f32(frame, flen, RATE, out, count) != PO32_OK) { free(frame); free(out); return NULL; }
  free(frame);
  jfloatArray res = (*env)->NewFloatArray(env, (jsize)count);
  if (res) (*env)->SetFloatArrayRegion(env, res, 0, (jsize)count, out);
  free(out);
  return res;
}

/* One drum hit from 21 params (44.1 kHz mono), for previewing a sound on the R1. */
JNIEXPORT jfloatArray JNICALL FN(nRender)(JNIEnv *env, jclass cls, jfloatArray jp, jint vel, jfloat seconds) {
  (void)cls;
  jfloat *v = (*env)->GetFloatArrayElements(env, jp, NULL);
  po32_patch_params_t p; toParams(v, &p);
  (*env)->ReleaseFloatArrayElements(env, jp, v, JNI_ABORT);
  po32_synth_t s; po32_synth_init(&s, RATE);
  size_t cap = po32_synth_samples_for_duration(&s, seconds), len = 0;
  float *out = (float *)malloc(cap * sizeof(float));
  if (!out || po32_synth_render(&s, &p, vel, seconds, out, cap, &len) != PO32_OK) { free(out); return NULL; }
  jfloatArray res = (*env)->NewFloatArray(env, (jsize)len);
  if (res) (*env)->SetFloatArrayRegion(env, res, 0, (jsize)len, out);
  free(out);
  return res;
}

/* Microtonic .mtdrum text -> 21 params (null if it doesn't parse). */
JNIEXPORT jfloatArray JNICALL FN(nParseMtdrum)(JNIEnv *env, jclass cls, jstring jt) {
  (void)cls;
  const char *t = (*env)->GetStringUTFChars(env, jt, NULL);
  po32_patch_params_t p; po32_patch_params_zero(&p);
  po32_status_t st = po32_patch_parse_mtdrum_text(t, strlen(t), &p);
  (*env)->ReleaseStringUTFChars(env, jt, t);
  if (st != PO32_OK) return NULL;
  jfloatArray res = (*env)->NewFloatArray(env, PO32_PARAM_COUNT);
  (*env)->SetFloatArrayRegion(env, res, 0, PO32_PARAM_COUNT, (const float *)&p);
  return res;
}

package com.danoy.eppocket;

import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import java.util.ArrayList;
import org.json.JSONArray;

/** Keeps Android's speech recognizer listening in a loop and hands every phrase to the page.
 *  "Hi computer" / "Bye computer" and the commands themselves are handled in voice.js. */
class Voice {
  interface Listener { void onText(String jsonAlts, boolean fin); void onState(String s, String detail); }
  private final Context ctx; private final Handler ui; private final Listener l;
  private SpeechRecognizer sr; private boolean on; private int fails;

  Voice(Context c, Handler h, Listener l) { ctx = c; ui = h; this.l = l; }

  static String engine(Context c) {
    if (Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(c)) return "device";
    return SpeechRecognizer.isRecognitionAvailable(c) ? "service" : "";
  }

  /** Call on the main thread. */
  String start() {
    String e = engine(ctx);
    if (e.isEmpty()) return "none";
    on = true; fails = 0;
    make(e); listen();
    return e;
  }
  void stop() { on = false; ui.removeCallbacksAndMessages(this); if (sr != null) { try { sr.cancel(); sr.destroy(); } catch (Exception ignored) { } sr = null; } l.onState("off", ""); }
  boolean running() { return on; }

  private void make(String e) {
    if (sr != null) { try { sr.destroy(); } catch (Exception ignored) { } }
    sr = "device".equals(e) && Build.VERSION.SDK_INT >= 31 ? SpeechRecognizer.createOnDeviceSpeechRecognizer(ctx) : SpeechRecognizer.createSpeechRecognizer(ctx);
    sr.setRecognitionListener(new RecognitionListener() {
      @Override public void onReadyForSpeech(Bundle b) { fails = 0; l.onState("ready", ""); }
      @Override public void onBeginningOfSpeech() { l.onState("hearing", ""); }
      @Override public void onRmsChanged(float v) { }
      @Override public void onBufferReceived(byte[] b) { }
      @Override public void onEndOfSpeech() { }
      @Override public void onPartialResults(Bundle b) { send(b, false); }
      @Override public void onResults(Bundle b) { send(b, true); again(150); }
      @Override public void onEvent(int t, Bundle b) { }
      @Override public void onError(int err) {
        if (!on) return;
        if (err == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) { l.onState("error", "mic"); on = false; return; }
        boolean quiet = err == SpeechRecognizer.ERROR_NO_MATCH || err == SpeechRecognizer.ERROR_SPEECH_TIMEOUT;
        if (!quiet && ++fails > 6) { l.onState("error", "code " + err); on = false; return; }
        if (err == SpeechRecognizer.ERROR_RECOGNIZER_BUSY || err == SpeechRecognizer.ERROR_CLIENT) { make(engine(ctx)); again(600); }
        else again(quiet ? 100 : 800);
      }
    });
  }
  private void again(long ms) { if (!on) return; ui.postAtTime(this::listen, this, android.os.SystemClock.uptimeMillis() + ms); }
  private void listen() {
    if (!on || sr == null) return;
    Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
    i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
    i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US");
    i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
    i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5);
    i.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
    i.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, ctx.getPackageName());
    i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 700L);
    try { sr.startListening(i); } catch (Exception e) { again(1000); }
  }
  private void send(Bundle b, boolean fin) {
    ArrayList<String> r = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
    if (r == null || r.isEmpty()) return;
    l.onText(new JSONArray(r).toString(), fin);
  }
}

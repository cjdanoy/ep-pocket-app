package com.danoy.eppocket;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Hands the side button back to R1-Muse when Eepy Pal went away without doing it (killed by an update or a crash). */
public class MuseBack extends BroadcastReceiver {
  @Override public void onReceive(Context c, Intent i) { if (!MainActivity.onScreen) MainActivity.museSide(c, false); }
}

package com.danoy.eepyears;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

/** The "Grab sound" icon: no screen, it saves the last seconds and gets out of the way. Made to be put on the side button's double tap. */
public class GrabActivity extends Activity {
  @Override protected void onCreate(Bundle b) { super.onCreate(b); if (!Engine.I.isLive() || !RecService.grab(this)) startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); finish(); }
}

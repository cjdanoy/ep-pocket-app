package com.danoy.eppocket;

import android.app.PendingIntent;
import android.content.Intent;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

/** Quick Settings tile: pull down the shade anywhere (Muse included) and tap to land back in Eepy Pal. */
public class EepyTile extends TileService {
  @Override public void onStartListening() {
    Tile t = getQsTile(); if (t == null) return;
    t.setState(Tile.STATE_ACTIVE); t.setLabel("Eepy Pal"); t.updateTile();
  }
  @Override public void onClick() {
    Intent i = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    if (android.os.Build.VERSION.SDK_INT >= 34)
      startActivityAndCollapse(PendingIntent.getActivity(this, 1, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
    else startActivityAndCollapse(i);
  }
}

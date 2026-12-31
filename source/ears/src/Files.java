package com.danoy.eepyears;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

/** Hands a shared recording to the app you picked in Android's share sheet, and nothing else: only files in the "out" folder,
 *  only read, and only to apps that were given the link. */
public class Files extends ContentProvider {
  static File dir(android.content.Context c) { File d = new File(c.getCacheDir(), "out"); d.mkdirs(); return d; }
  static Uri uri(android.content.Context c, File f) { return new Uri.Builder().scheme("content").authority(c.getPackageName() + ".files").appendPath(f.getName()).build(); }
  static String mime(String n) { return n.endsWith(".m4a") ? "audio/mp4" : "audio/x-wav"; }
  private File f(Uri u) throws FileNotFoundException { try { File d = dir(getContext()).getCanonicalFile(), f = new File(d, String.valueOf(u.getLastPathSegment())).getCanonicalFile(); if (f.isFile() && d.equals(f.getParentFile())) return f; } catch (java.io.IOException ignored) { } throw new FileNotFoundException(); }
  @Override public boolean onCreate() { return true; }
  @Override public ParcelFileDescriptor openFile(Uri u, String mode) throws FileNotFoundException { if (!"r".equals(mode)) throw new FileNotFoundException("read only"); return ParcelFileDescriptor.open(f(u), ParcelFileDescriptor.MODE_READ_ONLY); }
  @Override public Cursor query(Uri u, String[] p, String s, String[] a, String o) { try { File f = f(u); if (p == null) p = new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}; MatrixCursor c = new MatrixCursor(p); Object[] r = new Object[p.length]; for (int i = 0; i < p.length; i++) r[i] = p[i].equals(OpenableColumns.DISPLAY_NAME) ? f.getName() : p[i].equals(OpenableColumns.SIZE) ? (Object) f.length() : null; c.addRow(r); return c; } catch (FileNotFoundException e) { return null; } }
  @Override public String getType(Uri u) { return mime(String.valueOf(u.getLastPathSegment())); }
  @Override public Uri insert(Uri u, ContentValues v) { return null; } @Override public int delete(Uri u, String s, String[] a) { return 0; } @Override public int update(Uri u, ContentValues v, String s, String[] a) { return 0; }
}

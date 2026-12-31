package com.danoy.eepyears;

import android.content.Context;
import android.media.*;
import android.net.Uri;
import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/** M4A out (small files for sending) and any audio Android can read in. */
final class Media {
  private Media() {}
  static void toM4a(File wav, File out) throws IOException {
    Wav.Reader r = new Wav.Reader(wav); MediaCodec c = null; MediaMuxer m = null; boolean ok = false;
    try {
      int ch = Math.min(2, r.ch), sr = r.rate > 48000 ? 48000 : r.rate; if (r.rate != sr) throw new IOException("M4A needs 48 kHz or less: send the WAV instead");
      MediaFormat f = MediaFormat.createAudioFormat("audio/mp4a-latm", sr, ch); f.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC); f.setInteger(MediaFormat.KEY_BIT_RATE, ch == 2 ? 256000 : 128000); f.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 32768);
      c = MediaCodec.createEncoderByType("audio/mp4a-latm"); c.configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE); c.start(); m = new MediaMuxer(out.getPath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
      long p = 0; boolean inDone = false; int tr = -1; MediaCodec.BufferInfo bi = new MediaCodec.BufferInfo(); float[] d = new float[4096 * r.ch];
      while (true) {
        if (!inDone) { int i = c.dequeueInputBuffer(5000); if (i >= 0) { ByteBuffer b = c.getInputBuffer(i); b.clear(); b.order(ByteOrder.nativeOrder()); int n = r.read(p, d, 0, Math.min(4096, b.capacity() / 2 / ch)); for (int k = 0; k < n; k++) for (int j = 0; j < ch; j++) b.putShort((short) Math.max(-32768, Math.min(32767, Math.round(d[k * r.ch + j] * 32767)))); inDone = n == 0; c.queueInputBuffer(i, 0, n * ch * 2, p * 1_000_000L / sr, inDone ? MediaCodec.BUFFER_FLAG_END_OF_STREAM : 0); p += n; } }
        int o = c.dequeueOutputBuffer(bi, 5000);
        if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) { tr = m.addTrack(c.getOutputFormat()); m.start(); }
        else if (o >= 0) { if (bi.size > 0 && tr >= 0 && (bi.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0) m.writeSampleData(tr, c.getOutputBuffer(o), bi); c.releaseOutputBuffer(o, false); if ((bi.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) break; }
      }
      m.stop(); ok = true;
    } catch (IllegalStateException e) { throw new IOException("The encoder stopped"); }
    finally { r.close(); if (c != null) c.release(); if (m != null) try { m.release(); } catch (Exception ignored) { } if (!ok) out.delete(); }
  }
  /** Any audio (or the sound of a video) to a WAV. */
  static void toWav(Context cx, Uri u, File in, File out) throws IOException {
    MediaExtractor x = new MediaExtractor(); MediaCodec c = null; Wav.Writer w = null; boolean ok = false;
    try {
      if (in != null) x.setDataSource(in.getPath()); else x.setDataSource(cx, u, null);
      MediaFormat f = null; for (int i = 0; i < x.getTrackCount(); i++) if (x.getTrackFormat(i).getString(MediaFormat.KEY_MIME).startsWith("audio/")) { x.selectTrack(i); f = x.getTrackFormat(i); break; }
      if (f == null) throw new IOException("There's no sound in that file");
      c = MediaCodec.createDecoderByType(f.getString(MediaFormat.KEY_MIME)); c.configure(f, null, null, 0); c.start();
      int ch = f.getInteger(MediaFormat.KEY_CHANNEL_COUNT), sr = f.getInteger(MediaFormat.KEY_SAMPLE_RATE), enc = 2; boolean done = false; MediaCodec.BufferInfo bi = new MediaCodec.BufferInfo(); float[] d = new float[0];
      while (true) {
        if (!done) { int i = c.dequeueInputBuffer(5000); if (i >= 0) { int n = x.readSampleData(c.getInputBuffer(i), 0); if (n < 0) { done = true; c.queueInputBuffer(i, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM); } else { c.queueInputBuffer(i, 0, n, x.getSampleTime(), 0); x.advance(); } } }
        int o = c.dequeueOutputBuffer(bi, 5000);
        if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) { MediaFormat g = c.getOutputFormat(); ch = g.getInteger(MediaFormat.KEY_CHANNEL_COUNT); sr = g.getInteger(MediaFormat.KEY_SAMPLE_RATE); if (g.containsKey(MediaFormat.KEY_PCM_ENCODING)) enc = g.getInteger(MediaFormat.KEY_PCM_ENCODING); }
        else if (o >= 0) {
          if (bi.size > 0) { if (w == null) w = new Wav.Writer(out, sr, ch, 24); ByteBuffer b = c.getOutputBuffer(o).order(ByteOrder.nativeOrder()); b.position(bi.offset); b.limit(bi.offset + bi.size); int n = bi.size / (enc == AudioFormat.ENCODING_PCM_FLOAT ? 4 : 2); if (d.length < n) d = new float[n]; for (int k = 0; k < n; k++) d[k] = enc == AudioFormat.ENCODING_PCM_FLOAT ? b.getFloat() : b.getShort() / 32768f; w.write(d, 0, n / ch); }
          c.releaseOutputBuffer(o, false); if ((bi.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) break;
        }
      }
      if (w == null) throw new IOException("That file is empty"); w.close(null); ok = true;
    } catch (RuntimeException e) { throw new IOException("Couldn't read that file"); }
    finally { x.release(); if (c != null) c.release(); if (!ok) { if (w != null) try { w.close(null); } catch (IOException ignored) { } out.delete(); } }
  }
}

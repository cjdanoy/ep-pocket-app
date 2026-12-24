package com.danoy.eppocket;

import android.annotation.SuppressLint;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.media.projection.MediaProjection;
import java.io.BufferedInputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;

/** Phone → R1 over Wi-Fi: MIDI and audio from Eepy Pal on the phone to Eepy Pal on the R1.
 *  The R1 listens on port 8134 while sharing is on and accepts one phone that knows the share code.
 *  Frames: 1 byte type, 3 bytes length (big-endian), payload. Type 1 = MIDI bytes, 2 = audio (48 kHz stereo s16le). */
class R1Link {
  static final int PORT = 8134, RATE = 48000;
  /** Is this address on our own network? Phones often come in over IPv6, where home devices have public-looking
   *  addresses: those count when they share a network prefix with one of ours. */
  static boolean isLocal(InetAddress a) {
    if (a.isSiteLocalAddress() || a.isLoopbackAddress() || a.isLinkLocalAddress()) return true;
    byte[] x = a.getAddress();
    if (x.length == 4) return (x[0] & 255) == 100 && (x[1] & 0xC0) == 64;          // 100.64/10: some hotspots and VPNs
    if ((x[0] & 0xFE) == 0xFC) return true;                                         // private IPv6
    try {
      for (java.net.NetworkInterface ni : java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces()))
        for (java.net.InterfaceAddress ia : ni.getInterfaceAddresses())
          if (samePrefix(x, ia.getAddress().getAddress(), ia.getNetworkPrefixLength())) return true;
    } catch (Exception ignored) { }
    return false;
  }
  static boolean samePrefix(byte[] a, byte[] b, int bits) {
    if (a.length != b.length || bits < 48 && a.length == 16 || bits < 8 || bits > a.length * 8) return false;
    for (int i = 0; i < bits; i++) if (((a[i / 8] ^ b[i / 8]) >> (7 - i % 8) & 1) != 0) return false;
    return true;
  }
  interface Pin { String get(); }
  interface Sink { void midi(byte[] m); void state(String s); }

  /* =================== R1 side =================== */
  static class Server {
    private final Pin pin; private final Sink sink;
    private volatile ServerSocket ss; private volatile Socket cur; private volatile boolean on;
    private AudioTrack track;
    private volatile boolean idleStop; private int fails;
    Server(Pin pin, Sink sink) { this.pin = pin; this.sink = sink; }
    synchronized void start(String ip) {
      idleStop = false;
      if (on) return;
      fails = 0;
      try { ss = new ServerSocket(PORT, 2, InetAddress.getByName(ip)); } catch (IOException e) { return; }
      on = true; final ServerSocket s0 = ss;
      Thread t = new Thread(() -> {
        while (on && s0 == ss) {
          try {
            Socket s = s0.accept();
            InetAddress ra = s.getInetAddress();
            if (!isLocal(ra)) { s.close(); continue; }
            Thread c = new Thread(() -> serve(s), "r1link-c"); c.setDaemon(true); c.start();
          } catch (IOException e) { if (!on || s0 != ss) return; }
        }
      }, "r1link"); t.setDaemon(true); t.start();
    }
    /** Share was switched off: keep a connected phone going, stop once it leaves. */
    synchronized void stopWhenIdle() { if (cur == null) stop(); else idleStop = true; }
    synchronized void stop() { on = false; idleStop = false; try { if (ss != null) ss.close(); } catch (IOException ignored) { } ss = null; try { if (cur != null) cur.close(); } catch (IOException ignored) { } }

    private void serve(Socket s) {
      try {
        s.setSoTimeout(15000); s.setTcpNoDelay(true);
        DataInputStream in = new DataInputStream(new BufferedInputStream(s.getInputStream(), 1 << 16));
        OutputStream out = s.getOutputStream();
        String hello = readLine(in);
        String want = pin.get();
        if (!hello.startsWith("EPPOCKET ") || want == null || want.isEmpty() || !hello.substring(9).trim().equals(want)) {
          out.write("NO\n".getBytes(StandardCharsets.UTF_8)); s.close();
          synchronized (this) { if (++fails >= 25) stop(); }                      // no guessing all 10,000 codes
          return;
        }
        synchronized (this) { fails = 0; }
        Socket old = cur; cur = s; if (old != null) try { old.close(); } catch (IOException ignored) { }
        out.write("OK\n".getBytes(StandardCharsets.UTF_8)); out.flush();
        sink.state("connected");
        s.setSoTimeout(0);
        byte[] buf = new byte[1 << 16];
        while (on && cur == s) {
          int type = in.read(); if (type < 0) break;
          int len = (in.readUnsignedByte() << 16) | (in.readUnsignedByte() << 8) | in.readUnsignedByte();
          if (len > buf.length) throw new IOException("frame too big");
          in.readFully(buf, 0, len);
          if (type == 1) { byte[] m = new byte[len]; System.arraycopy(buf, 0, m, 0, len); sink.midi(m); }
          else if (type == 2) play(buf, len);
          else if (type == 7) s.setSoTimeout(12000);          // this phone pings: silence now means it's gone, so held notes get let go
        }
      } catch (IOException ignored) {
      } finally {
        try { s.close(); } catch (IOException ignored) { }
        if (cur == s) { cur = null; stopTrack(); sink.state("disconnected"); if (idleStop) stop(); }
      }
    }
    private void play(byte[] b, int len) {
      if (track == null) {
        int min = AudioTrack.getMinBufferSize(RATE, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_16BIT);
        track = new AudioTrack.Builder()
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
            .setAudioFormat(new AudioFormat.Builder().setSampleRate(RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build())
            .setBufferSizeInBytes(Math.max(min * 3, RATE / 5 * 4)).setTransferMode(AudioTrack.MODE_STREAM).build();
        track.play();
      }
      track.write(b, 0, len, AudioTrack.WRITE_NON_BLOCKING);   // never let a slow speaker hold up MIDI
    }
    private void stopTrack() { AudioTrack t = track; track = null; if (t != null) try { t.stop(); t.release(); } catch (Exception ignored) { } }
  }

  static String readLine(InputStream in) throws IOException {
    StringBuilder b = new StringBuilder(); int c;
    while ((c = in.read()) >= 0 && c != '\n') { b.append((char) c); if (b.length() > 200) break; }
    return b.toString();
  }

  /* =================== phone side =================== */
  static class Client {
    private final Sink sink;
    private volatile Socket s; private volatile OutputStream out; private volatile boolean audioOn;
    private Thread audioTh;
    Client(Sink sink) { this.sink = sink; }
    boolean connected() { return s != null && out != null; }
    /** Blocking: call off the main thread. Returns "ok" or a reason. */
    synchronized String connect(String host, String pin) {
      close();
      try {
        Socket so = new Socket(); so.connect(new InetSocketAddress(host, PORT), 4000); so.setTcpNoDelay(true); so.setSoTimeout(5000);
        OutputStream o = so.getOutputStream();
        o.write(("EPPOCKET " + pin + "\n").getBytes(StandardCharsets.UTF_8)); o.flush();
        String r = readLine(so.getInputStream());
        if (r.trim().isEmpty()) { so.close(); return "The R1 hung up. Is sharing still on there?"; }
        if (!"OK".equals(r.trim())) { so.close(); return "The R1 said no: check the code"; }
        so.setSoTimeout(0); s = so; out = o; sink.state("connected");
        Thread w = new Thread(() -> { try { InputStream in = so.getInputStream(); while (in.read() >= 0) { } } catch (IOException ignored) { } if (s == so) { close(); sink.state("disconnected"); } }, "r1link-watch");
        w.setDaemon(true); w.start();
        Thread pg = new Thread(() -> { try { while (s == so) { frame(7, new byte[0], 0, 0); Thread.sleep(3000); } } catch (Exception e) { if (s == so) { close(); sink.state("disconnected"); } } }, "r1link-ping");
        pg.setDaemon(true); pg.start();
        return "ok";
      } catch (IOException e) { return "Couldn't reach the R1 (" + e.getMessage() + ")"; }
    }
    synchronized void close() { stopAudio(); try { if (s != null) s.close(); } catch (IOException ignored) { } s = null; out = null; }
    private void frame(int type, byte[] b, int off, int len) throws IOException {
      OutputStream o = out; if (o == null) return;
      synchronized (this) { o.write(new byte[] {(byte) type, (byte) (len >> 16), (byte) (len >> 8), (byte) len}); o.write(b, off, len); o.flush(); }
    }
    void midi(byte[] m) { try { frame(1, m, 0, m.length); } catch (IOException e) { close(); sink.state("disconnected"); } }

    /** source: "mic" or "phone" (the phone's own sound; needs screen-capture permission). */
    @SuppressLint("MissingPermission")
    String startAudio(String source, MediaProjection proj) {
      stopAudio();
      if (!connected()) return "Connect to the R1 first";
      AudioRecord ar;
      try {
        AudioFormat fmt = new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(RATE).setChannelMask(AudioFormat.CHANNEL_IN_STEREO).build();
        int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_STEREO, AudioFormat.ENCODING_PCM_16BIT);
        AudioRecord.Builder b = new AudioRecord.Builder().setAudioFormat(fmt).setBufferSizeInBytes(Math.max(min * 2, 9600));
        if ("phone".equals(source)) {
          if (proj == null) return "noproj";
          b.setAudioPlaybackCaptureConfig(new AudioPlaybackCaptureConfiguration.Builder(proj)
              .addMatchingUsage(AudioAttributes.USAGE_MEDIA).addMatchingUsage(AudioAttributes.USAGE_GAME).addMatchingUsage(AudioAttributes.USAGE_UNKNOWN).build());
        } else b.setAudioSource(MediaRecorder.AudioSource.UNPROCESSED);
        ar = b.build();
        if (ar.getState() != AudioRecord.STATE_INITIALIZED) return "The recorder didn't start";
      } catch (Exception e) { return "Couldn't start: " + e.getMessage(); }
      audioOn = true;
      final AudioRecord rec = ar;
      audioTh = new Thread(() -> {
        byte[] buf = new byte[RATE / 100 * 4 * 2];          // 20 ms
        try {
          rec.startRecording();
          while (audioOn && connected()) { int n = rec.read(buf, 0, buf.length); if (n > 0) frame(2, buf, 0, n); }
        } catch (Exception ignored) {
        } finally { try { rec.stop(); } catch (Exception ignored) { } rec.release(); }
      }, "r1link-audio");
      audioTh.setDaemon(true); audioTh.start();
      return "ok";
    }
    void stopAudio() { audioOn = false; Thread t = audioTh; audioTh = null; if (t != null) try { t.join(500); } catch (InterruptedException ignored) { } }
  }
}

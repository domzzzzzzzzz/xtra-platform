package com.xtratickets.door;

import java.io.ByteArrayOutputStream;
import java.util.Arrays;

final class Bytes {
  private Bytes() {}

  static byte[] join(byte[]... parts) {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    for (byte[] p : parts) out.write(p, 0, p.length);
    return out.toByteArray();
  }

  static int at(byte[] b, int i) {
    if (i < 0 || i >= b.length) throw new IllegalArgumentException("Answer too short");
    return b[i] & 0xff;
  }

  static byte[] cut(byte[] b, int from, int length) {
    if (from < 0 || length < 0 || length > b.length - from) throw new IllegalArgumentException("Answer too short");
    return Arrays.copyOfRange(b, from, from + length);
  }

  static byte[] int32(long n) {
    return new byte[] {(byte) (n >>> 24), (byte) (n >>> 16), (byte) (n >>> 8), (byte) n};
  }

  static byte[] unhex(String s) {
    byte[] out = new byte[s.length() / 2];
    for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(s.substring(2 * i, 2 * i + 2), 16);
    return out;
  }

  static String hex(byte[] b) {
    StringBuilder s = new StringBuilder();
    for (byte x : b) s.append(String.format("%02X", x & 0xff));
    return s.toString();
  }
}

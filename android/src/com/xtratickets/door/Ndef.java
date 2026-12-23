package com.xtratickets.door;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/** The NDEF records Smart Tap is made of. Plain Java, so the protocol can be tested without a phone. */
final class Ndef {
  private static final int EXTERNAL = 4;

  final String type;
  final String id;
  final byte[] payload;

  private Ndef(String type, String id, byte[] payload) {
    this.type = type;
    this.id = id;
    this.payload = payload;
  }

  static Ndef of(String type, byte[]... payload) {
    return new Ndef(type, "", Bytes.join(payload));
  }

  /** Smart Tap puts a record's name in the type or in the id, depending on the record. */
  boolean is(String name) {
    return name.equals(type) || name.equals(id);
  }

  static byte[] message(Ndef... records) {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    for (int i = 0; i < records.length; i++) {
      Ndef r = records[i];
      byte[] name = r.type.getBytes(StandardCharsets.US_ASCII);
      boolean small = r.payload.length < 256;
      out.write((i == 0 ? 0x80 : 0) | (i == records.length - 1 ? 0x40 : 0) | (small ? 0x10 : 0) | EXTERNAL);
      out.write(name.length);
      if (small) out.write(r.payload.length);
      else for (int s = 24; s >= 0; s -= 8) out.write(r.payload.length >>> s);
      out.write(name, 0, name.length);
      out.write(r.payload, 0, r.payload.length);
    }
    return out.toByteArray();
  }

  static List<Ndef> parse(byte[] b) {
    List<Ndef> out = new ArrayList<Ndef>();
    int i = 0;
    while (i < b.length) {
      int head = Bytes.at(b, i++);
      int typeLength = Bytes.at(b, i++);
      int length = 0;
      for (int n = (head & 0x10) != 0 ? 1 : 4; n > 0; n--) length = length << 8 | Bytes.at(b, i++);
      int idLength = (head & 0x08) != 0 ? Bytes.at(b, i++) : 0;
      String type = new String(Bytes.cut(b, i, typeLength), StandardCharsets.ISO_8859_1);
      i += typeLength;
      String id = new String(Bytes.cut(b, i, idLength), StandardCharsets.ISO_8859_1);
      i += idLength;
      out.add(new Ndef(type, id, Bytes.cut(b, i, length)));
      i += length;
      if ((head & 0x40) != 0) break;
    }
    return out;
  }

  /** The first record with this name, or null. */
  static Ndef find(byte[] message, String name) {
    for (Ndef r : parse(message)) if (r.is(name)) return r;
    return null;
  }
}

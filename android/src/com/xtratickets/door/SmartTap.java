package com.xtratickets.door;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPublicKeySpec;
import java.security.spec.EllipticCurve;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.InflaterInputStream;
import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Reads an XTRA ticket from Google Wallet on another phone (Google Smart Tap 2.1).
 *
 * This phone proves it is XTRA's reader by signing both phones' random numbers with the reader key.
 * The wallet answers with the ticket, encrypted for this tap only.
 */
final class SmartTap {
  /** One NFC conversation. */
  interface Link {
    byte[] send(byte[] command) throws IOException;
  }

  enum Found {
    /** value is the ticket. */
    TICKET,
    /** A phone, but it has no XTRA ticket to give. */
    NO_TICKET,
    /** The guest has to unlock the phone or pick the ticket, then tap again. */
    GUEST_MUST_ACT,
    /** Google Wallet does not accept our reader key. */
    REFUSED,
    /** Not a phone with a wallet: a card or wristband. */
    NOT_A_WALLET
  }

  static final class Result {
    final Found found;
    final String value;

    Result(Found found, String value) {
      this.found = found;
      this.value = value;
    }
  }

  private static final byte[] SELECT_WALLET = Bytes.unhex("00A404000A4F53452E5641532E303100");
  private static final byte[] SELECT_SMART_TAP = Bytes.unhex("00A4040009A000000476D000011100");
  private static final byte[] GET_MORE = Bytes.unhex("90C0000000");
  private static final byte[] BINARY = {4};
  private static final byte[] VERSION = {0, 1};
  /** What src/lib/nfc.ts puts in the pass: N.<door token>.<mac>. */
  private static final Pattern TICKET = Pattern.compile("N\\.[A-Za-z0-9_-]{8,80}\\.[A-Za-z0-9_-]{16}");
  private static final int TRIES = 3;

  private final byte[] collectorId;
  private final byte[] keyVersion;
  private final PrivateKey key;
  private final SecureRandom random = new SecureRandom();

  SmartTap(long collectorId, int keyVersion, byte[] pkcs8) throws GeneralSecurityException {
    this.collectorId = Bytes.int32(collectorId);
    this.keyVersion = Bytes.int32(keyVersion);
    this.key = KeyFactory.getInstance("EC").generatePrivate(new PKCS8EncodedKeySpec(pkcs8));
  }

  /** Which kind of thing is being held to the phone, without needing the reader key. */
  static boolean isWallet(Link link) throws IOException {
    return status(link.send(SELECT_WALLET)) == 0x9000;
  }

  Result read(Link link) throws IOException, GeneralSecurityException {
    for (int i = 1; ; i++) {
      Result r = tryRead(link);
      if (r != null) return r;
      if (i == TRIES) throw new IOException("The wallet kept asking to try again");
    }
  }

  /** null = the wallet asked to start over. */
  private Result tryRead(Link link) throws IOException, GeneralSecurityException {
    byte[] hello = link.send(SELECT_WALLET);
    if (status(hello) != 0x9000) return new Result(Found.NOT_A_WALLET, null);
    byte[] deviceNonce = null;
    byte[] info = tlv(body(hello), 0x6F);
    byte[] label = info == null ? null : tlv(info, 0x50);
    if (label == null || !"AndroidPay".equals(new String(label, StandardCharsets.US_ASCII))) return new Result(Found.NO_TICKET, null);
    deviceNonce = tlv(info, 0xC2);
    if (deviceNonce == null) {
      byte[] selected = link.send(SELECT_SMART_TAP);
      int st = status(selected);
      if (st >> 8 == 0x92) return null;
      if (st != 0x9000) return new Result(Found.NO_TICKET, null);
      byte[] b = body(selected);
      Ndef mdn = Ndef.find(Bytes.cut(b, 4, b.length - 4), "mdn");
      if (mdn == null) throw new IOException("No device nonce");
      deviceNonce = Bytes.cut(mdn.payload, 1, mdn.payload.length - 1);
    }

    KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
    generator.initialize(new ECGenParameterSpec("secp256r1"), random);
    KeyPair mine = generator.generateKeyPair();
    byte[] myKey = compress((ECPublicKey) mine.getPublic());
    byte[] nonce = randomBytes(32), session = randomBytes(8);
    byte[] signed = Bytes.join(nonce, deviceNonce, collectorId, myKey);
    Signature signer = Signature.getInstance("SHA256withECDSA");
    signer.initSign(key);
    signer.update(signed);
    byte[] signature = signer.sign();
    Ndef collector = Ndef.of("cld", BINARY, collectorId);

    byte[] agreed = link.send(command(0x53, Ndef.message(Ndef.of("ngr", VERSION, Ndef.message(
        session(session, 1),
        Ndef.of("cpr", nonce, new byte[] {1}, myKey, keyVersion, Ndef.message(Ndef.of("sig", BINARY, signature), collector)))))));
    int st = status(agreed);
    if (st >> 8 == 0x92) return null;
    if (st >> 8 != 0x90) return failed(st);
    Ndef answer = Ndef.find(body(agreed), "nrs");
    Ndef theirs = answer == null ? null : Ndef.find(answer.payload, "dpk");
    Ndef theirSession = answer == null ? null : Ndef.find(answer.payload, "ses");
    if (theirs == null || theirSession == null) throw new IOException("No device key");

    byte[] chunk = link.send(command(0x50, Ndef.message(Ndef.of("srq", VERSION, Ndef.message(
        session(session, Bytes.at(theirSession.payload, 8) + 1),
        Ndef.of("mer", Ndef.message(collector)),
        Ndef.of("slr", Ndef.message(Ndef.of("str", new byte[] {0}))))))));
    byte[] all = body(chunk);
    while ((st = status(chunk)) == 0x9100) {
      chunk = link.send(GET_MORE);
      all = Bytes.join(all, body(chunk));
    }
    if (st >> 8 == 0x92) return null;
    if (st == 0x9001) return new Result(Found.NO_TICKET, null);
    if (st >> 8 != 0x90) return failed(st);

    Ndef service = Ndef.find(all, "srs");
    Ndef bundle = service == null ? null : Ndef.find(service.payload, "reb");
    if (bundle == null) return new Result(Found.NO_TICKET, null);
    byte[] plain = open(bundle.payload, mine.getPrivate(), theirs.payload, Bytes.join(signed, signature));
    Matcher m = TICKET.matcher(new String(plain, StandardCharsets.ISO_8859_1));
    return m.find() ? new Result(Found.TICKET, m.group()) : new Result(Found.NO_TICKET, null);
  }

  private static Result failed(int status) {
    int kind = status >> 8;
    return new Result(kind == 0x93 ? Found.GUEST_MUST_ACT : kind == 0x95 ? Found.REFUSED : Found.NO_TICKET, null);
  }

  /** First byte: 1 = encrypted, 2 = compressed. Then iv (12), data, HMAC (32). */
  private static byte[] open(byte[] bundle, PrivateKey mine, byte[] theirs, byte[] info) throws IOException, GeneralSecurityException {
    int flags = Bytes.at(bundle, 0);
    if ((flags & 1) == 0) throw new IOException("The ticket was not encrypted");
    KeyAgreement ecdh = KeyAgreement.getInstance("ECDH");
    ecdh.init(mine);
    ecdh.doPhase(expand(theirs), true);
    byte[] keys = hkdf(ecdh.generateSecret(), theirs, info, 48);
    byte[] iv = Bytes.cut(bundle, 1, 12);
    byte[] data = Bytes.cut(bundle, 13, bundle.length - 45);
    byte[] mac = Bytes.cut(bundle, bundle.length - 32, 32);
    if (!MessageDigest.isEqual(mac, hmac(Bytes.cut(keys, 16, 32), iv, data))) throw new IOException("The answer was changed on the way");
    Cipher aes = Cipher.getInstance("AES/CTR/NoPadding");
    aes.init(Cipher.DECRYPT_MODE, new SecretKeySpec(Bytes.cut(keys, 0, 16), "AES"), new IvParameterSpec(Bytes.join(iv, new byte[4])));
    byte[] plain = aes.doFinal(data);
    if ((flags & 2) == 0) return plain;
    InflaterInputStream in = new InflaterInputStream(new java.io.ByteArrayInputStream(plain));
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    byte[] part = new byte[1024];
    for (int n; (n = in.read(part)) > 0 && out.size() < 65536; ) out.write(part, 0, n);
    return out.toByteArray();
  }

  static byte[] hkdf(byte[] secret, byte[] salt, byte[] info, int length) throws GeneralSecurityException {
    byte[] prk = hmac(salt, secret), block = new byte[0], out = new byte[0];
    for (byte i = 1; out.length < length; i++) {
      block = hmac(prk, block, info, new byte[] {i});
      out = Bytes.join(out, block);
    }
    return Bytes.cut(out, 0, length);
  }

  private static byte[] hmac(byte[] key, byte[]... parts) throws GeneralSecurityException {
    Mac m = Mac.getInstance("HmacSHA256");
    m.init(new SecretKeySpec(key, "HmacSHA256"));
    for (byte[] p : parts) m.update(p);
    return m.doFinal();
  }

  static byte[] compress(ECPublicKey key) {
    byte[] x = key.getW().getAffineX().toByteArray(), out = new byte[33];
    int skip = Math.max(0, x.length - 32), n = x.length - skip;
    System.arraycopy(x, skip, out, 33 - n, n);
    out[0] = (byte) (key.getW().getAffineY().testBit(0) ? 3 : 2);
    return out;
  }

  /** y from x on P-256. Rejects points that are not on the curve. */
  static PublicKey expand(byte[] point) throws GeneralSecurityException {
    KeyPairGenerator g = KeyPairGenerator.getInstance("EC");
    g.initialize(new ECGenParameterSpec("secp256r1"));
    ECParameterSpec p256 = ((ECPublicKey) g.generateKeyPair().getPublic()).getParams();
    EllipticCurve curve = p256.getCurve();
    BigInteger p = ((java.security.spec.ECFieldFp) curve.getField()).getP();
    if (point.length != 33 || (point[0] != 2 && point[0] != 3)) throw new GeneralSecurityException("Bad device key");
    BigInteger x = new BigInteger(1, Bytes.cut(point, 1, 32));
    BigInteger square = x.pow(3).add(curve.getA().multiply(x)).add(curve.getB()).mod(p);
    BigInteger y = square.modPow(p.add(BigInteger.ONE).shiftRight(2), p);
    if (x.compareTo(p) >= 0 || !y.multiply(y).mod(p).equals(square)) throw new GeneralSecurityException("Bad device key");
    if (y.testBit(0) != (point[0] == 3)) y = p.subtract(y);
    return KeyFactory.getInstance("EC").generatePublic(new ECPublicKeySpec(new ECPoint(x, y), p256));
  }

  private static Ndef session(byte[] id, int number) {
    return Ndef.of("ses", id, new byte[] {(byte) number, 1});
  }

  private static byte[] command(int instruction, byte[] data) {
    if (data.length > 255) throw new IllegalArgumentException("Command too long");
    return Bytes.join(new byte[] {(byte) 0x90, (byte) instruction, 0, 0, (byte) data.length}, data, new byte[1]);
  }

  private byte[] randomBytes(int n) {
    byte[] b = new byte[n];
    random.nextBytes(b);
    return b;
  }

  private static int status(byte[] answer) {
    return Bytes.at(answer, answer.length - 2) << 8 | Bytes.at(answer, answer.length - 1);
  }

  private static byte[] body(byte[] answer) {
    return Bytes.cut(answer, 0, answer.length - 2);
  }

  /** The value of one BER-TLV tag at this level, or null. */
  static byte[] tlv(byte[] b, int wanted) {
    int i = 0;
    while (i < b.length) {
      int tag = Bytes.at(b, i++);
      if ((tag & 0x1f) == 0x1f) tag = tag << 8 | Bytes.at(b, i++);
      int length = Bytes.at(b, i++);
      if (length > 0x80) {
        int n = length & 0x7f;
        for (length = 0; n > 0; n--) length = length << 8 | Bytes.at(b, i++);
      }
      byte[] value = Bytes.cut(b, i, length);
      if (tag == wanted) return value;
      i += length;
    }
    return null;
  }
}

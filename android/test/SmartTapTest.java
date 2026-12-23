package com.xtratickets.door;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.Arrays;
import java.util.zip.DeflaterOutputStream;
import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.junit.Test;

public class SmartTapTest {
  static final String TICKET = "N.abcDEF-123_456789012345x.0123456789abcdef";
  static final int COLLECTOR = 12091497;
  /** Real answers of Google Wallet, from the protocol notes at github.com/kormax/google-smart-tap. */
  static final String HELLO = "6f8184500a416e64726f6964506179c0020001c108cc00000000008080c22056d2ec8f857f0049aa54f1ca1de2791b5693a7014e6e4565d5644b1c2a305136"
      + "c32103dfee38dbdb68a607383ad622640b180cc7e27d796b4e788c40e5d994291c71fca523bf0c20611e4f09a000000476d0000111870101730edf6d020000df4d020001df6201039000";
  static final String HELLO_OLD = "6f0c500a416e64726f69645061799000";
  static final String SELECTED = "00000001dc0321036d646e6d646e0456d2ec8f857f0049aa54f1ca1de2791b5693a7014e6e4565d5644b1c2a3051369000";
  static final byte[] NONCE = Bytes.unhex("56d2ec8f857f0049aa54f1ca1de2791b5693a7014e6e4565d5644b1c2a305136");

  static KeyPair pair() throws Exception {
    KeyPairGenerator g = KeyPairGenerator.getInstance("EC");
    g.initialize(new ECGenParameterSpec("secp256r1"));
    return g.generateKeyPair();
  }

  /** A guest's phone: checks the reader's signature the way Google Wallet does, then hands over the ticket. */
  static class Phone implements SmartTap.Link {
    final KeyPair readerKey, own;
    String hello = HELLO, value = TICKET;
    boolean compress, tamper;
    int getData = 0x9000, retries = 0, piece = 1000, starts = 0;
    byte[] rest = {}, readerPub, info, session;

    Phone(KeyPair readerKey) throws Exception {
      this.readerKey = readerKey;
      this.own = pair();
    }

    static byte[] sw(byte[] b, int st) {
      return Bytes.join(b, new byte[] {(byte) (st >> 8), (byte) st});
    }

    byte[] more() {
      int n = Math.min(piece, rest.length);
      byte[] now = Bytes.cut(rest, 0, n);
      rest = Bytes.cut(rest, n, rest.length - n);
      return sw(now, rest.length > 0 ? 0x9100 : getData);
    }

    @Override
    public byte[] send(byte[] c) throws IOException {
      try {
        String head = Bytes.hex(Bytes.cut(c, 0, 4));
        if (head.equals("00A40400")) {
          if (c[4] == 9) return Bytes.unhex(SELECTED);
          starts++;
          return Bytes.unhex(hello);
        }
        if (head.equals("90C00000")) return more();
        assertEquals(c.length, 6 + (c[4] & 0xff));
        byte[] data = Bytes.cut(c, 5, c.length - 6);
        if (head.equals("90530000")) {
          if (retries-- > 0) return Bytes.unhex("9203");
          byte[] ngr = Ndef.find(data, "ngr").payload;
          byte[] in = Bytes.cut(ngr, 2, ngr.length - 2), cpr = Ndef.find(in, "cpr").payload;
          session = Bytes.cut(Ndef.find(in, "ses").payload, 0, 8);
          byte[] nonce = Bytes.cut(cpr, 0, 32), auth = Bytes.cut(cpr, 70, cpr.length - 70);
          readerPub = Bytes.cut(cpr, 33, 33);
          assertEquals("00000001", Bytes.hex(Bytes.cut(cpr, 66, 4)));
          byte[] sig = Ndef.find(auth, "sig").payload, cld = Ndef.find(auth, "cld").payload;
          assertArrayEquals(Bytes.join(new byte[] {4}, Bytes.int32(COLLECTOR)), cld);
          byte[] signed = Bytes.join(nonce, NONCE, Bytes.int32(COLLECTOR), readerPub);
          sig = Bytes.cut(sig, 1, sig.length - 1);
          Signature v = Signature.getInstance("SHA256withECDSA");
          v.initVerify(readerKey.getPublic());
          v.update(signed);
          if (!v.verify(sig)) return Bytes.unhex("9500");
          info = Bytes.join(signed, sig);
          return sw(Ndef.message(Ndef.of("nrs", Ndef.message(Ndef.of("ses", session, new byte[] {1, 1}),
              Ndef.of("dpk", SmartTap.compress((ECPublicKey) own.getPublic()))))), 0x9000);
        }
        assertEquals("90500000", head);
        byte[] srq = Ndef.find(data, "srq").payload;
        byte[] ses = Ndef.find(Bytes.cut(srq, 2, srq.length - 2), "ses").payload;
        assertArrayEquals(Bytes.join(session, new byte[] {2, 1}), ses);
        if (getData != 0x9000) return sw(new byte[0], getData);
        rest = Ndef.message(Ndef.of("srs", Ndef.message(Ndef.of("ses", session, new byte[] {2, 1}), Ndef.of("reb", seal()))));
        return more();
      } catch (java.security.GeneralSecurityException e) {
        throw new IOException(e);
      }
    }

    byte[] seal() throws IOException, java.security.GeneralSecurityException {
      byte[] plain = Ndef.message(Ndef.of("asv", Ndef.message(Ndef.of("i", new byte[] {4, 1, 2, 3, 4, 5}),
          Ndef.of("et", Ndef.message(Ndef.of("oid", new byte[9]), Ndef.of("n", new byte[1], value.getBytes("US-ASCII")))))));
      if (compress) {
        ByteArrayOutputStream z = new ByteArrayOutputStream();
        DeflaterOutputStream d = new DeflaterOutputStream(z);
        d.write(plain);
        d.close();
        plain = z.toByteArray();
      }
      KeyAgreement ecdh = KeyAgreement.getInstance("ECDH");
      ecdh.init(own.getPrivate());
      ecdh.doPhase(SmartTap.expand(readerPub), true);
      byte[] keys = SmartTap.hkdf(ecdh.generateSecret(), SmartTap.compress((ECPublicKey) own.getPublic()), info, 48);
      byte[] iv = Bytes.unhex("000102030405060708090A0B");
      Cipher aes = Cipher.getInstance("AES/CTR/NoPadding");
      aes.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(keys, 0, 16, "AES"), new IvParameterSpec(Arrays.copyOf(iv, 16)));
      byte[] data = aes.doFinal(plain);
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(keys, 16, 32, "HmacSHA256"));
      byte[] tag = mac.doFinal(Bytes.join(iv, data));
      if (tamper) data[3] ^= 1;
      return Bytes.join(new byte[] {(byte) (compress ? 3 : 1)}, iv, data, tag);
    }
  }

  final KeyPair key;
  final SmartTap reader;

  public SmartTapTest() throws Exception {
    key = pair();
    reader = new SmartTap(COLLECTOR, 1, key.getPrivate().getEncoded());
  }

  void expect(SmartTap.Found found, String value, Phone phone) throws Exception {
    SmartTap.Result r = reader.read(phone);
    assertEquals(found, r.found);
    assertEquals(value, r.value);
  }

  @Test public void readsTheTicket() throws Exception {
    // Many times: keys and signatures change length from one tap to the next.
    for (int i = 0; i < 200; i++) expect(SmartTap.Found.TICKET, TICKET, new Phone(key));
  }

  @Test public void readsOlderWalletsCompressedAndInPieces() throws Exception {
    Phone p = new Phone(key);
    p.hello = HELLO_OLD;
    p.compress = true;
    p.piece = 40;
    expect(SmartTap.Found.TICKET, TICKET, p);
  }

  @Test public void startsOverWhenAsked() throws Exception {
    Phone p = new Phone(key);
    p.retries = 2;
    expect(SmartTap.Found.TICKET, TICKET, p);
    assertEquals(3, p.starts);
    p.retries = 9;
    try {
      reader.read(p);
      fail("should give up");
    } catch (IOException expected) {
      assertNotNull(expected.getMessage());
    }
  }

  @Test public void saysWhatIsWrong() throws Exception {
    expect(SmartTap.Found.REFUSED, null, new Phone(pair()));
    Phone p = new Phone(key);
    p.getData = 0x9001;
    expect(SmartTap.Found.NO_TICKET, null, p);
    p.getData = 0x9302;
    expect(SmartTap.Found.GUEST_MUST_ACT, null, p);
    p = new Phone(key);
    p.value = "SOMEONE-ELSES-LOYALTY-CARD";
    expect(SmartTap.Found.NO_TICKET, null, p);
    p.hello = "6f0a50084170706c655061799000";
    expect(SmartTap.Found.NO_TICKET, null, p);
    p.hello = "6A82";
    expect(SmartTap.Found.NOT_A_WALLET, null, p);
    assertFalse(SmartTap.isWallet(p));
  }

  @Test public void refusesAChangedAnswer() throws Exception {
    Phone p = new Phone(key);
    p.tamper = true;
    try {
      reader.read(p);
      fail("should not trust it");
    } catch (IOException expected) {
      assertTrue(expected.getMessage().contains("changed"));
    }
  }

  /** RFC 5869, test case 1. */
  @Test public void derivesKeysByTheStandard() throws Exception {
    byte[] secret = new byte[22];
    Arrays.fill(secret, (byte) 0x0b);
    assertEquals("3CB25F25FAACD57A90434F64D0362F2A2D2D0A90CF1A5A4C5DB02D56ECC4C5BF34007208D5B887185865",
        Bytes.hex(SmartTap.hkdf(secret, Bytes.unhex("000102030405060708090a0b0c"), Bytes.unhex("f0f1f2f3f4f5f6f7f8f9"), 42)));
  }

  @Test public void takesRealDeviceKeysOnly() throws Exception {
    byte[] real = Bytes.unhex("03dfee38dbdb68a607383ad622640b180cc7e27d796b4e788c40e5d994291c71fc");
    assertArrayEquals(real, SmartTap.compress((ECPublicKey) SmartTap.expand(real)));
    int bad = 0;
    for (int i = 0; i < 20; i++) {
      real[32]++;
      try {
        SmartTap.expand(real);
      } catch (java.security.GeneralSecurityException e) {
        bad++;
      }
    }
    assertTrue(bad > 0);
  }
}

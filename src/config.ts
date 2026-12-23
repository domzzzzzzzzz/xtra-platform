import 'dotenv/config';

const env = process.env;

export const config = {
  port: Number(env.PORT ?? 3000),
  databaseUrl: env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/xtra',
  jwtSecret: env.JWT_SECRET ?? 'dev-secret-change-me',
  publicAppUrl: (env.PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
  superAdmin: { email: env.SUPER_ADMIN_EMAIL ?? 'admin@xtra.eg', password: env.SUPER_ADMIN_PASSWORD ?? 'admin1234' },
  paymob: {
    secretKey: env.PAYMOB_SECRET_KEY ?? '',
    publicKey: env.PAYMOB_PUBLIC_KEY ?? '',
    hmacSecret: env.PAYMOB_HMAC_SECRET ?? '',
    integrationIds: (env.PAYMOB_INTEGRATION_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean).map(Number),
  },
  whatsapp: {
    token: env.WHATSAPP_TOKEN ?? '', phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID ?? '', language: env.WHATSAPP_TEMPLATE_LANGUAGE || 'en',
    /** Webhook: the word typed in Meta when adding the callback URL, and the app secret that signs each call. */
    verifyToken: env.WHATSAPP_VERIFY_TOKEN ?? '', appSecret: env.WHATSAPP_APP_SECRET ?? '',
    /** Newer templates switched on once Meta approved them (comma list, e.g. xtra_refund,xtra_waitlist_open,xtra_daily_report). Until then those go by email only. */
    newTemplates: (env.WHATSAPP_NEW_TEMPLATES ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  },
  email: { resendKey: env.RESEND_API_KEY ?? '', from: env.EMAIL_FROM || 'XTRA <no-reply@xtra.eg>' },
  /** SMTP (e.g. Hostinger). Used for email when host, username and password are all set; it wins over Resend. */
  smtp: {
    host: env.MAIL_HOST ?? '',
    port: Number(env.MAIL_PORT || 465),
    user: env.MAIL_USERNAME ?? '',
    password: env.MAIL_PASSWORD ?? '',
    from: env.MAIL_FROM ?? '',
    ssl: (env.MAIL_SSL_ENABLE ?? 'true').toLowerCase() !== 'false',
    starttls: (env.MAIL_STARTTLS_ENABLE ?? 'false').toLowerCase() === 'true',
  },
  googleWallet: {
    issuerId: env.GOOGLE_WALLET_ISSUER_ID ?? '',
    serviceAccountEmail: env.GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL ?? '',
    privateKey: (env.GOOGLE_WALLET_PRIVATE_KEY ?? '').replace(/\\n/g, '\n'),
    /** Smart Tap: the redemption issuer whose readers may read our passes. Empty = no NFC in Google passes. */
    smartTapIssuerId: env.GOOGLE_SMART_TAP_ISSUER_ID ?? '',
    /** For the XTRA Door app: the Collector ID, and the readers' private key (PEM, "\n" escapes or base64 allowed) with its version in the console. */
    smartTapCollectorId: env.GOOGLE_SMART_TAP_COLLECTOR_ID ?? '',
    smartTapKeyVersion: Number(env.GOOGLE_SMART_TAP_KEY_VERSION || 1),
    smartTapPrivateKey: env.GOOGLE_SMART_TAP_PRIVATE_KEY ?? '',
  },
  /** Apple Wallet: Pass Type ID certificate (PEM text; "\n" escapes allowed). */
  appleWallet: {
    passTypeId: env.APPLE_PASS_TYPE_ID ?? '',
    teamId: env.APPLE_TEAM_ID ?? '',
    cert: (env.APPLE_PASS_CERT ?? '').replace(/\\n/g, '\n'),
    key: (env.APPLE_PASS_KEY ?? '').replace(/\\n/g, '\n'),
    keyPassphrase: env.APPLE_PASS_KEY_PASSPHRASE ?? '',
    wwdr: (env.APPLE_WWDR_CERT ?? '').replace(/\\n/g, '\n'),
    /** Or simply the .p12 exported from Keychain (base64) and its password. */
    p12: env.APPLE_PASS_P12 ?? '',
    p12Password: env.APPLE_PASS_P12_PASSWORD ?? '',
    /**
     * The reader's public key (P-256, compressed, base64). Set it only once the
     * certificate above is one Apple issued with NFC: iPhones refuse NFC passes signed without it.
     */
    nfcPublicKey: (env.APPLE_NFC_PUBLIC_KEY ?? '').replace(/-----[^-]+-----|\s+/g, ''),
  },
  holdMinutes: 10,
};

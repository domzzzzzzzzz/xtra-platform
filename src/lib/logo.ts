import crypto from 'node:crypto';
import { config } from '../config.js';

/** The venue's logo as a real address: many are stored inline, and email clients do not show those. */
export const logoLink = (v: { id: string; logoUrl?: string | null }) =>
  (!v.logoUrl ? null : v.logoUrl.startsWith('data:') ? `${config.publicAppUrl}/api/public/logo/${v.id}.png?v=${crypto.createHash('sha1').update(v.logoUrl).digest('hex').slice(0, 8)}` : v.logoUrl);

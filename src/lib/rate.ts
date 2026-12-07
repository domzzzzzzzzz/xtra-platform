/**
 * A small in-memory rate limit (one server). Enough to stop someone hammering
 * the WhatsApp code endpoints from one address; per-phone limits live in the
 * database so they hold across restarts.
 */
import type { FastifyRequest } from 'fastify';
import { AppError } from './errors.js';

const hits = new Map<string, number[]>();

/** The caller's address: Cloudflare's header when we are behind it, else Fastify's. */
export const clientIp = (req: FastifyRequest) => String(req.headers['cf-connecting-ip'] ?? req.ip);

/** Throws 429 once `key` was used `max` times in the last `windowMs`. */
export function limit(key: string, max: number, windowMs: number, message = 'Too many tries. Try again in a few minutes.') {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= max) {
    hits.set(key, list);
    throw new AppError(429, 'too_many', message);
  }
  list.push(now);
  hits.set(key, list);
  if (hits.size > 50_000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
}

/** For tests. */
export const resetLimits = () => hits.clear();

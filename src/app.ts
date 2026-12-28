import Fastify, { type FastifyServerOptions } from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import fastifyStatic from '@fastify/static';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { AppError } from './lib/errors.js';
import auth from './modules/auth.js';
import admin from './modules/admin.js';
import venues from './modules/venues.js';
import reservations from './modules/reservations.js';
import tabs from './modules/tabs.js';
import ticketing from './modules/ticketing.js';
import publicRoutes from './modules/public.js';
import passRoutes from './modules/passes.js';
import crm from './modules/crm.js';
import payments from './modules/payments.js';
import automations from './modules/automations.js';
import media, { mediaFiles } from './modules/media.js';
import reports from './modules/reports.js';
import refunds from './modules/refunds.js';
import eventCancel from './modules/event-cancel.js';
import waitlist from './modules/waitlist.js';
import ticketRequests from './modules/ticket-requests.js';
import dailyReport from './modules/daily-report.js';
import kitchen from './modules/kitchen.js';
import shift from './modules/shift.js';
import sittings from './modules/sittings.js';
import promoters from './modules/promoters.js';
import reminders from './modules/reminders.js';
import receipts from './modules/receipts.js';
import service from './modules/service.js';
import tableMenu, { tableMeta } from './modules/table-menu.js';
import fnb from './modules/fnb.js';
import eventFood, { foodMeta } from './modules/event-food.js';
import billing from './modules/billing.js';
import door from './modules/door.js';
import tableWaitlist from './modules/table-waitlist.js';
import transfers from './modules/transfers.js';
import { embedScript, metaFor, withMeta } from './modules/share.js';
import accounts from './modules/accounts.js';
import legal from './modules/legal.js';
import waRepliesRoutes from './modules/wa-replies.js';
import messageCards, { mapLink } from './modules/message-card.js';
import rsvp, { inviteMeta } from './modules/rsvp.js';
import inbox, { unsubscribePage, whatsappWebhook } from './modules/inbox.js';

export async function buildApp(opts: FastifyServerOptions = {}) {
  const app = Fastify({ trustProxy: true, ...opts });
  await app.register(cors, { origin: true });
  await app.register(jwt, { secret: config.jwtSecret });

  // HTML forms (test checkout) post urlencoded.
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) return reply.code(err.statusCode).send({ error: err.code, message: err.message });
    const e = err as { statusCode?: number; message: string; code?: string };
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: 'bad_request', message: e.message });
    // Postgres: invalid uuid in a path
    if (e.code === '22P02') return reply.code(404).send({ error: 'not_found', message: 'Not found' });
    req.log.error(err);
    return reply.code(500).send({ error: 'server_error', message: 'Something went wrong. Please try again.' });
  });

  app.get('/health', async () => ({ ok: true }));

  await app.register(async (api) => {
    for (const m of [auth, admin, venues, sittings, reservations, tabs, ticketing, publicRoutes, passRoutes, crm, automations, media, reports, inbox, refunds, eventCancel, waitlist, dailyReport, accounts, kitchen, shift, promoters, reminders, billing, receipts, door, tableWaitlist, transfers, service, tableMenu, fnb, eventFood, ticketRequests, rsvp, waRepliesRoutes, messageCards]) await api.register(m);
  }, { prefix: '/api' });
  await app.register(payments);
  await app.register(mediaFiles);
  await app.register(legal);
  await app.register(whatsappWebhook);
  await app.register(unsubscribePage);

  // The web app: one page for staff and guests. Guest links open guest screens.
  const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web');
  await app.register(fastifyStatic, { root: webRoot, prefix: '/web/', wildcard: false, index: false });
  // Each start gets a new asset version, so browsers and Cloudflare pick up new CSS/JS after a deploy.
  const version = Date.now().toString(36);
  const load = async (file: string) => (await readFile(path.join(webRoot, file), 'utf8')).replace(/(\/web\/[\w./-]+\.(?:css|js))"/g, `$1?v=${version}"`);
  const html = await load('index.html');
  const page = async (_req: unknown, reply: any) => reply.header('Cache-Control', 'no-cache').type('text/html').send(html);
  for (const route of ['/', '/b/:code', '/p/:token', '/t/:token', '/w/:token', '/o/:code', '/me', '/paid', '/pl/:token', '/r/:token']) app.get(route, page);
  // The QR on a table opens its own light page, so the menu is quick on a phone.
  const tableHtml = await load('table.html');
  const safe = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const titled = (file: string, m: { title: string; color: string } | null) =>
    m ? file.replace(/<title>[^<]*<\/title>/, () => `<title>${safe(m.title)}</title>`).replace('content="#12153f"', () => `content="${safe(m.color)}"`) : file;
  const light = (reply: any, body: string) => reply.header('Cache-Control', 'no-cache').type('text/html').send(body);
  app.get('/q/:token', async (req: any, reply) => light(reply, titled(tableHtml, await tableMeta(req.params.token).catch(() => null))));
  // Event F&B: the guest's page of one event, and each vendor's own screen.
  const foodHtml = await load('food.html'), vendorHtml = await load('vendor.html');
  app.get('/f/:slug', async (req: any, reply) => light(reply, titled(foodHtml, await foodMeta(req.params.slug).catch(() => null))));
  app.get('/v/:token', async (_req, reply) => light(reply.header('Referrer-Policy', 'no-referrer'), vendorHtml));
  // An invitation that asks for a reply. The two buttons in the message open /yes and /no.
  const inviteHtml = await load('invite.html');
  for (const route of ['/i/:token', '/i/:token/:answer']) app.get(route, async (req: any, reply) => light(reply.header('Referrer-Policy', 'no-referrer'), titled(inviteHtml, await inviteMeta(req.params.token).catch(() => null))));
  // Offline mode: the service worker keeps the staff app working when the connection drops.
  app.get('/sw.js', async (_req, reply) => reply.header('Cache-Control', 'no-cache').header('Service-Worker-Allowed', '/').type('application/javascript')
    .send((await readFile(path.join(webRoot, 'sw.js'), 'utf8')).replace('__VERSION__', version)));
  // Venue and event links get their own title, preview picture and schema.org data, for WhatsApp, Instagram and Google.
  const shared = (kind: 'book' | 'event', key: string) => async (req: any, reply: any) => {
    const m = await metaFor(kind, req.params[key]).catch(() => null);
    return reply.header('Cache-Control', 'no-cache').type('text/html').send(m ? withMeta(html, m) : html);
  };
  app.get('/book/:slug', shared('book', 'slug'));
  // Directions button of our messages: the venue's own map link, or a search for its address.
  app.get<{ Params: { venue: string } }>('/go/:venue', async (req, reply) => reply.redirect(await mapLink(req.params.venue)));
  app.get('/e/:eventId', shared('event', 'eventId'));
  app.get('/embed.js', async (_req, reply) => reply.header('Cache-Control', 'public, max-age=3600').type('application/javascript').send(embedScript()));
  return app;
}

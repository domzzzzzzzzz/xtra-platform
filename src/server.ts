import { buildApp } from './app.js';
import { config } from './config.js';
import { runMigrations } from './db/index.js';
import { paymobEnabled, paymobMissing } from './integrations/paymob.js';
import { startHoldSweeper } from './modules/ticketing-service.js';
import { startDepositSweeper } from './modules/deposits.js';
import { startRsvpSweeper } from './modules/rsvp.js';
import { startFoodSweeper } from './modules/event-food.js';
import { startCancelSweeper } from './modules/event-cancel.js';
import { startCampaignScheduler } from './modules/crm.js';
import { startAutomations } from './modules/automations.js';

if (paymobEnabled() && paymobMissing().length) console.error(`[paymob] guests cannot pay online yet, missing: ${paymobMissing().join(', ')}`);

await runMigrations();
const app = await buildApp({ logger: true });
startHoldSweeper();
startDepositSweeper();
startFoodSweeper();
startRsvpSweeper();
startCancelSweeper();
startCampaignScheduler();
startAutomations();
await app.listen({ port: config.port, host: '0.0.0.0' });

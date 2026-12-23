import { afterEach, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { templatePayload } from '../src/integrations/notify.js';
import { ticketReceived, ticketWa } from '../src/modules/guest-messages.js';

const venue = { name: 'Lumen Rooftop' } as Parameters<typeof ticketWa>[0];
const t = { firstName: 'Nour', link: 'abc123', type: 'VIP' };
const google = { issuerId: '1', serviceAccountEmail: 'a@b.c', privateKey: 'k' };

afterEach(() => {
  config.whatsapp.newTemplates.length = 0;
  Object.assign(config.googleWallet, { issuerId: '', serviceAccountEmail: '', privateKey: '' });
});

describe('Add to Wallet in the WhatsApp ticket message', () => {
  it('stays on the approved ticket message until the new one is approved and a wallet is set up', () => {
    expect(ticketWa(venue, t, 'Afro Night', 'Sat').name).toBe('xtra_ticket');
    config.whatsapp.newTemplates.push('xtra_ticket_wallet');
    expect(ticketWa(venue, t, 'Afro Night', 'Sat').name).toBe('xtra_ticket');
    Object.assign(config.googleWallet, google);
    expect(ticketWa(venue, t, 'Afro Night', 'Sat')).toMatchObject({ name: 'xtra_ticket_wallet', button: ['w/abc123', 't/abc123'] });
  });

  it('sends both buttons to Meta in order, also for a ticket from a friend', () => {
    config.whatsapp.newTemplates.push('xtra_ticket_wallet');
    Object.assign(config.googleWallet, google);
    const m = ticketReceived(venue, { to: 'Nour', from: 'Omar', event: 'Afro Night', when: 'Sat', type: 'VIP', link: 'abc123' });
    const buttons = (templatePayload(m.wa!) as any).components.filter((c: any) => c.type === 'button');
    expect(buttons.map((b: any) => [b.index, b.parameters[0].text])).toEqual([['0', 'w/abc123'], ['1', 't/abc123']]);
    expect((templatePayload({ name: 'x', params: [], button: 't/1' }) as any).components).toHaveLength(1);
  });
});

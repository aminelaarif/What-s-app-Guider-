// Shared helpers for tests that need a connected (fake) WhatsApp number.
import { registerUser, waitFor } from './testApp.js';
import { createInboundService } from '../../src/modules/messaging/inbound.service.js';
import { createLogger } from '../../src/lib/logger.js';

export const waBase = (u) => `/api/v1/businesses/${u.businessId}/whatsapp`;
export const inboxBase = (u) => `/api/v1/businesses/${u.businessId}/conversations`;

export async function connectedAccount(t, gw, { phone = '21698000000', owner } = {}) {
  const user = owner ?? (await registerUser(t.app));
  const status = async (id) => (await t.prisma.whatsapp_sessions.findFirst({ where: { whatsapp_account_id: id } }))?.status;
  const created = await user.agent.post(`${waBase(user)}/accounts`).set('X-CSRF-Token', user.csrf).send({});
  const id = created.body.account.id;
  await user.agent.post(`${waBase(user)}/accounts/${id}/connect`).set('X-CSRF-Token', user.csrf).send({});
  await waitFor(async () => (await status(id)) === 'QR_PENDING', { message: 'QR' });
  await gw.provider.simulateScan(id, phone);
  await waitFor(async () => (await status(id)) === 'CONNECTED', { message: 'connected' });
  return { owner: user, id };
}

let seq = 0;
// A message as the gateway sends it (after normalization).
export function gatewayMessage(accountId, overrides = {}) {
  seq += 1;
  return {
    accountId,
    providerMessageId: `false_21655123456@c.us_SEQ${seq}${Math.random().toString(16).slice(2, 8)}`,
    direction: 'inbound',
    senderType: 'customer',
    customer: { waId: '21655123456@c.us', phone: '+21655123456', profileName: 'Sami' },
    type: 'text',
    body: 'Aslema',
    media: null,
    quotedProviderMessageId: null,
    timestamp: new Date().toISOString(),
    ...overrides,
  };
}

export function customer(n, name) {
  const digits = `2165500${String(n).padStart(4, '0')}`;
  return { waId: `${digits}@c.us`, phone: `+${digits}`, profileName: name ?? `Customer ${n}` };
}

export function inboundService(t) {
  return createInboundService({ broker: t.broker, logger: createLogger('test'), deliveryQueue: t.deliveryQueue });
}

// What n8n receives for an event: the stored payload + the number's settings
// and the last messages, which the delivery worker adds when it sends.
export async function deliveredPayload(event) {
  const { decisionPartsForEvent } = await import('../../src/modules/automation/decisionSettings.js');
  return { ...event.payload, ...(await decisionPartsForEvent(event)) };
}

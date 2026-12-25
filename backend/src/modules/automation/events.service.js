// Events for n8n (docs/03 §9.1). The event row is written in the SAME
// transaction as the message (the "outbox" pattern): if the message exists,
// its event exists, even if the API crashes right after the commit.
//
// The stored payload never contains the context token. A fresh token is added
// by the delivery worker each time it sends, so a retried event still carries a
// valid 15-minute token.
import { randomUUID } from 'node:crypto';
import { prisma } from '../../lib/db.js';
import * as businessesRepo from '../businesses/businesses.repository.js';
import * as eventsRepo from './webhookEvents.repository.js';
import { checkFlood } from '../flood/flood.service.js';

// 2.0 (AI in n8n): the backend no longer analyses the text (no normalized text,
// no language guesses, no flags). The webhook carries the number's settings
// instead (decisionSettings.js, added at delivery) and n8n decides.
export const SCHEMA_VERSION = '2.0';

const iso = (value) => (value ? new Date(value).toISOString() : null);

function contextParts({ business, account, customer, conversation, isNewCustomer = false }) {
  return {
    business: {
      id: business.id,
      name: business.name,
      timezone: business.timezone,
      default_language: business.default_language,
      enabled_languages: business.enabled_languages,
      automation_enabled: business.automation_enabled,
    },
    whatsapp_account: {
      id: account.id,
      label: account.label,
      provider: account.provider,
      phone_number: account.phone_number ?? null,
    },
    customer: {
      id: customer.id,
      phone_number: customer.phone_number ?? null,
      name: customer.display_name || customer.profile_name || null,
      // Every name older messages may hold: n8n hides them from Gemini.
      names: [...new Set([customer.display_name, customer.profile_name, ...(customer.former_names ?? [])].filter(Boolean))],
      language: customer.language ?? null,
      is_new: Boolean(isNewCustomer),
      is_blocked: customer.is_blocked,
    },
    conversation: {
      id: conversation.id,
      status: conversation.status,
      handling_mode: conversation.handling_mode,
      assigned_member_id: conversation.assigned_member_id ?? null,
    },
  };
}

// Why an event is recorded but not sent (a flood is checked after these).
function skipReason({ business, customer, conversation }) {
  if (!business.automation_enabled) return 'automation_off';
  if (customer.is_blocked) return 'customer_blocked';
  if (conversation.handling_mode === 'human') return 'human_mode';
  return null;
}

// Called inside the inbound transaction, for customer messages only.
// Returns { event, floodPause }: the event row (status pending or skipped), and
// the pause this message just started (flood.service.js), or null.
export async function recordMessageReceived(trx, { businessId, account, customer, conversation, message }) {
  const business = await businessesRepo.findById(businessId, { trx });
  const id = randomUUID();
  const parts = { business, account, customer, conversation, isNewCustomer: customer.is_new };
  const payload = {
    schema_version: SCHEMA_VERSION,
    event_id: id,
    event_type: 'message.received',
    occurred_at: iso(message.created_at ?? new Date()),
    ...contextParts(parts),
    message: {
      id: message.id,
      provider_message_id: message.provider_message_id,
      type: message.type,
      text: message.body ?? null,
      media: message.media ? { mimetype: message.media.mimetype ?? null, filename: message.media.filename ?? null } : null,
      quoted_message_id: message.quoted_provider_message_id ?? null,
      timestamp: iso(message.provider_timestamp),
    },
  };
  let reason = skipReason(parts);
  let floodPause = null;
  // Only when the bot would answer: spam protection has nothing to stop otherwise.
  if (!reason) {
    const flood = await checkFlood(trx, { businessId, conversation, at: message.provider_timestamp });
    if (flood.paused) reason = 'flood_paused';
    floodPause = flood.started;
  }
  const event = await eventsRepo.insertEvent(
    businessId,
    {
      id,
      eventType: 'message.received',
      idempotencyKey: `msg:${message.id}`,
      conversationId: conversation.id,
      messageId: message.id,
      payload,
      status: reason ? 'skipped' : 'pending',
      skipReason: reason,
    },
    { trx },
  );
  return { event, floodPause };
}

// Fresh context for GET /internal/v1/context: same shape as the event, without
// the message. Returns null if the conversation isn't in this business.
export async function loadContext(businessId, conversationId) {
  const conversation = await prisma.conversations.findFirst({ where: { business_id: businessId, id: conversationId } });
  if (!conversation) return null;
  const [business, customer, account] = await Promise.all([
    businessesRepo.findById(businessId),
    prisma.customers.findFirst({ where: { business_id: businessId, id: conversation.customer_id } }),
    prisma.whatsapp_accounts.findFirst({ where: { business_id: businessId, id: conversation.whatsapp_account_id } }),
  ]);
  if (!business || !customer || !account) return null;
  return { schema_version: SCHEMA_VERSION, ...contextParts({ business, account, customer, conversation }) };
}

// Events for n8n (docs/03 §9.1). The event row is written in the SAME
// transaction as the message (the "outbox" pattern): if the message exists,
// its event exists, even if the API crashes right after the commit.
//
// The stored payload never contains the context token. A fresh token is added
// by the delivery worker each time it sends, so a retried event still carries a
// valid 15-minute token.
import { randomUUID } from 'node:crypto';
import { prisma } from '../../lib/db.js';
import { normalize } from '../../lib/textNormalize.js';
import * as businessesRepo from '../businesses/businesses.repository.js';
import * as eventsRepo from './webhookEvents.repository.js';

export const SCHEMA_VERSION = '1.0';

// Flags that later milestones compute (welcome M8, opening hours M9). Until
// then they hold values that make n8n do nothing extra.
function flagsFor() {
  return { needs_welcome: false, is_open_now: true, away_allowed: false, fallback_allowed: false };
}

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
      provider: account.provider,
      phone_number: account.phone_number ?? null,
    },
    customer: {
      id: customer.id,
      phone_number: customer.phone_number ?? null,
      name: customer.display_name || customer.profile_name || null,
      language: customer.language ?? null,
      is_new: Boolean(isNewCustomer),
      is_blocked: customer.is_blocked,
    },
    conversation: {
      id: conversation.id,
      status: conversation.status,
      handling_mode: conversation.handling_mode,
      assigned_member_id: conversation.assigned_member_id ?? null,
      automation_state: conversation.automation_state ?? {},
    },
    flags: flagsFor(),
  };
}

// Why an event is recorded but not sent. Human mode arrives with M12.
function skipReason({ business, customer, conversation }) {
  if (!business.automation_enabled) return 'automation_off';
  if (customer.is_blocked) return 'customer_blocked';
  if (conversation.handling_mode === 'human') return 'human_mode';
  return null;
}

// Called inside the inbound transaction, for customer messages only.
// Returns the event row (status pending or skipped).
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
      text_normalized: message.body ? normalize(message.body) : '',
      media: message.media ? { mimetype: message.media.mimetype ?? null, filename: message.media.filename ?? null } : null,
      quoted_message_id: message.quoted_provider_message_id ?? null,
      timestamp: iso(message.provider_timestamp),
    },
  };
  const reason = skipReason(parts);
  return eventsRepo.insertEvent(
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

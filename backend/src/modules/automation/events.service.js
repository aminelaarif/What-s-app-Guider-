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
import { detectLanguage, languageRequest, parseLanguageChoice } from '../../lib/languageDetect.js';
import * as businessesRepo from '../businesses/businesses.repository.js';
import * as welcomeRepo from '../welcome/welcome.repository.js';
import { welcomeStep } from '../welcome/welcome.service.js';
import { availabilityFor, awayDecision } from '../availability/availability.service.js';
import * as eventsRepo from './webhookEvents.repository.js';

export const SCHEMA_VERSION = '1.0';

// Flags: decisions the backend makes so n8n doesn't have to.
// needs_welcome (M8): never welcomed on this number, and the business has a
// welcome text switched on. welcome_step (M8): what to do about it now:
// 'none', 'ask_language' (send the numbered language list) or 'welcome'.
// is_open_now / away_kind / away_allowed (M9): the opening hours of THIS
// number (its own, or the shared ones), and whether an away message should go
// out now (closed or manual away, a text exists, none sent recently).
// replies_allowed (M10): FAQs and keyword rules may answer now: the number is
// open, or its settings say to keep answering while closed or away.
// fallback (M10) still holds a value that makes n8n do nothing extra.
async function flagsFor({ business, account, customer, conversation, language = {}, availability }, { trx } = {}) {
  const templates = await welcomeRepo.listForBusiness(business.id, { trx });
  const step = welcomeStep({ business, customer, conversation, templates, languageRequest: language.request, languageChoice: language.choice });
  const needsWelcome = !customer.welcomed_at && templates.some((t) => t.is_enabled && t.body.trim());
  const away = awayDecision({
    availability,
    conversation,
    language: language.request ?? language.choice ?? customer.language ?? language.detected ?? business.default_language,
    defaultLanguage: business.default_language,
  });
  return {
    needs_welcome: needsWelcome,
    welcome_step: step,
    is_open_now: availability.status.isOpen,
    away_kind: away.kind,
    away_allowed: away.allowed,
    away_skip_reason: away.reason,
    replies_allowed: !availability.status.awayKind || availability.settings.repliesWhenClosed,
    fallback_allowed: false,
  };
}

// The language facts about a message (M8, for workflow 10). Each is one of the
// business's enabled languages, or null.
//   detected: a guess from the words ("Bonjour, combien…" → fr)
//   request:  the message IS a language name ("français", "english", "tounsi")
//   choice:   the answer to the language list we sent ("2" → the 2nd language listed)
function messageLanguage(business, conversation, body) {
  if (!body) return { detected: null, request: null, choice: null };
  const state = conversation.automation_state ?? {};
  const options = state.awaiting === 'language_choice' ? (state.options ?? []).filter((l) => business.enabled_languages.includes(l)) : [];
  return {
    detected: detectLanguage(body, business.enabled_languages),
    request: languageRequest(body, business.enabled_languages),
    choice: options.length ? parseLanguageChoice(body, options) : null,
  };
}

const iso = (value) => (value ? new Date(value).toISOString() : null);

async function contextParts({ business, account, customer, conversation, isNewCustomer = false, language }, { trx } = {}) {
  const availability = await availabilityFor(business, account.id, { trx });
  const status = availability.status;
  return {
    business: {
      id: business.id,
      name: business.name,
      timezone: business.timezone,
      default_language: business.default_language,
      enabled_languages: business.enabled_languages,
      automation_enabled: business.automation_enabled,
    },
    // M9: opening hours of this number (its own settings or the shared ones).
    hours: {
      state: status.state,
      is_open: status.isOpen,
      is_away: status.isAway,
      closes_at: iso(status.closesAt),
      next_open_at: iso(status.nextOpenAt),
      away_until: iso(status.awayUntil),
      holiday: status.holiday?.name ?? null,
      uses_shared_settings: availability.usesShared,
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
    flags: await flagsFor({ business, account, customer, conversation, language, availability }, { trx }),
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
  const language = messageLanguage(business, conversation, message.body);
  const parts = { business, account, customer, conversation, isNewCustomer: customer.is_new, language };
  const payload = {
    schema_version: SCHEMA_VERSION,
    event_id: id,
    event_type: 'message.received',
    occurred_at: iso(message.created_at ?? new Date()),
    ...(await contextParts(parts, { trx })),
    message: {
      id: message.id,
      provider_message_id: message.provider_message_id,
      type: message.type,
      text: message.body ?? null,
      text_normalized: message.body ? normalize(message.body) : '',
      // M8, for workflow 10 (Customer Identification): see messageLanguage().
      detected_language: language.detected,
      language_request: language.request,
      language_choice: language.choice,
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
  return { schema_version: SCHEMA_VERSION, ...(await contextParts({ business, account, customer, conversation })) };
}

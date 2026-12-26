// Everything n8n needs to decide what to do with a customer message, for the
// WhatsApp number the customer wrote to (webhook schema 2.0, `settings` and
// `recent_messages`).
//
// The backend doesn't read the message. It hands n8n the number's settings,
// already resolved (the number's own, else the shared "All numbers" ones) and
// with placeholders filled, and n8n decides: fixed checks first (human mode,
// closed hours, the language list), then Google Gemini, or the keyword
// fallback when Gemini is off, failing or rate-limited.
//
// Built when the webhook is SENT, not when the event is saved: a retried event
// carries today's settings, and the events table doesn't keep a copy of every
// FAQ for every message.
import { prisma } from '../../lib/db.js';
import * as businessesRepo from '../businesses/businesses.repository.js';
import { fillTemplate } from '../../lib/template.js';
import * as welcomeRepo from '../welcome/welcome.repository.js';
import { MAX_LANGUAGE_ASKS, menuLanguages } from '../welcome/welcome.service.js';
import { availabilityFor, awayRecentlySent, backAtText, fillAwayText } from '../availability/availability.service.js';
import { loadForNumber } from '../replies/replies.service.js';
import { settingsFor as handoffSettingsFor } from '../handoff/handoff.service.js';
import { settingsFor as aiSettingsFor } from '../ai/ai.service.js';
import { decisionPart as ordersPart } from '../orders/orders.service.js';
import { decisionPart as menuPart } from '../menus/menus.service.js';
import { botText } from './botTexts.js';
import { numberIsFlooded } from '../flood/flood.service.js';

export const RECENT_MESSAGES = 6;

const iso = (value) => (value ? new Date(value).toISOString() : null);
const byLanguage = (entries) => Object.fromEntries(entries.filter(([, text]) => text && text.trim()));

// The last messages before this one, oldest first, text only: no names, no phone numbers.
async function recentMessages(businessId, conversationId, beforeMessageId) {
  const current = beforeMessageId
    ? await prisma.messages.findFirst({ where: { business_id: businessId, id: beforeMessageId }, select: { provider_timestamp: true } })
    : null;
  const rows = await prisma.messages.findMany({
    where: {
      business_id: businessId,
      conversation_id: conversationId,
      type: 'text',
      body: { not: null },
      ...(beforeMessageId ? { id: { not: beforeMessageId } } : {}),
      ...(current ? { provider_timestamp: { lte: current.provider_timestamp } } : {}),
    },
    orderBy: [{ provider_timestamp: 'desc' }, { id: 'desc' }],
    take: RECENT_MESSAGES,
    select: { direction: true, sender_type: true, body: true, provider_timestamp: true },
  });
  return rows.reverse().map((m) => ({
    from: m.direction === 'inbound' ? 'customer' : m.sender_type === 'agent' ? 'team' : 'bot',
    text: m.body.slice(0, 1000),
    at: iso(m.provider_timestamp),
  }));
}

// The `settings` block. business/account/customer/conversation are database rows.
// account null = the shared "All numbers" settings (the dashboard's test tool).
export async function buildDecisionSettings({ business, account = null, customer = {}, conversation = {} }) {
  const accountId = account?.id ?? null;
  const values = { customer_name: customer.display_name || customer.profile_name, business_name: business.name };
  const [templates, availability, items, handoff, ai, orders, menu] = await Promise.all([
    welcomeRepo.listForBusiness(business.id),
    availabilityFor(business, accountId),
    loadForNumber(business.id, accountId),
    handoffSettingsFor(business.id, accountId),
    aiSettingsFor(business.id, accountId),
    ordersPart({ business, accountId, customer, conversation, languages: business.enabled_languages }),
    menuPart({ business, accountId, customer, conversation, languages: business.enabled_languages }),
  ]);
  const languages = business.enabled_languages;
  const status = availability.status;
  const state = conversation.automation_state ?? {};
  const welcomeTexts = templates.filter((t) => t.is_enabled && t.body.trim() && languages.includes(t.language));

  return {
    languages: {
      default: business.default_language,
      enabled: languages,
      // "Got it, I'll answer you in French from now on." (sent when the customer picks a language and nothing else goes out)
      confirmations: byLanguage(languages.map((l) => [l, botText('languageSaved', l)])),
    },
    hours: {
      state: status.state,
      is_open: status.isOpen,
      away_kind: status.awayKind ?? null,
      closes_at: iso(status.closesAt),
      next_open_at: iso(status.nextOpenAt),
      // The same in words, per language, while closed or away: "tomorrow at 09:00".
      back_at: byLanguage(languages.map((l) => [l, backAtText(business, status, l)])),
      away_until: iso(status.awayUntil),
      holiday: status.holiday?.name ?? null,
      // FAQs and keyword rules may still answer while closed or away.
      replies_when_closed: availability.settings.repliesWhenClosed,
      timezone: business.timezone,
      uses_shared_settings: availability.usesShared,
    },
    away: {
      kind: status.awayKind ?? null,
      interval_minutes: availability.settings.awayIntervalMinutes,
      recently_sent: awayRecentlySent(conversation, availability.awayLimit),
      texts: byLanguage(availability.awayTexts.map((m) => [m.language, fillAwayText(m.body, { language: m.language, business, customerName: values.customer_name, status })])),
      // Added by n8n when the bot keeps answering while away.
      assistant_note: status.awayKind ? byLanguage(languages.map((l) => [l, botText('awayAssistant', l)])) : {},
      assistant_note_answering: status.awayKind ? byLanguage(languages.map((l) => [l, botText('awayAssistantAnswering', l)])) : {},
    },
    welcome: {
      welcomed: Boolean(customer.welcomed_at),
      ask_language: Boolean(business.welcome_ask_language),
      // Languages the numbered list offers (those with a welcome text), default first.
      menu_options: menuLanguages(business, templates),
      awaiting_language_choice: state.awaiting === 'language_choice',
      asked_options: state.awaiting === 'language_choice' ? (state.options ?? []).filter((l) => languages.includes(l)) : [],
      ask_count: state.awaiting === 'language_choice' ? state.ask_count ?? 1 : 0,
      max_asks: MAX_LANGUAGE_ASKS,
      texts: byLanguage(welcomeTexts.map((t) => [t.language, fillTemplate(t.body, values)])),
    },
    handoff: {
      send_message: handoff.settings.sendMessage,
      auto_resume_hours: handoff.settings.autoResumeHours,
    },
    keyword_rules: items.rules.map((r) => ({
      id: r.id,
      name: r.name,
      keywords: r.keywords,
      keywords_normalized: r.keywordsNormalized,
      match_type: r.matchType,
      priority: r.priority,
      action: r.actionType,
      own_number: r.accountId !== null,
      created_at: iso(r.createdAt),
      replies: byLanguage(r.replies.filter((x) => languages.includes(x.language)).map((x) => [x.language, fillTemplate(x.body, values)])),
    })),
    faqs: items.faqs.map((f) => ({
      id: f.id,
      keywords: f.keywords,
      keywords_normalized: f.keywordsNormalized,
      match_type: f.matchType,
      priority: f.priority,
      own_number: f.accountId !== null,
      created_at: iso(f.createdAt),
      texts: Object.fromEntries(f.translations
        .filter((t) => languages.includes(t.language) && t.answer.trim())
        .map((t) => [t.language, { question: t.question, answer: fillTemplate(t.answer, values) }])),
    })),
    // Off: only the order words, so a customer who wants to buy goes to the team.
    orders,
    // The numbered menu, and what the customer has in front of them.
    menu,
    ai: {
      enabled: ai.settings.enabled,
      business_description: ai.settings.businessDescription,
      instructions: ai.settings.instructions,
      min_confidence: ai.settings.minConfidence,
      handoff_when_unsure: ai.settings.handoffWhenUnsure,
      extract_fields: ai.settings.extractFields,
      uses_shared_settings: ai.usesShared,
    },
  };
}

// For the delivery worker: the event's conversation → { settings, recent_messages }, or null if it's gone.
export async function decisionPartsForEvent(event) {
  if (!event.conversation_id) return null;
  const conversation = await prisma.conversations.findFirst({ where: { business_id: event.business_id, id: event.conversation_id } });
  if (!conversation) return null;
  const [business, customer, account] = await Promise.all([
    businessesRepo.findById(event.business_id),
    prisma.customers.findFirst({ where: { business_id: event.business_id, id: conversation.customer_id } }),
    prisma.whatsapp_accounts.findFirst({ where: { business_id: event.business_id, id: conversation.whatsapp_account_id } }),
  ]);
  if (!business || !customer || !account) return null;
  const [settings, recent] = await Promise.all([
    buildDecisionSettings({ business, account, customer, conversation }),
    recentMessages(event.business_id, conversation.id, event.message_id),
  ]);
  // Spam protection: too many messages on the whole number → keyword rules and
  // FAQs only. Same path as "AI switched off", so n8n needs no special case.
  if (settings.ai.enabled && (await numberIsFlooded(event, account.id))) settings.ai.enabled = false;
  return { settings, recent_messages: recent };
}

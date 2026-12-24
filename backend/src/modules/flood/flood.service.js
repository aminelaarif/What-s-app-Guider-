// Spam protection: a customer who sends too many messages stops getting
// automatic answers for a while.
//
//   over the limit        → the bot is paused in that chat (15 min by default)
//                           and the customer gets one short message
//                           and is marked as a spammer (a label for the team)
//   while paused          → messages are stored and shown in the inbox as usual,
//                           but not sent to n8n (skip_reason flood_paused): no
//                           Gemini call, no reply. Still flooding = longer pause
//   pause over, or a member presses "Let the bot answer" → counting starts again
//
// The limits are per WhatsApp number (its own, else the shared ones). They use
// the messages table, so they survive a restart and need no extra Redis keys.
//
// Second limit, for many senders at once: above number_max_per_minute the bot
// keeps answering on that number, but with keyword rules and FAQs only.
import { transaction } from '../../lib/db.js';
import { errors } from '../../lib/errors.js';
import { LANGUAGES } from '../../lib/languages.js';
import * as audit from '../audit/audit.service.js';
import { botText } from '../automation/botTexts.js';
import * as businessesRepo from '../businesses/businesses.repository.js';
import * as handoffRepo from '../handoff/handoff.repository.js';
import * as conversationsRepo from '../messaging/conversations.repository.js';
import { publishConversation } from '../messaging/realtime.js';
import * as repo from './flood.repository.js';

// Used until the business saves its own (same values as the table's defaults).
export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true, maxPerMinute: 10, maxPerHour: 60, pauseMinutes: 15, sendNotice: true, messages: {}, numberMaxPerMinute: 60,
});

export function toSettingsDto(row) {
  if (!row) return { ...DEFAULT_SETTINGS, messages: {} };
  const messages = {};
  for (const language of LANGUAGES) {
    const text = row.messages?.[language];
    if (typeof text === 'string' && text.trim()) messages[language] = text;
  }
  return {
    enabled: row.enabled,
    maxPerMinute: row.max_per_minute,
    maxPerHour: row.max_per_hour,
    pauseMinutes: row.pause_minutes,
    sendNotice: row.send_notice,
    messages,
    numberMaxPerMinute: row.number_max_per_minute,
  };
}

// The settings that apply on a number: its own, else the shared ones, else the defaults.
// accountId null = the shared settings themselves.
export async function settingsFor(businessId, accountId, { trx } = {}) {
  const { shared, own } = await repo.findSettingsRows(businessId, accountId, { trx });
  return { usesShared: !own, hasOwn: Boolean(own), settings: toSettingsDto(own ?? shared) };
}

// Called inside the inbound transaction, after the message was stored. The
// conversation row is locked there, so two messages can't both start a pause.
// at: when the customer sent the message.
// Returns { paused, started }: started = { until, settings } only for the
// message that starts the pause (the one that gets the notice).
export async function checkFlood(trx, { businessId, conversation, at }) {
  const { settings } = await settingsFor(businessId, conversation.whatsapp_account_id, { trx });
  if (!settings.enabled) return { paused: false, started: null };

  const alreadyPaused = conversation.bot_paused_until > new Date();
  const counts = await repo.countMessages(trx, businessId, conversation.id, {
    at, countedFrom: alreadyPaused ? null : conversation.flood_counted_from,
  });
  if (alreadyPaused) {
    // Only the last minute decides here: the hour still holds the first flood.
    if (counts.minute > settings.maxPerMinute) await repo.pause(trx, businessId, conversation.id, settings.pauseMinutes);
    return { paused: true, started: null };
  }
  if (counts.minute <= settings.maxPerMinute && counts.hour <= settings.maxPerHour) return { paused: false, started: null };

  const until = await repo.pause(trx, businessId, conversation.id, settings.pauseMinutes);
  await repo.recordFlood(trx, businessId, conversation.customer_id);
  await handoffRepo.addHistory(trx, businessId, conversation.id, { action: 'bot_paused', actorType: 'system', note: 'flood' });
  return { paused: true, started: { until, settings } };
}

// "We got your messages...": in the customer's language when the business wrote
// one, else its default language, else the platform's own text.
export async function sendFloodNotice({ outbound, businessId, customer, conversationId, event, settings }) {
  if (!settings.sendNotice) return;
  const business = await businessesRepo.findById(businessId);
  const language = customer.language ?? business.default_language;
  const text = settings.messages[language] ?? settings.messages[business.default_language] ?? botText('floodPaused', language);
  await outbound.sendText(businessId, conversationId, {
    body: text,
    senderType: 'automation',
    automationSource: 'flood',
    webhookEventId: event.id,
    idempotencyKey: `flood:${event.id}`,
  });
}

// Is the whole number getting more messages than its limit?
export async function numberIsFlooded(event, accountId) {
  const { settings } = await settingsFor(event.business_id, accountId);
  if (!settings.enabled) return false;
  return (await repo.countForwarded(event.business_id, accountId, { eventId: event.id })) > settings.numberMaxPerMinute;
}

// How many automatic replies one conversation may get in a minute: one per
// message the customer is allowed to send, plus the welcome and the away
// message (sent once), and never less than 5.
const MIN_REPLIES = 5;
export async function maxRepliesPerMinute(businessId, accountId) {
  const { settings } = await settingsFor(businessId, accountId);
  return settings.enabled ? Math.max(MIN_REPLIES, settings.maxPerMinute + 2) : MIN_REPLIES;
}

export function createFloodService({ broker }) {
  return {
    // "Mark as spammer" / "Not a spammer". The next flood marks them again.
    async setSpam(businessId, conversationId, spam, { membership, req }) {
      const current = await conversationsRepo.findWithCustomer(businessId, conversationId);
      if (!current) throw errors.notFound('Conversation');
      await transaction(async (trx) => {
        if (!(await repo.setSpam(trx, businessId, current.customer_id, spam))) return;
        await handoffRepo.addHistory(trx, businessId, conversationId, {
          action: spam ? 'marked_spam' : 'unmarked_spam', actorType: 'member', actorMemberId: membership.id,
        });
        await audit.record({
          businessId, actorUserId: req.user.id, action: spam ? 'customer.mark_spam' : 'customer.unmark_spam', targetType: 'customer', targetId: current.customer_id, req,
        }, { trx });
      });
      await publishConversation(broker, businessId, conversationId);
      return conversationsRepo.findWithCustomer(businessId, conversationId);
    },

    // "Let the bot answer": ends the pause now. Not paused = no change.
    async unpause(businessId, conversationId, { membership, req }) {
      if (!(await conversationsRepo.findWithCustomer(businessId, conversationId))) throw errors.notFound('Conversation');
      await transaction(async (trx) => {
        if (!(await repo.unpause(trx, businessId, conversationId))) return;
        await handoffRepo.addHistory(trx, businessId, conversationId, { action: 'bot_unpaused', actorType: 'member', actorMemberId: membership.id });
        await audit.record({
          businessId, actorUserId: req.user.id, action: 'conversation.unpause_bot', targetType: 'conversation', targetId: conversationId, req,
        }, { trx });
      });
      await publishConversation(broker, businessId, conversationId);
      return conversationsRepo.findWithCustomer(businessId, conversationId);
    },
  };
}

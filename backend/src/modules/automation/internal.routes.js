// /internal/v1: the API n8n calls. Mounted only on the internal app (port 3001,
// never published by Docker). See docs/03 §9.2 and §10.
import { Router } from 'express';
import { AppError, errors } from '../../lib/errors.js';
import { validate } from '../../middleware/validate.js';
import { requireContextToken, requireInternalKey } from './internal.auth.js';
import {
  ackBody, awayQuery, customerLanguageBody, errorBody, faqsQuery, handoffBody, internalIdempotencyKey, matchBody, sendBody, welcomeQuery, workflowErrorBody,
} from './internal.schemas.js';
import { loadContext } from './events.service.js';
import * as eventsRepo from './webhookEvents.repository.js';
import { botText, languageMenuText } from './botTexts.js';
import { prisma } from '../../lib/db.js';
import * as welcomeRepo from '../welcome/welcome.repository.js';
import { fillPlaceholders, menuLanguages, pickTemplate } from '../welcome/welcome.service.js';
import { availabilityFor, awayDecision, fillAwayText } from '../availability/availability.service.js';
import { loadMatchable, matchMessage, pickText, toItem } from '../replies/replies.service.js';
import * as repliesRepo from '../replies/replies.repository.js';
import { transaction } from '../../lib/db.js';
import * as handoffRepo from '../handoff/handoff.repository.js';
import { handoffText, settingsFor, toHuman } from '../handoff/handoff.service.js';
import * as messagesRepo from '../messaging/messages.repository.js';
import { publishConversation } from '../messaging/realtime.js';
import { fillTemplate } from '../../lib/template.js';

// automation_source of a reply → which counter its automation_ref belongs to (M10).
const REF_KINDS = { faq: 'faq', keyword: 'keyword' };

// The customer of the token's conversation (the token decides, never the body).
async function tokenCustomer(ctx) {
  const conversation = await prisma.conversations.findFirst({
    where: { business_id: ctx.businessId, id: ctx.conversationId },
    select: { customer_id: true },
  });
  if (!conversation) throw errors.notFound('Conversation');
  return prisma.customers.findFirst({ where: { business_id: ctx.businessId, id: conversation.customer_id } });
}

// The token's conversation with its customer, and the opening hours of its number (M9).
async function tokenConversationAvailability(ctx) {
  const conversation = await prisma.conversations.findFirst({ where: { business_id: ctx.businessId, id: ctx.conversationId } });
  if (!conversation) throw errors.notFound('Conversation');
  const [customer, availability] = await Promise.all([
    prisma.customers.findFirst({ where: { business_id: ctx.businessId, id: conversation.customer_id } }),
    availabilityFor(ctx.business, conversation.whatsapp_account_id),
  ]);
  return { conversation, customer, availability };
}

export function internalRouter({ outbound, limiters, logger, broker }) {
  const router = Router();

  // No token: lets n8n check the backend is up.
  router.get('/health', (_req, res) => res.json({ status: 'ok' }));

  router.use(requireInternalKey);

  // n8n's error workflow (90) has no context token, so no business: logged only.
  router.post('/automation/workflow-errors', validate({ body: workflowErrorBody }), (req, res) => {
    logger.error({ n8n: req.body }, 'n8n workflow failed');
    res.status(202).json({ logged: true });
  });

  router.use(requireContextToken);

  router.get('/context', async (req, res) => {
    const context = await loadContext(req.ctx.businessId, req.ctx.conversationId);
    if (!context) throw errors.notFound('Conversation');
    res.json({ event_id: req.ctx.eventId, ...context });
  });

  // M8: the welcome text to send, in `language` if the business wrote one,
  // otherwise in its default language (see welcome.service.js), placeholders filled.
  router.get('/welcome', validate({ query: welcomeQuery }), async (req, res) => {
    const business = req.ctx.business;
    const [customer, templates] = await Promise.all([tokenCustomer(req.ctx), welcomeRepo.listForBusiness(business.id)]);
    const template = pickTemplate(templates, {
      language: req.validatedQuery.language ?? customer?.language ?? business.default_language,
      defaultLanguage: business.default_language,
    });
    if (!template) throw new AppError(404, 'NO_WELCOME_MESSAGE', 'This business has no welcome message switched on.');
    res.json({
      language: template.language,
      text: fillPlaceholders(template.body, {
        customerName: customer?.display_name || customer?.profile_name,
        businessName: business.name,
      }),
      already_welcomed: Boolean(customer?.welcomed_at),
    });
  });

  // M9: the away message to send now, for the number of the token's conversation.
  // { send: true, kind, language, text } or { send: false, kind, reason }
  // (reason: 'open', 'no_text' or 'recently_sent').
  router.get('/away', validate({ query: awayQuery }), async (req, res) => {
    const business = req.ctx.business;
    const { conversation, customer, availability } = await tokenConversationAvailability(req.ctx);
    const language = req.validatedQuery.language ?? customer?.language ?? business.default_language;
    const decision = awayDecision({ availability, conversation, language, defaultLanguage: business.default_language });
    if (!decision.allowed) return res.json({ send: false, kind: decision.kind, reason: decision.reason });
    res.json({
      send: true,
      kind: decision.kind,
      language: decision.message.language,
      text: fillAwayText(decision.message.body, {
        language: decision.message.language,
        business,
        customerName: customer?.display_name || customer?.profile_name,
        status: availability.status,
      }),
    });
  });

  // M10: which keyword rule or FAQ answers this message, on the number of the
  // token's conversation, with the reply text in `language` (else the
  // customer's saved language, else the business default) and placeholders filled.
  // { matched: false } or { matched: true, kind: 'keyword' | 'faq', id, label,
  //   keyword, action_type, reply: { language, text, fell_back } }.
  // Rules beat FAQs; see replies/matcher.js for the full order. Nothing is counted
  // here: the counter goes up when the reply is sent (automation_ref).
  router.post('/automation/match', validate({ body: matchBody }), async (req, res) => {
    const business = req.ctx.business;
    const conversation = await prisma.conversations.findFirst({ where: { business_id: business.id, id: req.ctx.conversationId } });
    if (!conversation) throw errors.notFound('Conversation');
    const customer = await prisma.customers.findFirst({ where: { business_id: business.id, id: conversation.customer_id } });
    const language = req.body.language ?? customer?.language ?? business.default_language;
    const result = await matchMessage(business, {
      accountId: conversation.whatsapp_account_id,
      text: req.body.text,
      language,
      customerName: customer?.display_name || customer?.profile_name,
    });
    const w = result.winner;
    // A handoff rule (M12) may have no text of its own: it still wins.
    if (!w || (!w.reply && w.actionType !== 'handoff')) return res.json({ matched: false, text_normalized: result.textNormalized });
    res.json({
      matched: true,
      kind: w.kind,
      id: w.id,
      label: w.label,
      keyword: w.keyword,
      action_type: w.kind === 'keyword' ? w.actionType : 'faq_answer',
      reply: w.reply ? { language: w.reply.language, text: w.reply.text, fell_back: w.reply.fellBack } : null,
      other_matches: result.candidates.length - 1,
      text_normalized: result.textNormalized,
    });
  });

  // M10: every enabled FAQ that answers on this conversation's number, in
  // `language` (else the customer's, else the default; each FAQ falls back to
  // the languages it has). For workflows with their own logic, like the AI step later.
  router.get('/faqs', validate({ query: faqsQuery }), async (req, res) => {
    const business = req.ctx.business;
    const conversation = await prisma.conversations.findFirst({ where: { business_id: business.id, id: req.ctx.conversationId } });
    if (!conversation) throw errors.notFound('Conversation');
    const customer = await prisma.customers.findFirst({ where: { business_id: business.id, id: conversation.customer_id } });
    const language = req.validatedQuery.language ?? customer?.language ?? business.default_language;
    const items = (await loadMatchable(business.id, conversation.whatsapp_account_id)).filter((i) => i.kind === 'faq');
    res.json({
      language,
      faqs: items.map((item) => {
        const picked = pickText(item, { language, defaultLanguage: business.default_language });
        return {
          id: item.id,
          language: picked?.language ?? null,
          question: picked?.label ?? '',
          answer: picked?.text ?? '',
          keywords: item.keywords,
          for_this_number_only: item.accountId !== null,
        };
      }),
    });
  });

  // M8: the numbered language list for a new customer, sent before the welcome.
  // Records that we're waiting for their answer (conversation.automation_state),
  // so the next message's event carries message.language_choice.
  // Returns { send: true, text, options } or { send: false, reason }.
  router.post('/language-menu', async (req, res) => {
    const business = req.ctx.business;
    const conversation = await prisma.conversations.findFirst({ where: { business_id: business.id, id: req.ctx.conversationId } });
    if (!conversation) throw errors.notFound('Conversation');
    const [customer, templates] = await Promise.all([
      prisma.customers.findFirst({ where: { business_id: business.id, id: conversation.customer_id } }),
      welcomeRepo.listForBusiness(business.id),
    ]);
    if (customer?.welcomed_at) return res.json({ send: false, reason: 'already_welcomed' });
    const options = menuLanguages(business, templates);
    if (options.length < 2) return res.json({ send: false, reason: 'not_enough_languages' });

    const state = conversation.automation_state ?? {};
    let askCount = 1;
    if (state.awaiting === 'language_choice') {
      const textFor = (retry) => languageMenuText(state.options ?? options, { businessName: business.name, retry });
      // n8n retried the same event: same answer, nothing changes.
      if (req.ctx.eventId && state.last_event_id === req.ctx.eventId) {
        return res.json({ send: true, text: textFor((state.ask_count ?? 1) > 1), options: state.options });
      }
      // This message was written before the list went out (two quick first
      // messages): the customer hasn't seen it yet, so don't send it twice.
      const event = req.ctx.eventId
        ? await prisma.webhook_events.findFirst({ where: { business_id: business.id, id: req.ctx.eventId }, include: { message: true } })
        : null;
      if (event?.message && state.asked_at && event.message.created_at <= new Date(state.asked_at)) {
        return res.json({ send: false, reason: 'already_asked' });
      }
      askCount = (state.ask_count ?? 1) + 1;
    }
    await prisma.conversations.updateMany({
      where: { business_id: business.id, id: conversation.id },
      data: {
        automation_state: { awaiting: 'language_choice', options, ask_count: askCount, asked_at: new Date().toISOString(), last_event_id: req.ctx.eventId },
        updated_at: new Date(),
      },
    });
    res.json({ send: true, text: languageMenuText(options, { businessName: business.name, retry: askCount > 1 }), options });
  });

  // M8: saves the language automatic replies use for this customer.
  // Answers with a short confirmation in that language, for when the customer
  // asked for it ("français") and nothing else is being sent.
  router.post('/customer/language', validate({ body: customerLanguageBody }), async (req, res) => {
    const business = req.ctx.business;
    const { language, only_if_empty: onlyIfEmpty } = req.body;
    if (!business.enabled_languages.includes(language)) {
      throw new AppError(422, 'LANGUAGE_NOT_ENABLED', `This business doesn't use ${language}. Enabled: ${business.enabled_languages.join(', ')}.`);
    }
    const customer = await tokenCustomer(req.ctx);
    if (!customer) throw errors.notFound('Customer');
    const { count } = await prisma.customers.updateMany({
      where: { business_id: business.id, id: customer.id, ...(onlyIfEmpty ? { language: null } : {}) },
      data: { language, updated_at: new Date() },
    });
    res.json({
      language: count ? language : customer.language,
      saved: count > 0,
      confirmation_text: botText('languageSaved', language),
    });
  });

  router.post(
    '/messages/send',
    limiters.automationPerConversation,
    limiters.automationPerBusiness,
    validate({ body: sendBody }),
    async (req, res) => {
      const parsedKey = internalIdempotencyKey.safeParse(req.get('Idempotency-Key') ?? '');
      if (!parsedKey.success) {
        throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Header Idempotency-Key is required (8-200 characters: letters, digits, "_", ".", ":", "-").');
      }
      // M9: an away message goes out at most once per conversation in the
      // number's interval (default 4 h), even if two events ask at once.
      const claimAwayMinutes = req.body.automation_source === 'away'
        ? (await tokenConversationAvailability(req.ctx)).availability.settings.awayIntervalMinutes
        : null;
      try {
        const { message, created } = await outbound.sendText(req.ctx.businessId, req.ctx.conversationId, {
          body: req.body.text,
          senderType: 'automation',
          automationSource: req.body.automation_source,
          webhookEventId: req.ctx.eventId,
          // A welcome is sent at most once per customer, even if two events ask
          // for it at the same moment (two quick first messages): 409 ALREADY_WELCOMED.
          claimWelcome: req.body.automation_source === 'welcome',
          claimAwayMinutes,
          // Namespaced, so an n8n key can never collide with a dashboard key.
          idempotencyKey: `n8n:${parsedKey.data}`,
        });
        // M10: one more "times sent" for the FAQ or rule behind this reply (not for retries).
        const refKind = REF_KINDS[req.body.automation_source];
        if (created && refKind && req.body.automation_ref) {
          await repliesRepo.recordHit(refKind, req.ctx.businessId, req.body.automation_ref);
        }
        res.status(created ? 202 : 200).json({ message_id: message.id, status: message.status, duplicate: !created });
      } catch (err) {
        // For n8n, an offline number is "try again later", not a conflict.
        // Nothing was stored, so a retry with the same key is safe.
        if (err instanceof AppError && err.code === 'WHATSAPP_NOT_CONNECTED') {
          res.set('Retry-After', '60');
          return res.status(503).json({
            error: { code: 'WHATSAPP_NOT_CONNECTED', message: 'The WhatsApp number is not connected.', retry_after_seconds: 60 },
          });
        }
        throw err;
      }
    },
  );

  // M12 (workflow 70): hand the conversation to a person. The bot stops
  // answering it; the dashboard shows it under "Needs a person".
  // Sends the confirmation first (the rule's own reply, else the number's
  // handoff text in the customer's language, else the platform's), and
  // switches in the same transaction. Header Idempotency-Key, like /messages/send.
  // Answers { handed_off, already_human, message_sent, message_id, duplicate }.
  // If the number is offline, the switch still happens without a message.
  router.post('/conversation/handoff', validate({ body: handoffBody }), async (req, res) => {
    const parsedKey = internalIdempotencyKey.safeParse(req.get('Idempotency-Key') ?? '');
    if (!parsedKey.success) {
      throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Header Idempotency-Key is required (8-200 characters: letters, digits, "_", ".", ":", "-").');
    }
    const key = `n8n:${parsedKey.data}`;
    const business = req.ctx.business;
    const { reason, rule_id: ruleId, send_message: sendMessage } = req.body;

    // Same request again (n8n retried): the first answer, nothing new.
    const earlier = await messagesRepo.findByIdempotencyKey(business.id, key);
    if (earlier) return res.json({ handed_off: true, already_human: false, message_sent: true, message_id: earlier.id, duplicate: true });

    const conversation = await prisma.conversations.findFirst({ where: { business_id: business.id, id: req.ctx.conversationId } });
    if (!conversation) throw errors.notFound('Conversation');
    if (conversation.handling_mode === 'human') {
      return res.json({ handed_off: false, already_human: true, message_sent: false, message_id: null, duplicate: false });
    }
    const customer = await prisma.customers.findFirst({ where: { business_id: business.id, id: conversation.customer_id } });
    const language = req.body.language ?? customer?.language ?? business.default_language;

    let text = null;
    if (sendMessage) {
      const rule = ruleId ? await repliesRepo.find('keyword', business.id, ruleId) : null;
      const own = rule ? pickText(toItem('keyword', rule), { language, defaultLanguage: business.default_language }) : null;
      if (own) {
        text = fillTemplate(own.text, { customer_name: customer?.display_name || customer?.profile_name, business_name: business.name });
      } else {
        const { settings } = await settingsFor(business.id, conversation.whatsapp_account_id);
        text = handoffText(settings, { language, defaultLanguage: business.default_language })?.text ?? null;
      }
    }

    // Without a message (none to send, or the number is offline): just switch.
    const switchOnly = async (why) => {
      const row = await transaction(async (trx) => {
        const locked = await handoffRepo.lockConversation(trx, business.id, conversation.id);
        return toHuman(trx, business.id, locked, { reason, actorType: 'automation' });
      });
      if (row) await publishConversation(broker, business.id, conversation.id);
      return res.json({ handed_off: Boolean(row), already_human: !row, message_sent: false, message_id: null, duplicate: false, ...(why ? { note: why } : {}) });
    };
    if (!text) return switchOnly(null);

    try {
      const { message, created } = await outbound.sendText(business.id, conversation.id, {
        body: text,
        senderType: 'automation',
        automationSource: 'handoff',
        webhookEventId: req.ctx.eventId,
        idempotencyKey: key,
        claimHandoff: { reason },
      });
      if (created && ruleId) await repliesRepo.recordHit('keyword', business.id, ruleId);
      return res.json({ handed_off: true, already_human: false, message_sent: true, message_id: message.id, duplicate: !created });
    } catch (err) {
      if (err instanceof AppError && err.code === 'CONVERSATION_IN_HUMAN_MODE') {
        return res.json({ handed_off: false, already_human: true, message_sent: false, message_id: null, duplicate: false });
      }
      if (err instanceof AppError && err.code === 'WHATSAPP_NOT_CONNECTED') return switchOnly('whatsapp_not_connected');
      throw err;
    }
  });

  router.post('/automation/errors', validate({ body: errorBody }), async (req, res) => {
    const b = req.body;
    const row = await eventsRepo.insertError(req.ctx.businessId, {
      source: 'n8n',
      webhookEventId: req.ctx.eventId,
      conversationId: req.ctx.conversationId,
      workflowName: b.workflow_name,
      workflowExecutionId: b.workflow_execution_id,
      nodeName: b.node_name,
      errorCode: b.error_code,
      message: b.message,
      severity: b.severity,
      fallbackSent: b.fallback_sent,
      details: b.details,
    });
    res.status(201).json({ id: row.id });
  });

  router.post('/automation/ack', validate({ body: ackBody }), async (req, res) => {
    if (!req.ctx.eventId) throw errors.badRequest('This token is not linked to an event.');
    const row = await eventsRepo.acknowledge(req.ctx.businessId, req.ctx.eventId, { result: req.body.result });
    if (!row) throw errors.notFound('Event');
    res.json({ event_id: row.id, processed_at: row.processed_at, result: row.result });
  });

  return router;
}

// /internal/v1: the API n8n calls. Mounted only on the internal app (port 3001,
// never published by Docker). See docs/03 §9.2 and §10.
import { Router } from 'express';
import { AppError, errors } from '../../lib/errors.js';
import { validate } from '../../middleware/validate.js';
import { requireContextToken, requireInternalKey } from './internal.auth.js';
import {
  ackBody, analysisBody, errorBody, handoffBody, internalIdempotencyKey, menuShowBody, orderAskBody, orderBody, orderCancelBody, sendBody, workflowErrorBody,
} from './internal.schemas.js';
import { loadContext } from './events.service.js';
import * as eventsRepo from './webhookEvents.repository.js';
import { languageMenuText } from './botTexts.js';
import { prisma } from '../../lib/db.js';
import * as welcomeRepo from '../welcome/welcome.repository.js';
import { menuLanguages } from '../welcome/welcome.service.js';
import { availabilityFor, backAtText } from '../availability/availability.service.js';
import { itemAnswersOn, pickText, toItem } from '../replies/replies.service.js';
import * as repliesRepo from '../replies/replies.repository.js';
import * as aiRepo from '../ai/ai.repository.js';
import { transaction } from '../../lib/db.js';
import * as handoffRepo from '../handoff/handoff.repository.js';
import { handoffText, settingsFor, toHuman } from '../handoff/handoff.service.js';
import { maxRepliesPerMinute } from '../flood/flood.service.js';
import * as messagesRepo from '../messaging/messages.repository.js';
import { publishConversation } from '../messaging/realtime.js';
import { fillTemplate } from '../../lib/template.js';

// automation_source of a reply → which counter its automation_ref belongs to (M10).
const REF_KINDS = { faq: 'faq', keyword: 'keyword', ai: 'faq', menu: 'faq' }; // ai = Gemini's reply based on an FAQ, menu = an option that sends one

// The token's conversation (the token decides, never the body).
async function tokenConversation(ctx) {
  const conversation = await prisma.conversations.findFirst({ where: { business_id: ctx.businessId, id: ctx.conversationId } });
  if (!conversation) throw errors.notFound('Conversation');
  return conversation;
}

// n8n's choice of FAQ or keyword rule is checked, never trusted: it must be
// enabled and allowed to answer on the number of the token's conversation.
async function checkRef(ctx, kind, id) {
  const conversation = await tokenConversation(ctx);
  const row = await itemAnswersOn(kind, ctx.businessId, id, conversation.whatsapp_account_id);
  if (!row) {
    throw new AppError(422, 'AUTOMATION_REF_NOT_ON_NUMBER', `This ${kind === 'faq' ? 'FAQ' : 'keyword rule'} doesn't answer on this WhatsApp number (or is switched off).`);
  }
  return row;
}

// Header Idempotency-Key, required where a message goes out. Namespaced, so an
// n8n key can never collide with a dashboard key.
function requireIdempotencyKey(req) {
  const parsed = internalIdempotencyKey.safeParse(req.get('Idempotency-Key') ?? '');
  if (!parsed.success) {
    throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Header Idempotency-Key is required (8-200 characters: letters, digits, "_", ".", ":", "-").');
  }
  return `n8n:${parsed.data}`;
}

// For n8n, an offline number is "try again later", not a conflict.
// Nothing was stored, so a retry with the same key is safe.
function offlineOr(err, res) {
  if (!(err instanceof AppError && err.code === 'WHATSAPP_NOT_CONNECTED')) throw err;
  res.set('Retry-After', '60');
  return res.status(503).json({
    error: { code: 'WHATSAPP_NOT_CONNECTED', message: 'The WhatsApp number is not connected.', retry_after_seconds: 60 },
  });
}

export function internalRouter({ outbound, orders, menus, limiters, logger, broker }) {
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

  // AI: what n8n understood from the event's message and what it did
  // (Gemini, the keyword fallback, or a fixed check). Stored once per event
  // (a retry answers duplicate: true), shown live in the dashboard. Saves the
  // customer's language: a choice or a request always, a guess only if none
  // is saved yet. A FAQ or rule that can't answer on this number is dropped.
  router.post('/ai/analysis', validate({ body: analysisBody }), async (req, res) => {
    if (!req.ctx.eventId) throw errors.badRequest('This token is not linked to an event.');
    const business = req.ctx.business;
    const b = req.body;
    const event = await prisma.webhook_events.findFirst({ where: { business_id: business.id, id: req.ctx.eventId } });
    if (!event?.message_id) throw errors.notFound('Event');
    const conversation = await tokenConversation(req.ctx);
    if (b.language && !business.enabled_languages.includes(b.language)) {
      throw new AppError(422, 'LANGUAGE_NOT_ENABLED', `This business doesn't use ${b.language}. Enabled: ${business.enabled_languages.join(', ')}.`);
    }
    let match = b.match;
    if (match && !(await itemAnswersOn(match.kind, business.id, match.id, conversation.whatsapp_account_id))) match = null;

    const { row, created } = await aiRepo.insertAnalysis(business.id, {
      webhook_event_id: event.id,
      message_id: event.message_id,
      conversation_id: conversation.id,
      whatsapp_account_id: conversation.whatsapp_account_id,
      source: b.source,
      language: b.language,
      language_source: b.language_source,
      intent: b.intent,
      match_kind: match?.kind ?? null,
      match_id: match?.id ?? null,
      confidence: match?.confidence ?? b.confidence ?? null,
      wants_human: b.wants_human,
      entities: b.entities,
      sentiment: b.sentiment,
      urgent: b.urgent,
      summary: b.summary,
      actions: b.actions,
      model: b.model,
      latency_ms: b.latency_ms,
      error: b.error,
    });

    let languageSaved = false;
    if (created && b.language && b.language_source && ['choice', 'request', 'detected'].includes(b.language_source)) {
      const onlyIfEmpty = b.language_source === 'detected';
      const { count } = await prisma.customers.updateMany({
        where: { business_id: business.id, id: conversation.customer_id, ...(onlyIfEmpty ? { language: null } : {}) },
        data: { language: b.language, updated_at: new Date() },
      });
      languageSaved = count > 0;
    }
    if (created) await publishConversation(broker, business.id, conversation.id);
    res.status(created ? 201 : 200).json({
      id: row.id,
      duplicate: !created,
      match_accepted: Boolean(match) || !b.match,
      language_saved: languageSaved,
    });
  });

  router.post(
    '/messages/send',
    async (req, _res, next) => {
      req.ctx.accountId = (await tokenConversation(req.ctx)).whatsapp_account_id;
      req.ctx.repliesPerMinute = await maxRepliesPerMinute(req.ctx.businessId, req.ctx.accountId);
      next();
    },
    limiters.automationPerConversation,
    limiters.automationPerNumber,
    validate({ body: sendBody }),
    async (req, res) => {
      const idempotencyKey = requireIdempotencyKey(req);
      // M9: an away message goes out at most once per conversation in the
      // number's interval (default 4 h), even if two events ask at once.
      // A new absence or the other kind of away message starts again.
      let claimAway = null;
      if (req.body.automation_source === 'away') {
        const conversation = await tokenConversation(req.ctx);
        claimAway = (await availabilityFor(req.ctx.business, conversation.whatsapp_account_id)).awayLimit;
      }
      // A FAQ or keyword rule behind this reply must answer on this number.
      const refKind = REF_KINDS[req.body.automation_source];
      if (refKind && req.body.automation_ref) await checkRef(req.ctx, refKind, req.body.automation_ref);
      try {
        const { message, created } = await outbound.sendText(req.ctx.businessId, req.ctx.conversationId, {
          body: req.body.text,
          senderType: 'automation',
          automationSource: req.body.automation_source,
          webhookEventId: req.ctx.eventId,
          // A welcome is sent at most once per customer, even if two events ask
          // for it at the same moment (two quick first messages): 409 ALREADY_WELCOMED.
          claimWelcome: req.body.automation_source === 'welcome',
          claimAway,
          idempotencyKey,
        });
        // M10: one more "times sent" for the FAQ or rule behind this reply (not for retries).
        if (created && refKind && req.body.automation_ref) {
          await repliesRepo.recordHit(refKind, req.ctx.businessId, req.body.automation_ref);
        }
        res.status(created ? 202 : 200).json({ message_id: message.id, status: message.status, duplicate: !created });
      } catch (err) {
        return offlineOr(err, res);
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
    const key = requireIdempotencyKey(req);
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

    const rule = ruleId ? await checkRef(req.ctx, 'keyword', ruleId) : null;
    let text = null;
    if (sendMessage) {
      const own = rule ? pickText(toItem('keyword', rule), { language, defaultLanguage: business.default_language }) : null;
      if (own) {
        text = fillTemplate(own.text, { customer_name: customer?.display_name || customer?.profile_name, business_name: business.name });
      } else {
        const [{ settings }, { status }] = await Promise.all([
          settingsFor(business.id, conversation.whatsapp_account_id),
          availabilityFor(business, conversation.whatsapp_account_id),
        ]);
        text = handoffText(settings, {
          language, defaultLanguage: business.default_language, away: Boolean(status.awayKind), backAt: backAtText(business, status, language),
        })?.text ?? null;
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

  // Orders (orders.service.js): ask for the details, place the order, or
  // forget it. Each sends the customer its own text, together with the change.
  // 422 ORDERS_OFF when the number doesn't take orders.
  router.post('/orders/ask', validate({ body: orderAskBody }), async (req, res) => {
    try {
      res.json(await orders.ask(req.ctx, req.body, requireIdempotencyKey(req)));
    } catch (err) { offlineOr(err, res); }
  });
  router.post('/orders', validate({ body: orderBody }), async (req, res) => {
    const result = await orders.place(req.ctx, req.body, requireIdempotencyKey(req));
    res.status(result.created ? 201 : 200).json(result);
  });
  router.post('/orders/cancel', validate({ body: orderCancelBody }), async (req, res) => {
    try {
      res.json(await orders.cancel(req.ctx, req.body, requireIdempotencyKey(req)));
    } catch (err) { offlineOr(err, res); }
  });

  // Chat menus (menus.service.js): sends a list and remembers what the customer sees.
  router.post('/menu/show', validate({ body: menuShowBody }), async (req, res) => {
    try {
      res.json(await menus.show(req.ctx, req.body, requireIdempotencyKey(req)));
    } catch (err) { offlineOr(err, res); }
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

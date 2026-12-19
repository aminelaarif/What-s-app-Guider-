// /internal/v1: the API n8n calls. Mounted only on the internal app (port 3001,
// never published by Docker). See docs/03 §9.2 and §10.
import { Router } from 'express';
import { AppError, errors } from '../../lib/errors.js';
import { validate } from '../../middleware/validate.js';
import { requireContextToken, requireInternalKey } from './internal.auth.js';
import {
  ackBody, customerLanguageBody, errorBody, internalIdempotencyKey, sendBody, welcomeQuery, workflowErrorBody,
} from './internal.schemas.js';
import { loadContext } from './events.service.js';
import * as eventsRepo from './webhookEvents.repository.js';
import { botText } from './botTexts.js';
import { prisma } from '../../lib/db.js';
import * as welcomeRepo from '../welcome/welcome.repository.js';
import { fillPlaceholders, pickTemplate } from '../welcome/welcome.service.js';

// The customer of the token's conversation (the token decides, never the body).
async function tokenCustomer(ctx) {
  const conversation = await prisma.conversations.findFirst({
    where: { business_id: ctx.businessId, id: ctx.conversationId },
    select: { customer_id: true },
  });
  if (!conversation) throw errors.notFound('Conversation');
  return prisma.customers.findFirst({ where: { business_id: ctx.businessId, id: conversation.customer_id } });
}

export function internalRouter({ outbound, limiters, logger }) {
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
      try {
        const { message, created } = await outbound.sendText(req.ctx.businessId, req.ctx.conversationId, {
          body: req.body.text,
          senderType: 'automation',
          automationSource: req.body.automation_source,
          webhookEventId: req.ctx.eventId,
          // A welcome is sent at most once per customer, even if two events ask
          // for it at the same moment (two quick first messages): 409 ALREADY_WELCOMED.
          claimWelcome: req.body.automation_source === 'welcome',
          // Namespaced, so an n8n key can never collide with a dashboard key.
          idempotencyKey: `n8n:${parsedKey.data}`,
        });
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

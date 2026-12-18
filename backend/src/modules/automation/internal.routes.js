// /internal/v1: the API n8n calls. Mounted only on the internal app (port 3001,
// never published by Docker). See docs/03 §9.2 and §10.
import { Router } from 'express';
import { AppError, errors } from '../../lib/errors.js';
import { validate } from '../../middleware/validate.js';
import { requireContextToken, requireInternalKey } from './internal.auth.js';
import { ackBody, errorBody, internalIdempotencyKey, sendBody, workflowErrorBody } from './internal.schemas.js';
import { loadContext } from './events.service.js';
import * as eventsRepo from './webhookEvents.repository.js';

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

// /api/v1/businesses/:businessId/automation: the Automation status page.
// Owners and admins only: it's about configuration, not conversations.
import { Router } from 'express';
import { env } from '../../config/env.js';
import { requireRole } from '../../middleware/requireRole.js';
import { checkN8n } from './delivery.worker.js';
import * as eventsRepo from './webhookEvents.repository.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function toErrorDto(e) {
  return {
    id: e.id,
    source: e.source,
    errorCode: e.error_code,
    message: e.message,
    severity: e.severity,
    workflowName: e.workflow_name,
    nodeName: e.node_name,
    conversationId: e.conversation_id,
    customerName: e.customer_name ?? null,
    eventId: e.webhook_event_id,
    fallbackSent: e.fallback_sent,
    resolvedAt: e.resolved_at,
    createdAt: e.created_at,
  };
}

// checkN8nFn is an option so tests can say "n8n is up" without running n8n.
export function automationRouter({ checkN8nFn = checkN8n } = {}) {
  const router = Router({ mergeParams: true });
  router.use(requireRole('owner', 'admin'));

  // n8n is the same for every business: check it at most every 10 seconds.
  let cached = { at: 0, value: false };
  async function n8nReachable() {
    if (Date.now() - cached.at > 10_000) cached = { at: Date.now(), value: await checkN8nFn() };
    return cached.value;
  }

  router.get('/status', async (req, res) => {
    const businessId = req.business.id;
    const [reachable, lastDeliveredAt, counts, errors] = await Promise.all([
      n8nReachable(),
      eventsRepo.lastDeliveredAt(businessId),
      eventsRepo.countsSince(businessId, new Date(Date.now() - DAY_MS)),
      eventsRepo.latestErrors(businessId, 20),
    ]);
    res.json({
      automationEnabled: req.business.automation_enabled,
      deliveryEnabled: env.N8N_DELIVERY_ENABLED,
      n8n: { reachable, lastDeliveredAt },
      last24h: {
        delivered: counts.delivered,
        waiting: counts.pending + counts.failed,
        dead: counts.dead,
        skipped: counts.skipped,
      },
      errors: errors.map(toErrorDto),
    });
  });

  return router;
}

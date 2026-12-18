// Queries for webhook_events (the outbox for n8n) and automation_errors.
// Tenant rule: functions that serve a business take businessId first. The
// delivery worker works by event id (like the gateway works by account id):
// it never takes a business from outside, it reads it from the row.
import { prisma } from '../../lib/db.js';

const ms = (n) => `${Math.round(n)} milliseconds`;

// Inserts the event once per idempotency key. Returns the row, or null if an
// event with this key already exists (the message was a duplicate).
export async function insertEvent(businessId, row, { trx } = {}) {
  const rows = await (trx ?? prisma).$queryRaw`
    INSERT INTO webhook_events (id, business_id, event_type, idempotency_key, conversation_id, message_id, payload, status, skip_reason)
    VALUES (CAST(${row.id} AS uuid), CAST(${businessId} AS uuid), ${row.eventType}, ${row.idempotencyKey},
            CAST(${row.conversationId ?? null} AS uuid), CAST(${row.messageId ?? null} AS uuid),
            CAST(${JSON.stringify(row.payload)} AS jsonb), ${row.status}, ${row.skipReason ?? null})
    ON CONFLICT (business_id, idempotency_key) DO NOTHING
    RETURNING *`;
  return rows[0] ?? null;
}

export function findForBusiness(businessId, eventId) {
  return prisma.webhook_events.findFirst({ where: { business_id: businessId, id: eventId } });
}

// Claims an event for one delivery attempt. Only one worker can win: the row
// must still be waiting and have the attempt count the job was queued with.
// next_attempt_at is pushed forward so the sweeper leaves it alone meanwhile.
export async function claimForDelivery(eventId, { expectedAttempts, leaseMs }) {
  const rows = await prisma.$queryRaw`
    UPDATE webhook_events
       SET attempts = attempts + 1,
           next_attempt_at = now() + CAST(${ms(leaseMs)} AS interval)
     WHERE id = CAST(${eventId} AS uuid) AND status IN ('pending', 'failed') AND attempts = ${expectedAttempts}
     RETURNING *`;
  return rows[0] ?? null;
}

export async function markDelivered(eventId, { responseCode }) {
  await prisma.webhook_events.update({
    where: { id: eventId },
    data: { status: 'delivered', delivered_at: new Date(), last_response_code: responseCode, last_error: null },
  });
}

// retryInMs = null → no more retries: the event is dead.
export async function markFailed(eventId, { responseCode, error, retryInMs }) {
  const rows = await prisma.$queryRaw`
    UPDATE webhook_events
       SET status = ${retryInMs == null ? 'dead' : 'failed'},
           last_response_code = ${responseCode ?? null},
           last_error = ${error ? String(error).slice(0, 500) : null},
           next_attempt_at = CASE WHEN CAST(${retryInMs != null} AS boolean)
                                  THEN now() + CAST(${ms(retryInMs ?? 0)} AS interval) ELSE next_attempt_at END
     WHERE id = CAST(${eventId} AS uuid)
     RETURNING *`;
  return rows[0] ?? null;
}

// Events whose retry time has passed (or that were never queued).
export function listDue(limit = 100) {
  return prisma.webhook_events.findMany({
    where: { status: { in: ['pending', 'failed'] }, next_attempt_at: { lte: new Date() } },
    orderBy: { next_attempt_at: 'asc' },
    take: limit,
    select: { id: true, attempts: true },
  });
}

// Delivered, but n8n never said it finished: the workflow probably crashed.
// Each one is flagged once (result = 'no_ack').
export function flagUnacknowledged(olderThanMs) {
  return prisma.$queryRaw`
    UPDATE webhook_events
       SET result = 'no_ack'
     WHERE status = 'delivered' AND processed_at IS NULL AND result IS NULL
       AND delivered_at < now() - CAST(${ms(olderThanMs)} AS interval)
     RETURNING id, business_id, conversation_id`;
}

export async function acknowledge(businessId, eventId, { result }) {
  const rows = await prisma.$queryRaw`
    UPDATE webhook_events SET processed_at = COALESCE(processed_at, now()), result = ${result}
     WHERE business_id = CAST(${businessId} AS uuid) AND id = CAST(${eventId} AS uuid)
     RETURNING id, processed_at, result`;
  return rows[0] ?? null;
}

export async function deleteDeliveredBefore(date) {
  const { count } = await prisma.webhook_events.deleteMany({
    where: { status: { in: ['delivered', 'skipped'] }, created_at: { lt: date } },
  });
  return count;
}

// ----------------------------------------------------------- automation errors

export function insertError(businessId, row) {
  return prisma.automation_errors.create({
    data: {
      business_id: businessId,
      webhook_event_id: row.webhookEventId ?? null,
      conversation_id: row.conversationId ?? null,
      source: row.source,
      workflow_name: row.workflowName ?? null,
      workflow_execution_id: row.workflowExecutionId ?? null,
      node_name: row.nodeName ?? null,
      error_code: row.errorCode,
      message: row.message,
      details: row.details ?? undefined,
      severity: row.severity ?? 'error',
      fallback_sent: row.fallbackSent ?? false,
    },
  });
}

// ---------------------------------------------------------- status dashboard

export async function countsSince(businessId, since) {
  const rows = await prisma.webhook_events.groupBy({
    by: ['status'],
    where: { business_id: businessId, created_at: { gte: since } },
    _count: { _all: true },
  });
  const counts = { pending: 0, delivered: 0, failed: 0, dead: 0, skipped: 0 };
  for (const r of rows) counts[r.status] = r._count._all;
  return counts;
}

export async function lastDeliveredAt(businessId) {
  const { _max } = await prisma.webhook_events.aggregate({
    where: { business_id: businessId, status: 'delivered' },
    _max: { delivered_at: true },
  });
  return _max.delivered_at ?? null;
}

export function latestErrors(businessId, limit = 20) {
  return prisma.$queryRaw`
    SELECT e.*, COALESCE(cu.display_name, cu.profile_name, cu.phone_number) AS customer_name
    FROM automation_errors e
    LEFT JOIN conversations c ON c.business_id = e.business_id AND c.id = e.conversation_id
    LEFT JOIN customers cu ON cu.business_id = c.business_id AND cu.id = c.customer_id
    WHERE e.business_id = CAST(${businessId} AS uuid)
    ORDER BY e.created_at DESC
    LIMIT ${limit}`;
}

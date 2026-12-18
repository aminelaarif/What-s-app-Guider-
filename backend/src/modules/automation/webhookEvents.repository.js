// SQL for webhook_events (the outbox for n8n) and automation_errors.
// Tenant rule: functions that serve a business take businessId first. The
// delivery worker works by event id (like the gateway works by account id):
// it never takes a business from outside, it reads it from the row.
import { db } from '../../lib/db.js';

// Inserts the event once per idempotency key. Returns the row, or null if an
// event with this key already exists (the message was a duplicate).
export async function insertEvent(businessId, row, { trx } = {}) {
  const q = trx ?? db;
  const { rows } = await q.raw(
    `INSERT INTO webhook_events (id, business_id, event_type, idempotency_key, conversation_id, message_id, payload, status, skip_reason)
     VALUES (:id, :businessId, :eventType, :idempotencyKey, :conversationId, :messageId, CAST(:payload AS jsonb), :status, :skipReason)
     ON CONFLICT (business_id, idempotency_key) DO NOTHING
     RETURNING *`,
    {
      id: row.id,
      businessId,
      eventType: row.eventType,
      idempotencyKey: row.idempotencyKey,
      conversationId: row.conversationId ?? null,
      messageId: row.messageId ?? null,
      payload: JSON.stringify(row.payload),
      status: row.status,
      skipReason: row.skipReason ?? null,
    },
  );
  return rows[0] ?? null;
}

export function findForBusiness(businessId, eventId) {
  return db('webhook_events').where({ business_id: businessId, id: eventId }).first();
}

// Claims an event for one delivery attempt. Only one worker can win: the row
// must still be waiting and have the attempt count the job was queued with.
// next_attempt_at is pushed forward so the sweeper leaves it alone meanwhile.
export async function claimForDelivery(eventId, { expectedAttempts, leaseMs }) {
  const { rows } = await db.raw(
    `UPDATE webhook_events
        SET attempts = attempts + 1,
            next_attempt_at = now() + CAST(:lease AS interval)
      WHERE id = :eventId AND status IN ('pending', 'failed') AND attempts = :expectedAttempts
      RETURNING *`,
    { eventId, expectedAttempts, lease: `${leaseMs} milliseconds` },
  );
  return rows[0] ?? null;
}

export async function markDelivered(eventId, { responseCode }) {
  await db('webhook_events').where({ id: eventId }).update({
    status: 'delivered',
    delivered_at: db.fn.now(),
    last_response_code: responseCode,
    last_error: null,
  });
}

export async function markFailed(eventId, { responseCode, error, retryInMs }) {
  const { rows } = await db.raw(
    `UPDATE webhook_events
        SET status = :status,
            last_response_code = :responseCode,
            last_error = :error,
            next_attempt_at = CASE WHEN :retry THEN now() + CAST(:delay AS interval) ELSE next_attempt_at END
      WHERE id = :eventId
      RETURNING *`,
    {
      eventId,
      status: retryInMs == null ? 'dead' : 'failed',
      responseCode: responseCode ?? null,
      error: error ? String(error).slice(0, 500) : null,
      retry: retryInMs != null,
      delay: `${retryInMs ?? 0} milliseconds`,
    },
  );
  return rows[0] ?? null;
}

// Events whose retry time has passed (or that were never queued).
export function listDue(limit = 100) {
  return db('webhook_events')
    .whereIn('status', ['pending', 'failed'])
    .where('next_attempt_at', '<=', db.fn.now())
    .orderBy('next_attempt_at', 'asc')
    .limit(limit)
    .select('id', 'attempts');
}

// Delivered, but n8n never said it finished: the workflow probably crashed.
// Each one is flagged once (result = 'no_ack').
export async function flagUnacknowledged(olderThanMs) {
  const { rows } = await db.raw(
    `UPDATE webhook_events
        SET result = 'no_ack'
      WHERE status = 'delivered' AND processed_at IS NULL AND result IS NULL
        AND delivered_at < now() - CAST(:age AS interval)
      RETURNING id, business_id, conversation_id`,
    { age: `${olderThanMs} milliseconds` },
  );
  return rows;
}

export async function acknowledge(businessId, eventId, { result }) {
  const { rows } = await db.raw(
    `UPDATE webhook_events SET processed_at = COALESCE(processed_at, now()), result = :result
      WHERE business_id = :businessId AND id = :eventId
      RETURNING id, processed_at, result`,
    { businessId, eventId, result },
  );
  return rows[0] ?? null;
}

export function deleteDeliveredBefore(date) {
  return db('webhook_events').whereIn('status', ['delivered', 'skipped']).where('created_at', '<', date).delete();
}

// ----------------------------------------------------------- automation errors

export async function insertError(businessId, row) {
  const [inserted] = await db('automation_errors')
    .insert({
      business_id: businessId,
      webhook_event_id: row.webhookEventId ?? null,
      conversation_id: row.conversationId ?? null,
      source: row.source,
      workflow_name: row.workflowName ?? null,
      workflow_execution_id: row.workflowExecutionId ?? null,
      node_name: row.nodeName ?? null,
      error_code: row.errorCode,
      message: row.message,
      details: row.details ? JSON.stringify(row.details) : null,
      severity: row.severity ?? 'error',
      fallback_sent: row.fallbackSent ?? false,
    })
    .returning('*');
  return inserted;
}

// ---------------------------------------------------------- status dashboard

export async function countsSince(businessId, since) {
  const rows = await db('webhook_events')
    .where({ business_id: businessId })
    .where('created_at', '>=', since)
    .groupBy('status')
    .select('status', db.raw('count(*)::int AS n'));
  const counts = { pending: 0, delivered: 0, failed: 0, dead: 0, skipped: 0 };
  for (const r of rows) counts[r.status] = r.n;
  return counts;
}

export async function lastDeliveredAt(businessId) {
  const row = await db('webhook_events')
    .where({ business_id: businessId, status: 'delivered' })
    .max('delivered_at as at')
    .first();
  return row?.at ?? null;
}

export function latestErrors(businessId, limit = 20) {
  return db('automation_errors as e')
    .leftJoin('conversations as c', function joinConversation() {
      this.on('c.business_id', 'e.business_id').andOn('c.id', 'e.conversation_id');
    })
    .leftJoin('customers as cu', function joinCustomer() {
      this.on('cu.business_id', 'c.business_id').andOn('cu.id', 'c.customer_id');
    })
    .where('e.business_id', businessId)
    .orderBy('e.created_at', 'desc')
    .limit(limit)
    .select(
      'e.*',
      db.raw('COALESCE(cu.display_name, cu.profile_name, cu.phone_number) AS customer_name'),
    );
}

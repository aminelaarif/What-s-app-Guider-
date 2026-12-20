// AI settings per WhatsApp number, and what n8n understood from each message.
import { prisma } from '../../lib/db.js';

const db = (trx) => trx ?? prisma;

// ------------------------------------------------------------ settings

export function listSettings(businessId, { trx } = {}) {
  return db(trx).ai_settings.findMany({ where: { business_id: businessId } });
}

// The number's own settings, else the shared ones (either can be missing).
export async function findSettingsRows(businessId, accountId, { trx } = {}) {
  const rows = await db(trx).ai_settings.findMany({
    where: {
      business_id: businessId,
      OR: [{ whatsapp_account_id: null }, ...(accountId ? [{ whatsapp_account_id: accountId }] : [])],
    },
  });
  return {
    shared: rows.find((r) => !r.whatsapp_account_id) ?? null,
    own: accountId ? rows.find((r) => r.whatsapp_account_id === accountId) ?? null : null,
  };
}

// Insert or update the row of one scope (accountId null = shared).
export async function saveSettings(businessId, accountId, data, { trx } = {}) {
  const q = db(trx);
  const values = {
    enabled: data.enabled,
    business_description: data.businessDescription,
    instructions: data.instructions,
    min_confidence: data.minConfidence,
    handoff_when_unsure: data.handoffWhenUnsure,
    extract_fields: data.extractFields,
    updated_at: new Date(),
  };
  const { count } = await q.ai_settings.updateMany({
    where: { business_id: businessId, whatsapp_account_id: accountId ?? null },
    data: values,
  });
  if (!count) {
    await q.ai_settings.create({ data: { business_id: businessId, whatsapp_account_id: accountId ?? null, ...values } });
  }
}

export async function deleteOwnSettings(businessId, accountId, { trx } = {}) {
  const { count } = await db(trx).ai_settings.deleteMany({ where: { business_id: businessId, whatsapp_account_id: accountId } });
  return count > 0;
}

// ------------------------------------------------------------ analyses

// One row per event: a retried report keeps the first one. Returns { row, created }.
export async function insertAnalysis(businessId, data, { trx } = {}) {
  const q = db(trx);
  const existing = await q.message_analyses.findFirst({ where: { business_id: businessId, webhook_event_id: data.webhook_event_id } });
  if (existing) return { row: existing, created: false };
  try {
    const row = await q.message_analyses.create({ data: { business_id: businessId, ...data } });
    return { row, created: true };
  } catch (err) {
    if (err?.code !== 'P2002') throw err;
    const row = await q.message_analyses.findFirst({ where: { business_id: businessId, webhook_event_id: data.webhook_event_id } });
    return { row, created: false };
  }
}

export function latestForConversation(businessId, conversationId, { limit = 1 } = {}) {
  return prisma.message_analyses.findMany({
    where: { business_id: businessId, conversation_id: conversationId },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    take: limit,
  });
}

// Counts since `since`, per number: [{ whatsapp_account_id, source, total, errors }].
export function usageSince(businessId, since, { accountId } = {}) {
  return prisma.$queryRaw`
    SELECT whatsapp_account_id, source, count(*)::int AS total, count(error)::int AS errors,
           count(*) FILTER (WHERE error LIKE 'HTTP_429%' OR error LIKE 'RATE_LIMITED%')::int AS rate_limited,
           max(created_at) AS last_at
    FROM message_analyses
    WHERE business_id = ${businessId}::uuid AND created_at >= ${since}
      AND (${accountId ?? null}::uuid IS NULL OR whatsapp_account_id = ${accountId ?? null}::uuid)
    GROUP BY whatsapp_account_id, source`;
}

// The latest Gemini error (for the Automation status page).
export function lastError(businessId, { accountId } = {}) {
  return prisma.message_analyses.findFirst({
    where: { business_id: businessId, error: { not: null }, ...(accountId ? { whatsapp_account_id: accountId } : {}) },
    orderBy: { created_at: 'desc' },
    select: { error: true, created_at: true, whatsapp_account_id: true },
  });
}

// Queries for spam protection: the limits per WhatsApp number, the message
// counts, and the pause on a conversation.
// Tenant rule: businessId always comes first.
import { prisma } from '../../lib/db.js';

const db = (trx) => trx ?? prisma;

// ------------------------------------------------------------ counting

// Customer messages in this chat during the minute and the hour before `at`.
// `at` is WhatsApp's time, not arrival: messages that waited while the number
// was offline arrive together but are not a flood.
export async function countMessages(trx, businessId, conversationId, { at, countedFrom = null }) {
  const [row] = await trx.$queryRaw`
    SELECT count(*) FILTER (WHERE provider_timestamp > CAST(${at} AS timestamptz) - interval '1 minute')::int AS minute,
           count(*)::int AS hour
    FROM messages
    WHERE business_id = CAST(${businessId} AS uuid) AND conversation_id = CAST(${conversationId} AS uuid)
      AND direction = 'inbound'
      AND provider_timestamp <= CAST(${at} AS timestamptz)
      AND provider_timestamp > CAST(${at} AS timestamptz) - interval '1 hour'
      AND (CAST(${countedFrom} AS timestamptz) IS NULL OR provider_timestamp > CAST(${countedFrom} AS timestamptz))`;
  return row;
}

// Messages sent to n8n for this number in the minute up to this event.
// Paused customers are not in it: one spammer can't use up the number's limit.
export async function countForwarded(businessId, accountId, { eventId }) {
  const [row] = await prisma.$queryRaw`
    SELECT count(*)::int AS n
    FROM webhook_events this
    JOIN webhook_events e ON e.business_id = this.business_id AND e.status <> 'skipped'
      AND e.created_at <= this.created_at AND e.created_at > this.created_at - interval '1 minute'
    JOIN conversations c ON c.business_id = e.business_id AND c.id = e.conversation_id
    WHERE this.business_id = CAST(${businessId} AS uuid) AND this.id = CAST(${eventId} AS uuid)
      AND c.whatsapp_account_id = CAST(${accountId} AS uuid)`;
  return row.n;
}

// ------------------------------------------------------------ the pause

// Starts or extends the pause. Counting starts again when it ends.
export async function pause(trx, businessId, conversationId, minutes) {
  const [row] = await trx.$queryRaw`
    UPDATE conversations SET
      bot_paused_until = GREATEST(bot_paused_until, now() + make_interval(mins => CAST(${minutes} AS int))),
      flood_counted_from = GREATEST(bot_paused_until, now() + make_interval(mins => CAST(${minutes} AS int))),
      updated_at = now()
    WHERE business_id = CAST(${businessId} AS uuid) AND id = CAST(${conversationId} AS uuid)
    RETURNING bot_paused_until`;
  return row.bot_paused_until;
}

// Returns false if the chat wasn't paused (any more).
export async function unpause(trx, businessId, conversationId) {
  const count = await trx.$executeRaw`
    UPDATE conversations SET bot_paused_until = NULL, flood_counted_from = now(), updated_at = now()
    WHERE business_id = CAST(${businessId} AS uuid) AND id = CAST(${conversationId} AS uuid)
      AND bot_paused_until > now()`;
  return count > 0;
}

// ------------------------------------------------------------ settings

export function listSettings(businessId, { trx } = {}) {
  return db(trx).flood_settings.findMany({ where: { business_id: businessId } });
}

// The number's own settings, else the shared ones (either can be missing).
export async function findSettingsRows(businessId, accountId, { trx } = {}) {
  const rows = await db(trx).flood_settings.findMany({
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
    max_per_minute: data.maxPerMinute,
    max_per_hour: data.maxPerHour,
    pause_minutes: data.pauseMinutes,
    send_notice: data.sendNotice,
    messages: data.messages,
    number_max_per_minute: data.numberMaxPerMinute,
    updated_at: new Date(),
  };
  const { count } = await q.flood_settings.updateMany({
    where: { business_id: businessId, whatsapp_account_id: accountId ?? null },
    data: values,
  });
  if (!count) {
    await q.flood_settings.create({ data: { business_id: businessId, whatsapp_account_id: accountId ?? null, ...values } });
  }
}

export async function deleteOwnSettings(businessId, accountId, { trx } = {}) {
  const { count } = await db(trx).flood_settings.deleteMany({ where: { business_id: businessId, whatsapp_account_id: accountId } });
  return count > 0;
}

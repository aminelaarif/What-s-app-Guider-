// Queries for human handoff (M12): the handoff switch on conversations, the
// assignment history, and the handoff settings per WhatsApp number.
// Tenant rule: businessId always comes first.
import { prisma } from '../../lib/db.js';

const db = (trx) => trx ?? prisma;

// ------------------------------------------------------------ the switch

// Locks the conversation row until the transaction ends, so a handoff, a
// resume and an automatic reply can't cross each other.
export async function lockConversation(trx, businessId, conversationId) {
  const rows = await trx.$queryRaw`
    SELECT id, whatsapp_account_id, handling_mode, assigned_member_id, status
    FROM conversations
    WHERE business_id = CAST(${businessId} AS uuid) AND id = CAST(${conversationId} AS uuid)
    FOR UPDATE`;
  return rows[0] ?? null;
}

// bot → human. Returns the row, or null if a person already had it.
// assignTo: only used when nobody is assigned yet. resumeHours: when the bot
// takes it back if the team doesn't answer (null = never).
export async function setHuman(trx, businessId, conversationId, { reason, assignTo = null, resumeHours = null }) {
  const rows = await trx.$queryRaw`
    UPDATE conversations SET
      handling_mode = 'human',
      handoff_at = now(),
      handoff_reason = ${reason},
      automation_state = '{}'::jsonb,
      assigned_member_id = COALESCE(assigned_member_id, CAST(${assignTo} AS uuid)),
      bot_resume_at = CASE WHEN CAST(${resumeHours} AS int) IS NULL THEN NULL
                           ELSE now() + make_interval(hours => CAST(${resumeHours} AS int)) END,
      updated_at = now()
    WHERE business_id = CAST(${businessId} AS uuid) AND id = CAST(${conversationId} AS uuid)
      AND handling_mode = 'bot'
    RETURNING *`;
  return rows[0] ?? null;
}

// human → bot. Clears the menu position too, so the bot starts fresh.
// Returns the row, or null if the bot already had it.
export async function setBot(trx, businessId, conversationId) {
  const rows = await trx.$queryRaw`
    UPDATE conversations SET
      handling_mode = 'bot',
      handoff_reason = NULL,
      bot_resume_at = NULL,
      bot_paused_until = NULL,
      -- The chat with the person doesn't count as a flood (spam protection).
      flood_counted_from = now(),
      automation_state = '{}'::jsonb,
      updated_at = now()
    WHERE business_id = CAST(${businessId} AS uuid) AND id = CAST(${conversationId} AS uuid)
      AND handling_mode = 'human'
    RETURNING *`;
  return rows[0] ?? null;
}

// A person answered: push the auto-resume time back (if the number uses it).
export async function touchResume(trx, businessId, conversationId, resumeHours) {
  if (!resumeHours) return;
  await trx.$executeRaw`
    UPDATE conversations SET bot_resume_at = now() + make_interval(hours => CAST(${resumeHours} AS int))
    WHERE business_id = CAST(${businessId} AS uuid) AND id = CAST(${conversationId} AS uuid)
      AND handling_mode = 'human'`;
}

export async function setAssignee(trx, businessId, conversationId, memberId) {
  const rows = await trx.$queryRaw`
    UPDATE conversations SET assigned_member_id = CAST(${memberId} AS uuid), updated_at = now()
    WHERE business_id = CAST(${businessId} AS uuid) AND id = CAST(${conversationId} AS uuid)
    RETURNING *`;
  return rows[0] ?? null;
}

// Conversations whose auto-resume time has passed, every business (the job).
// SKIP LOCKED: two API processes never take the same row.
export async function claimDueResumes(trx, limit = 100) {
  return trx.$queryRaw`
    SELECT id, business_id FROM conversations
    WHERE handling_mode = 'human' AND bot_resume_at IS NOT NULL AND bot_resume_at <= now()
    ORDER BY bot_resume_at
    LIMIT ${limit}
    FOR UPDATE SKIP LOCKED`;
}

// Open conversations assigned to a member (used when the member is removed).
export async function unassignMember(trx, businessId, memberId) {
  return trx.$queryRaw`
    UPDATE conversations SET assigned_member_id = NULL, updated_at = now()
    WHERE business_id = CAST(${businessId} AS uuid) AND assigned_member_id = CAST(${memberId} AS uuid)
      AND status <> 'resolved'
    RETURNING id`;
}

// ------------------------------------------------------------ history

// entry: { action, memberId?, from?, to?, actorType, actorMemberId?, note? }
export async function addHistory(trx, businessId, conversationId, entry) {
  await db(trx).conversation_assignments.create({
    data: {
      business_id: businessId,
      conversation_id: conversationId,
      member_id: entry.memberId ?? null,
      action: entry.action,
      from_value: entry.from ?? null,
      to_value: entry.to ?? null,
      actor_type: entry.actorType,
      actor_member_id: entry.actorMemberId ?? null,
      note: entry.note ? String(entry.note).slice(0, 300) : null,
    },
  });
}

// Newest first, with the names of the members involved.
export function listHistory(businessId, conversationId, { limit = 50 } = {}) {
  return prisma.$queryRaw`
    SELECT h.*,
           COALESCE(m.display_name, mu.full_name) AS member_name,
           COALESCE(a.display_name, au.full_name) AS actor_name
    FROM conversation_assignments h
    LEFT JOIN business_members m ON m.business_id = h.business_id AND m.id = h.member_id
    LEFT JOIN users mu ON mu.id = m.user_id
    LEFT JOIN business_members a ON a.business_id = h.business_id AND a.id = h.actor_member_id
    LEFT JOIN users au ON au.id = a.user_id
    WHERE h.business_id = CAST(${businessId} AS uuid) AND h.conversation_id = CAST(${conversationId} AS uuid)
    ORDER BY h.created_at DESC, h.id DESC
    LIMIT ${limit}`;
}

// ------------------------------------------------------------ settings

export function listSettings(businessId, { trx } = {}) {
  return db(trx).handoff_settings.findMany({ where: { business_id: businessId } });
}

// The number's own settings, else the shared ones (either can be missing).
export async function findSettingsRows(businessId, accountId, { trx } = {}) {
  const rows = await db(trx).handoff_settings.findMany({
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
    send_message: data.sendMessage,
    messages: data.messages,
    auto_resume_hours: data.autoResumeHours,
    updated_at: new Date(),
  };
  const { count } = await q.handoff_settings.updateMany({
    where: { business_id: businessId, whatsapp_account_id: accountId ?? null },
    data: values,
  });
  if (!count) {
    await q.handoff_settings.create({ data: { business_id: businessId, whatsapp_account_id: accountId ?? null, ...values } });
  }
}

export async function deleteOwnSettings(businessId, accountId, { trx } = {}) {
  const { count } = await db(trx).handoff_settings.deleteMany({ where: { business_id: businessId, whatsapp_account_id: accountId } });
  return count > 0;
}

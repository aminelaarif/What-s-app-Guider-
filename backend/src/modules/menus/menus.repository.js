// Queries for chat menus. Tenant rule: businessId always comes first.
import { prisma } from '../../lib/db.js';

const db = (trx) => trx ?? prisma;

export function listMenus(businessId, { trx } = {}) {
  return db(trx).chat_menus.findMany({ where: { business_id: businessId } });
}

// The number's own menu, else the shared one (either can be missing).
export async function findMenuRows(businessId, accountId, { trx } = {}) {
  const rows = await db(trx).chat_menus.findMany({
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
export async function saveMenu(businessId, accountId, data, { trx } = {}) {
  const q = db(trx);
  const values = {
    enabled: data.enabled,
    keywords: data.keywords,
    keywords_normalized: data.keywordsNormalized,
    show_on_greeting: data.showOnGreeting,
    show_when_lost: data.showWhenLost,
    handoff_when_lost: data.handoffWhenLost,
    header: data.header,
    items: data.items,
    updated_at: new Date(),
  };
  const { count } = await q.chat_menus.updateMany({
    where: { business_id: businessId, whatsapp_account_id: accountId ?? null },
    data: values,
  });
  if (!count) await q.chat_menus.create({ data: { business_id: businessId, whatsapp_account_id: accountId ?? null, ...values } });
}

export async function deleteOwnMenu(businessId, accountId, { trx } = {}) {
  const { count } = await db(trx).chat_menus.deleteMany({ where: { business_id: businessId, whatsapp_account_id: accountId } });
  return count > 0;
}

// Was the menu (or an option's answer) the last thing we sent in this chat?
// If something else came after it, a bare "2" may be the answer to that.
export async function menuWasLast(businessId, conversationId, { trx } = {}) {
  const last = await db(trx).messages.findFirst({
    where: { business_id: businessId, conversation_id: conversationId, direction: 'outbound' },
    orderBy: [{ provider_timestamp: 'desc' }, { created_at: 'desc' }],
    select: { automation_source: true },
  });
  return last?.automation_source === 'menu';
}

// Queries for FAQs and keyword rules (M10). Tenant rule: businessId always
// comes first and is in every WHERE.
//
// Both kinds have the same shape, so one set of functions serves both:
//   faq      faq_items     + faq_translations     (question + answer per language)
//   keyword  keyword_rules + keyword_rule_replies (reply text per language)
import { prisma } from '../../lib/db.js';

const KINDS = {
  faq: {
    table: 'faq_items',
    children: 'faq_translations',
    parentKey: 'faq_id',
    childData: (t) => ({ language: t.language, question: t.question, answer: t.answer }),
  },
  keyword: {
    table: 'keyword_rules',
    children: 'keyword_rule_replies',
    parentKey: 'rule_id',
    childData: (r) => ({ language: r.language, body: r.body }),
  },
};

const db = (trx) => trx ?? prisma;
const include = (kind) => ({ [KINDS[kind].children]: { orderBy: { language: 'asc' } } });

// Items of a removed number never answer and aren't shown.
const liveScope = { OR: [{ whatsapp_account_id: null }, { whatsapp_accounts: { deleted_at: null } }] };

// accountId undefined = every item (the "All numbers" view);
// null = only the items for all numbers; an id = all-numbers items + that number's own.
function scopeWhere(accountId) {
  if (accountId === undefined) return liveScope;
  if (accountId === null) return { whatsapp_account_id: null };
  return { OR: [{ whatsapp_account_id: null }, { whatsapp_account_id: accountId }] };
}

export function list(kind, businessId, { accountId, enabledOnly = false, trx } = {}) {
  return db(trx)[KINDS[kind].table].findMany({
    where: { business_id: businessId, AND: [liveScope, scopeWhere(accountId)], ...(enabledOnly ? { is_enabled: true } : {}) },
    include: include(kind),
    orderBy: [{ priority: 'desc' }, { created_at: 'asc' }],
  });
}

export function count(kind, businessId, { trx } = {}) {
  return db(trx)[KINDS[kind].table].count({ where: { business_id: businessId } });
}

export function find(kind, businessId, id, { trx } = {}) {
  return db(trx)[KINDS[kind].table].findFirst({ where: { business_id: businessId, id, AND: [liveScope] }, include: include(kind) });
}

// data: { accountId, keywords, keywordsNormalized, matchType, priority, isEnabled, name?, children: [...] }
function columns(kind, data) {
  return {
    whatsapp_account_id: data.accountId ?? null,
    keywords: data.keywords,
    keywords_normalized: data.keywordsNormalized,
    match_type: data.matchType,
    priority: data.priority,
    is_enabled: data.isEnabled,
    ...(kind === 'keyword' ? { name: data.name, action_type: data.actionType ?? 'reply_text' } : {}),
  };
}

async function writeChildren(kind, businessId, id, children, trx) {
  const k = KINDS[kind];
  await trx[k.children].deleteMany({ where: { business_id: businessId, [k.parentKey]: id } });
  await trx[k.children].createMany({ data: children.map((c) => ({ business_id: businessId, [k.parentKey]: id, ...k.childData(c) })) });
}

export async function create(kind, businessId, data, { trx }) {
  const row = await trx[KINDS[kind].table].create({ data: { business_id: businessId, ...columns(kind, data) } });
  await writeChildren(kind, businessId, row.id, data.children, trx);
  return find(kind, businessId, row.id, { trx });
}

// Returns null when the item isn't in this business.
export async function update(kind, businessId, id, data, { trx }) {
  const { count: n } = await trx[KINDS[kind].table].updateMany({
    where: { business_id: businessId, id },
    data: { ...columns(kind, data), updated_at: new Date() },
  });
  if (!n) return null;
  await writeChildren(kind, businessId, id, data.children, trx);
  return find(kind, businessId, id, { trx });
}

export async function setEnabled(kind, businessId, id, isEnabled, { trx } = {}) {
  const { count: n } = await db(trx)[KINDS[kind].table].updateMany({
    where: { business_id: businessId, id },
    data: { is_enabled: isEnabled, updated_at: new Date() },
  });
  return n ? find(kind, businessId, id, { trx }) : null;
}

export async function remove(kind, businessId, id, { trx } = {}) {
  const { count: n } = await db(trx)[KINDS[kind].table].deleteMany({ where: { business_id: businessId, id } });
  return n > 0;
}

// Counts one answer actually sent (called after the reply is stored).
export async function recordHit(kind, businessId, id, { trx } = {}) {
  await db(trx)[KINDS[kind].table].updateMany({
    where: { business_id: businessId, id },
    data: { hit_count: { increment: 1 }, last_hit_at: new Date() },
  });
}

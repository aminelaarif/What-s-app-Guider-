// FAQs and keyword rules (M10), per WhatsApp number: database rows → API
// objects, and the items n8n gets in every webhook. n8n decides which one
// answers a message (Gemini, or its keyword fallback); the backend never does.
import * as repo from './replies.repository.js';
import { findConflicts } from './keywords.js';

export const REPLY_PLACEHOLDERS = ['customer_name', 'business_name'];
export const MAX_FAQS = 500;
export const MAX_RULES = 300;

// Rows → the shape the API and the webhook settings use.
export function toItem(kind, row) {
  const base = {
    kind,
    id: row.id,
    accountId: row.whatsapp_account_id ?? null,
    keywords: row.keywords,
    keywordsNormalized: row.keywords_normalized,
    matchType: row.match_type,
    priority: row.priority,
    isEnabled: row.is_enabled,
    hitCount: row.hit_count,
    lastHitAt: row.last_hit_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (kind === 'faq') {
    return { ...base, translations: row.faq_translations.map((t) => ({ language: t.language, question: t.question, answer: t.answer })) };
  }
  return { ...base, name: row.name, actionType: row.action_type, replies: row.keyword_rule_replies.map((r) => ({ language: r.language, body: r.body })) };
}

// What the dashboard gets: no normalized keywords (an internal detail).
export function toDto(item, conflicts = []) {
  const { keywordsNormalized, kind, ...rest } = item;
  const mine = conflicts.filter((c) => c.ids.includes(item.id));
  return {
    ...rest,
    conflicts: mine.map((c) => ({ keyword: c.keyword, withIds: c.ids.filter((id) => id !== item.id) })),
  };
}

// The texts of an item, one per language: FAQ answers or rule replies.
const textsOf = (item) => (item.kind === 'faq'
  ? item.translations.map((t) => ({ language: t.language, text: t.answer, label: t.question }))
  : item.replies.map((r) => ({ language: r.language, text: r.body, label: item.name })));

// Same order as welcome and away texts: the asked language, the business
// default, then whatever exists. fellBack = not in the asked language.
export function pickText(item, { language, defaultLanguage }) {
  const texts = textsOf(item).filter((t) => t.text.trim());
  const chosen = texts.find((t) => t.language === language) ?? texts.find((t) => t.language === defaultLanguage) ?? texts[0] ?? null;
  return chosen ? { ...chosen, fellBack: chosen.language !== language } : null;
}

// Every enabled item that can answer on this number, rules and FAQs apart.
// accountId null = only the items for all numbers.
export async function loadForNumber(businessId, accountId, { trx } = {}) {
  const [faqs, rules] = await Promise.all([
    repo.list('faq', businessId, { accountId, enabledOnly: true, trx }),
    repo.list('keyword', businessId, { accountId, enabledOnly: true, trx }),
  ]);
  return { rules: rules.map((r) => toItem('keyword', r)), faqs: faqs.map((f) => toItem('faq', f)) };
}

// Is this enabled item allowed to answer on this number? (n8n's choice is checked, never trusted.)
export async function itemAnswersOn(kind, businessId, id, accountId) {
  const row = await repo.find(kind, businessId, id);
  if (!row || !row.is_enabled) return null;
  if (row.whatsapp_account_id && row.whatsapp_account_id !== accountId) return null;
  return row;
}

// The list for a page, with conflict warnings computed over every item that
// could answer together (same kind, priority, scope and keyword).
export async function listWithConflicts(kind, businessId, accountId) {
  const [rows, all] = await Promise.all([
    repo.list(kind, businessId, { accountId }),
    accountId === undefined ? null : repo.list(kind, businessId, {}),
  ]);
  const items = rows.map((r) => toItem(kind, r));
  const conflicts = findConflicts(all ? all.map((r) => toItem(kind, r)) : items);
  return items.map((i) => toDto(i, conflicts));
}

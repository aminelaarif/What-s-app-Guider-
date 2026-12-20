// FAQs and keyword rules (M10): database rows → API objects, and the answer
// to a message (which item wins, and its text in the customer's language).
import { fillTemplate } from '../../lib/template.js';
import { detectLanguage } from '../../lib/languageDetect.js';
import * as repo from './replies.repository.js';
import { findConflicts, findMatches } from './matcher.js';

export const REPLY_PLACEHOLDERS = ['customer_name', 'business_name'];
export const MAX_FAQS = 500;
export const MAX_RULES = 300;

// Rows → the shape the matcher and the API use.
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

// A label in the dashboard language when possible (FAQ question / rule name).
function labelOf(item, language, defaultLanguage) {
  if (item.kind === 'keyword') return item.name;
  const t = item.translations.find((x) => x.language === language)
    ?? item.translations.find((x) => x.language === defaultLanguage) ?? item.translations[0];
  return t?.question ?? '';
}

// Every enabled item that can answer on this number (accountId null = items for all numbers only).
export async function loadMatchable(businessId, accountId, { trx } = {}) {
  const [faqs, rules] = await Promise.all([
    repo.list('faq', businessId, { accountId, enabledOnly: true, trx }),
    repo.list('keyword', businessId, { accountId, enabledOnly: true, trx }),
  ]);
  return [...rules.map((r) => toItem('keyword', r)), ...faqs.map((f) => toItem('faq', f))];
}

// The answer to `text` on this number, in `language`.
// Returns { textNormalized, winner, candidates } where winner (or null) is
// { kind, id, label, keyword, matchType, priority, accountId, reply: { language, text, fellBack } }.
export async function matchMessage(business, { accountId, text, language, customerName }, { trx } = {}) {
  const items = await loadMatchable(business.id, accountId, { trx });
  const result = findMatches(text, items, { accountId });
  const describe = (c) => ({
    kind: c.kind,
    id: c.id,
    label: labelOf(c, language, business.default_language),
    keyword: c.match.keyword,
    matchType: c.matchType,
    priority: c.priority,
    accountId: c.accountId,
    // M12: what a keyword rule does: reply_text or handoff.
    actionType: c.kind === 'keyword' ? c.actionType : null,
    lostBecause: c.lostBecause ?? null,
  });
  let winner = null;
  if (result.winner) {
    const picked = pickText(result.winner, { language, defaultLanguage: business.default_language });
    winner = {
      ...describe(result.winner),
      reply: picked && {
        language: picked.language,
        fellBack: picked.fellBack,
        text: fillTemplate(picked.text, { customer_name: customerName, business_name: business.name }),
      },
    };
  }
  return { textNormalized: result.text, winner, candidates: result.candidates.map(describe) };
}

// Language for the "Test a message" tool: the one picked, or a guess from the
// words (like a real customer's first message), or the business default.
export function testLanguage(business, text, chosen) {
  if (chosen) return { language: chosen, source: 'chosen' };
  const detected = detectLanguage(text, business.enabled_languages);
  if (detected) return { language: detected, source: 'detected' };
  return { language: business.default_language, source: 'default' };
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

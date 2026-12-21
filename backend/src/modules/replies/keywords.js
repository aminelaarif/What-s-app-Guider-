// Keywords of FAQs and keyword rules, as the dashboard saves them.
//
// The backend doesn't match messages against keywords: n8n does (Gemini uses
// keywords as hints, the fallback matches them). Here they are only cleaned
// (no blanks, no duplicates after normalize()) and checked for conflicts, so
// the dashboard can warn about two items that would answer the same words.
import { normalize } from '../../lib/textNormalize.js';

export const MATCH_TYPES = ['contains_any', 'exact', 'starts_with'];

// Keywords as the business typed them → { keywords, normalized } with blanks and
// duplicates (after normalizing) removed. "Prix", "prix!" → one keyword.
export function cleanKeywords(list) {
  const keywords = [];
  const normalized = [];
  for (const raw of list) {
    const kw = String(raw).trim();
    const n = normalize(kw);
    if (!n || normalized.includes(n)) continue;
    keywords.push(kw);
    normalized.push(n);
  }
  return { keywords, normalized };
}

// Two enabled items of the same kind, same priority and same scope, sharing a
// keyword: which one the fallback picks depends on the keyword length or age,
// which surprises people. The dashboard warns about these.
// Returns [{ keyword, ids: [a, b, ...] }].
export function findConflicts(items) {
  const groups = new Map();
  for (const item of items) {
    if (!item.isEnabled) continue;
    item.keywordsNormalized.forEach((kw, i) => {
      const key = `${item.kind}|${item.priority}|${item.accountId ?? '*'}|${kw}`;
      if (!groups.has(key)) groups.set(key, { keyword: item.keywords[i] ?? kw, ids: [] });
      const g = groups.get(key);
      if (!g.ids.includes(item.id)) g.ids.push(item.id);
    });
  }
  return [...groups.values()].filter((g) => g.ids.length > 1);
}

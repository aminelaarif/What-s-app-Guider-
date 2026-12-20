// Which keyword rule or FAQ answers a message (M10). Pure functions, no
// database: the same code runs for real messages (n8n → /internal/v1/automation/match)
// and for the "Test a message" tool in the dashboard.
//
// 1. The message and every keyword go through normalize() (lib/textNormalize.js),
//    so "PRIX ?", "prix" and "Prix!!" are the same, and so are "قَدَّاش" and "قداش".
// 2. A keyword matches by whole words, never inside another word: "prix"
//    matches "le prix svp" but not "prixe". For Arabic keywords, the little
//    words that stick to the front ("و", "ب", "ال", "بال"...) are allowed:
//    "قداش" also matches "بقداش", "سوم" matches "السوم".
// 3. Among the items that match, ONE wins (docs/02 §6.3 conflict handling):
//      keyword rules beat FAQs (they are the business's explicit orders), then
//      higher priority → this number's own item over an "All numbers" one →
//      longer matched keyword (more specific) → older item.
import { normalize } from '../../lib/textNormalize.js';

export const MATCH_TYPES = ['contains_any', 'exact', 'starts_with'];

// Arabic letters that are written attached to the next word: and (و), so (ف),
// with/by (ب), for (ل), like (ك), the (ال) and their combinations.
const ARABIC_PREFIXES = ['وال', 'بال', 'فال', 'كال', 'لل', 'ال', 'و', 'ف', 'ب', 'ل', 'ك'];
const ARABIC_START = /^[\u0600-\u06FF]/;

// Does `word` (from the message) equal `keywordWord`, allowing an Arabic prefix?
function sameWord(word, keywordWord) {
  if (word === keywordWord) return true;
  if (!ARABIC_START.test(keywordWord)) return false;
  return ARABIC_PREFIXES.some((p) => word.length === p.length + keywordWord.length && word.startsWith(p) && word.endsWith(keywordWord));
}

// Do the message words contain the keyword words, side by side, starting at `at`?
function wordsAt(words, keywordWords, at) {
  if (at + keywordWords.length > words.length) return false;
  for (let i = 0; i < keywordWords.length; i++) {
    const w = words[at + i];
    // Only the first word of the keyword may carry a prefix ("بالسوم" → "سوم").
    if (i === 0 ? !sameWord(w, keywordWords[0]) : w !== keywordWords[i]) return false;
  }
  return true;
}

// text and keyword are already normalize()'d.
export function keywordMatches(text, keyword, matchType = 'contains_any') {
  if (!text || !keyword) return false;
  const words = text.split(' ');
  const keywordWords = keyword.split(' ');
  if (matchType === 'exact') return words.length === keywordWords.length && wordsAt(words, keywordWords, 0);
  if (matchType === 'starts_with') return wordsAt(words, keywordWords, 0);
  for (let at = 0; at < words.length; at++) if (wordsAt(words, keywordWords, at)) return true;
  return false;
}

// The longest keyword of the item found in the text, or null.
// item: { keywords, keywordsNormalized, matchType }
export function matchedKeyword(text, item) {
  let best = null;
  item.keywordsNormalized.forEach((kw, i) => {
    if (keywordMatches(text, kw, item.matchType) && (!best || kw.length > best.normalized.length)) {
      best = { keyword: item.keywords[i] ?? kw, normalized: kw };
    }
  });
  return best;
}

// Can this item answer on this number? accountId null = only "All numbers" items.
export function appliesTo(item, accountId) {
  return item.accountId === null || (accountId != null && item.accountId === accountId);
}

const KIND_RANK = { keyword: 0, faq: 1 };

// Negative = a goes first. Returns [order, reason] where reason says what decided.
function compare(a, b) {
  if (a.kind !== b.kind) return [KIND_RANK[a.kind] - KIND_RANK[b.kind], 'rule_beats_faq'];
  if (a.priority !== b.priority) return [b.priority - a.priority, 'lower_priority'];
  const aOwn = a.accountId !== null;
  const bOwn = b.accountId !== null;
  if (aOwn !== bOwn) return [aOwn ? -1 : 1, 'number_specific_first'];
  if (a.match.normalized.length !== b.match.normalized.length) return [b.match.normalized.length - a.match.normalized.length, 'shorter_keyword'];
  const age = new Date(a.createdAt) - new Date(b.createdAt);
  if (age !== 0) return [age, 'newer'];
  return [a.id < b.id ? -1 : 1, 'newer'];
}

// items: [{ kind: 'keyword' | 'faq', id, accountId, keywords, keywordsNormalized,
//           matchType, priority, isEnabled, createdAt, ... }]
// Returns { text: normalized text, winner, candidates } where candidates are the
// matching items, best first, each with `match` (the keyword found) and, for
// all but the winner, `lostBecause` (why it didn't win).
export function findMatches(text, items, { accountId = null } = {}) {
  const normalized = normalize(text);
  if (!normalized) return { text: normalized, winner: null, candidates: [] };
  const candidates = [];
  for (const item of items) {
    if (!item.isEnabled || !appliesTo(item, accountId)) continue;
    const match = matchedKeyword(normalized, item);
    if (match) candidates.push({ ...item, match });
  }
  candidates.sort((a, b) => compare(a, b)[0]);
  const [winner = null] = candidates;
  for (const c of candidates.slice(1)) c.lostBecause = compare(winner, c)[1];
  return { text: normalized, winner, candidates };
}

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
// keyword: which one answers depends on the keyword length or age, which
// surprises people. The dashboard warns about these.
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

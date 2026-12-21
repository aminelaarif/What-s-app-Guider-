// The keyword fallback: which keyword rule or FAQ answers a message when
// Gemini can't (switched off for the number, no API key, timeout, rate limit,
// invalid answer). Same rules as before the AI:
//
// 1. The message goes through normalize() (normalize.js); the keywords come
//    already normalized from the backend (settings.*.keywords_normalized).
// 2. A keyword matches by whole words, never inside another word: "prix"
//    matches "le prix svp" but not "prixe". For Arabic keywords, the little
//    words that stick to the front ("و", "ب", "ال", "بال"...) are allowed.
// 3. Among the items that match, ONE wins: keyword rules beat FAQs (they are
//    the business's explicit orders), then higher priority → this number's
//    own item over an "All numbers" one → longer matched keyword → older item.
import { normalize } from './normalize.js';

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
// item: { keywords, keywords_normalized, match_type } (as in the webhook settings)
export function matchedKeyword(text, item) {
  let best = null;
  (item.keywords_normalized || []).forEach((kw, i) => {
    if (keywordMatches(text, kw, item.match_type) && (!best || kw.length > best.normalized.length)) {
      best = { keyword: (item.keywords || [])[i] ?? kw, normalized: kw };
    }
  });
  return best;
}

const KIND_RANK = { keyword: 0, faq: 1 };

// Negative = a goes first.
function compare(a, b) {
  if (a.kind !== b.kind) return KIND_RANK[a.kind] - KIND_RANK[b.kind];
  if (a.priority !== b.priority) return b.priority - a.priority;
  if (a.own_number !== b.own_number) return a.own_number ? -1 : 1;
  if (a.match.normalized.length !== b.match.normalized.length) return b.match.normalized.length - a.match.normalized.length;
  const age = new Date(a.created_at) - new Date(b.created_at);
  if (age !== 0) return age;
  return a.id < b.id ? -1 : 1;
}

// settings: the webhook's settings (keyword_rules and faqs of this number only).
// Returns { winner, candidates }: winner = { kind, id, keyword, ... } or null.
export function findKeywordMatch(text, settings) {
  const normalized = normalize(text);
  if (!normalized) return { winner: null, candidates: [] };
  const items = [
    ...(settings.keyword_rules || []).map((r) => ({ ...r, kind: 'keyword' })),
    ...(settings.faqs || []).map((f) => ({ ...f, kind: 'faq' })),
  ];
  const candidates = [];
  for (const item of items) {
    const match = matchedKeyword(normalized, item);
    if (match) candidates.push({ ...item, match });
  }
  candidates.sort(compare);
  return { winner: candidates[0] || null, candidates };
}

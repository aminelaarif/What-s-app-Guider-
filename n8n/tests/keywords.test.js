import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './load.js';

const { normalize, findKeywordMatch, keywordMatches } = load('15-decide.json', 'Prepare');

const m = (text, keyword, type) => keywordMatches(normalize(text), normalize(keyword), type);

// An item as it comes in the webhook settings (keywords already normalized by the backend).
let n = 0;
function item({ kind = 'faq', keywords, matchType = 'contains_any', priority = 0, own = false, createdAt, action = 'reply_text' } = {}) {
  n += 1;
  return {
    kind, id: `${kind}-${n}`, own_number: own, keywords, keywords_normalized: keywords.map(normalize), match_type: matchType, priority, action,
    created_at: (createdAt ?? new Date(Date.UTC(2026, 0, 1, 0, n))).toISOString(),
  };
}
// The webhook settings of one number holding these items.
const settingsOf = (items) => ({ keyword_rules: items.filter((i) => i.kind === 'keyword'), faqs: items.filter((i) => i.kind === 'faq') });
const findMatches = (text, items) => findKeywordMatch(text, settingsOf(items));

describe('keywordMatches', () => {
  it('matches whole words anywhere, whatever the case, accents or punctuation', () => {
    assert.equal(m('Bonjour, le PRIX svp ?', 'prix'), true);
    assert.equal(m('Réservation demain', 'reservation'), true);
    assert.equal(m('prixe', 'prix'), false, 'not inside another word');
    assert.equal(m('surprix', 'prix'), false);
  });
  it('matches keywords of several words side by side', () => {
    assert.equal(m('quelle est votre adresse exacte', 'votre adresse'), true);
    assert.equal(m('adresse de votre club', 'votre adresse'), false);
  });
  it('matches Tunisian Arabizi and Arabic, with or without diacritics', () => {
    assert.equal(m('Aslema 9adeh soum terrain?', '9adeh'), true);
    assert.equal(m('قَدَّاشْ السوم؟', 'قداش'), true);
    assert.equal(m('قداش', 'قَدَّاش'), true, 'diacritics in the keyword too');
    assert.equal(m('9adech', '9adeh'), false, 'a different spelling is a different keyword');
  });
  it('allows the Arabic prefixes stuck to a word (و ب ال بال…)', () => {
    assert.equal(m('بقداش الساعة', 'قداش'), true);
    assert.equal(m('شنوة السوم', 'سوم'), true);
    assert.equal(m('وبالسوم', 'سوم'), false, 'only one known prefix');
    assert.equal(m('والسوم', 'سوم'), true);
    assert.equal(m('lprix', 'prix'), false, 'not for Latin words');
  });
  it('exact = the whole message, starts_with = the first words', () => {
    assert.equal(m('Menu', 'menu', 'exact'), true);
    assert.equal(m('menu svp', 'menu', 'exact'), false);
    assert.equal(m('menu svp', 'menu', 'starts_with'), true);
    assert.equal(m('le menu', 'menu', 'starts_with'), false);
  });
  it('handles Arabic-Indic digits and emoji', () => {
    assert.equal(m('١', '1', 'exact'), true);
    assert.equal(m('prix 🎾🎾', 'prix', 'exact'), true);
  });
});

describe('findKeywordMatch: who answers (the fallback)', () => {
  it('returns nothing for empty text or no match', () => {
    assert.equal(findMatches('👍', [item({ keywords: ['prix'] })]).winner, null);
    assert.equal(findMatches('bonjour', [item({ keywords: ['prix'] })]).winner, null);
  });
  it('keyword rules beat FAQs, even with a lower priority', () => {
    const faq = item({ keywords: ['prix'], priority: 100 });
    const rule = item({ kind: 'keyword', keywords: ['prix'], priority: 0 });
    assert.equal(findMatches('prix ?', [faq, rule]).winner.id, rule.id);
  });
  it('then higher priority, then this number before all numbers, then longer keyword, then older', () => {
    const low = item({ keywords: ['prix'], priority: 1 });
    const high = item({ keywords: ['prix'], priority: 5 });
    assert.equal(findMatches('prix', [low, high]).winner.id, high.id);

    const shared = item({ keywords: ['prix'] });
    const own = item({ keywords: ['prix'], own: true });
    assert.equal(findMatches('prix', [shared, own]).winner.id, own.id);

    const short = item({ keywords: ['prix'] });
    const long = item({ keywords: ['prix terrain'] });
    assert.equal(findMatches('le prix terrain', [short, long]).winner.id, long.id);

    const older = item({ keywords: ['prix'], createdAt: new Date('2026-01-01') });
    const newer = item({ keywords: ['prix'], createdAt: new Date('2026-02-01') });
    assert.equal(findMatches('prix', [newer, older]).winner.id, older.id);
  });
  it('reports the keyword found', () => {
    const on = item({ keywords: ['tarif', 'Prix', '9adeh'] });
    const r = findMatches('9adeh?', [on]);
    assert.equal(r.winner.id, on.id);
    assert.deepEqual(r.winner.match, { keyword: '9adeh', normalized: '9adeh' });
  });
});

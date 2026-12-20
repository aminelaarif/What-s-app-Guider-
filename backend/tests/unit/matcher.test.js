import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from '../../src/lib/textNormalize.js';
import { cleanKeywords, findConflicts, findMatches, keywordMatches } from '../../src/modules/replies/matcher.js';

const m = (text, keyword, type) => keywordMatches(normalize(text), normalize(keyword), type);

let n = 0;
function item({ kind = 'faq', keywords, matchType = 'contains_any', priority = 0, accountId = null, isEnabled = true, createdAt } = {}) {
  n += 1;
  const { keywords: kws, normalized } = cleanKeywords(keywords);
  return {
    kind, id: `${kind}-${n}`, accountId, keywords: kws, keywordsNormalized: normalized, matchType, priority, isEnabled,
    createdAt: createdAt ?? new Date(Date.UTC(2026, 0, 1, 0, n)),
  };
}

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

describe('findMatches: who answers', () => {
  it('returns nothing for empty text or no match', () => {
    assert.equal(findMatches('👍', [item({ keywords: ['prix'] })]).winner, null);
    assert.equal(findMatches('bonjour', [item({ keywords: ['prix'] })]).winner, null);
  });
  it('keyword rules beat FAQs, even with a lower priority', () => {
    const faq = item({ keywords: ['prix'], priority: 100 });
    const rule = item({ kind: 'keyword', keywords: ['prix'], priority: 0 });
    const r = findMatches('prix ?', [faq, rule]);
    assert.equal(r.winner.id, rule.id);
    assert.equal(r.candidates[1].lostBecause, 'rule_beats_faq');
  });
  it('then higher priority, then this number before all numbers, then longer keyword, then older', () => {
    const low = item({ keywords: ['prix'], priority: 1 });
    const high = item({ keywords: ['prix'], priority: 5 });
    assert.equal(findMatches('prix', [low, high]).winner.id, high.id);
    assert.equal(findMatches('prix', [low, high]).candidates[1].lostBecause, 'lower_priority');

    const shared = item({ keywords: ['prix'] });
    const own = item({ keywords: ['prix'], accountId: 'A' });
    const onA = findMatches('prix', [shared, own], { accountId: 'A' });
    assert.equal(onA.winner.id, own.id);
    assert.equal(onA.candidates[1].lostBecause, 'number_specific_first');
    assert.equal(findMatches('prix', [shared, own], { accountId: 'B' }).winner.id, shared.id, 'not on another number');
    assert.equal(findMatches('prix', [shared, own]).candidates.length, 1, 'no number = all-numbers items only');

    const short = item({ keywords: ['prix'] });
    const long = item({ keywords: ['prix terrain'] });
    const r = findMatches('le prix terrain', [short, long]);
    assert.equal(r.winner.id, long.id);
    assert.equal(r.candidates[1].lostBecause, 'shorter_keyword');

    const older = item({ keywords: ['prix'], createdAt: new Date('2026-01-01') });
    const newer = item({ keywords: ['prix'], createdAt: new Date('2026-02-01') });
    assert.equal(findMatches('prix', [newer, older]).winner.id, older.id);
    assert.equal(findMatches('prix', [newer, older]).candidates[1].lostBecause, 'newer');
  });
  it('skips switched-off items and reports the keyword found', () => {
    const off = item({ keywords: ['prix'], isEnabled: false });
    const on = item({ keywords: ['tarif', 'Prix', '9adeh'] });
    const r = findMatches('9adeh?', [off, on]);
    assert.equal(r.winner.id, on.id);
    assert.deepEqual(r.winner.match, { keyword: '9adeh', normalized: '9adeh' });
  });
});

describe('cleanKeywords and findConflicts', () => {
  it('drops blanks and duplicates after normalizing', () => {
    assert.deepEqual(cleanKeywords(['Prix', 'prix!', ' ', '👍', 'قَدَّاش', 'قداش']), { keywords: ['Prix', 'قَدَّاش'], normalized: ['prix', 'قداش'] });
  });
  it('warns about the same keyword at the same priority and scope', () => {
    const a = item({ keywords: ['prix', 'tarif'] });
    const b = item({ keywords: ['PRIX'] });
    const c = item({ keywords: ['prix'], priority: 3 }); // other priority: decided
    const d = item({ keywords: ['prix'], accountId: 'A' }); // other scope: decided
    const e = item({ kind: 'keyword', keywords: ['prix'] }); // other kind: rules win
    const f = item({ keywords: ['prix'], isEnabled: false });
    assert.deepEqual(findConflicts([a, b, c, d, e, f]), [{ keyword: 'prix', ids: [a.id, b.id] }]);
  });
});

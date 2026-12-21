import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanKeywords, findConflicts } from '../../src/modules/replies/keywords.js';

let n = 0;
function item({ kind = 'faq', keywords, priority = 0, accountId = null, isEnabled = true } = {}) {
  n += 1;
  const { keywords: kws, normalized } = cleanKeywords(keywords);
  return { kind, id: `${kind}-${n}`, accountId, keywords: kws, keywordsNormalized: normalized, priority, isEnabled };
}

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

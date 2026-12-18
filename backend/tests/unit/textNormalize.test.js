import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from '../../src/lib/textNormalize.js';

describe('normalize (text matching)', () => {
  it('lowercases, removes punctuation and collapses spaces', () => {
    assert.equal(normalize('  Bonjour,   PRIX ?!  '), 'bonjour prix');
  });
  it('keeps Tunisian Arabizi digits inside words', () => {
    assert.equal(normalize('Aslema, 9adeh soum terrain?'), 'aslema 9adeh soum terrain');
    assert.equal(normalize('3aslema 7ata 5ir'), '3aslema 7ata 5ir');
  });
  it('removes Arabic diacritics and tatweel', () => {
    assert.equal(normalize('قَدَّاش'), 'قداش');
    assert.equal(normalize('السـلام'), 'السلام');
  });
  it('unifies Arabic letter variants', () => {
    assert.equal(normalize('أهلا إسم آخر'), 'اهلا اسم اخر');
    assert.equal(normalize('مدرسة'), 'مدرسه');
    assert.equal(normalize('على'), 'علي');
  });
  it('turns Arabic-Indic digits into 0-9', () => {
    assert.equal(normalize('٣ ساعات'), '3 ساعات');
  });
  it('removes French accents and emoji', () => {
    assert.equal(normalize('Café réservé 👋🎾'), 'cafe reserve');
  });
  it('makes the same word written differently compare equal', () => {
    assert.equal(normalize('قَدَّاشْ؟'), normalize('قداش'));
    assert.equal(normalize('PRIX!!!'), normalize('prix'));
  });
  it('returns an empty string for empty or non-text input', () => {
    assert.equal(normalize(''), '');
    assert.equal(normalize(null), '');
    assert.equal(normalize('👍'), '');
  });
});

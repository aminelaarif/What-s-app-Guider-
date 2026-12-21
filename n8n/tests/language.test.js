import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './load.js';

const { detectLanguage, languageRequest, parseLanguageChoice } = load('15-decide.json', 'Prepare');

const ALL = ['ar', 'ar-TN', 'fr', 'en'];

describe('detectLanguage', () => {
  it('recognises the four languages in typical first messages', () => {
    assert.equal(detectLanguage('Bonjour, combien coûte le terrain ce soir ?', ALL), 'fr');
    assert.equal(detectLanguage('Hi, how much is a court for tomorrow?', ALL), 'en');
    assert.equal(detectLanguage('Aslema, 9adeh soum terrain?', ALL), 'ar-TN');
    assert.equal(detectLanguage('n7eb nreservi lyoum', ALL), 'ar-TN', 'Arabizi digits');
    assert.equal(detectLanguage('قداش سوم التيران؟', ALL), 'ar-TN');
  });

  it('answers Arabic text in the Arabic the business uses', () => {
    assert.equal(detectLanguage('السلام عليكم', ['ar', 'fr']), 'ar');
    assert.equal(detectLanguage('السلام عليكم', ['ar-TN', 'fr']), 'ar-TN');
    assert.equal(detectLanguage('aslema barcha', ['ar', 'en']), 'ar');
    assert.equal(detectLanguage('السلام عليكم', ['fr', 'en']), null, 'no Arabic offered');
  });

  it('returns null when it is not sure', () => {
    for (const text of ['ok', '👍', '123', '', '   ', 'hello bonjour', 'Salam']) {
      assert.equal(detectLanguage(text, ALL), null, JSON.stringify(text));
    }
    assert.equal(detectLanguage(null, ALL), null);
  });

  it('never returns a language the business does not use', () => {
    assert.equal(detectLanguage('Hi, how much is a court?', ['fr', 'ar']), null);
    assert.equal(detectLanguage('Bonjour, merci', ['en']), null);
  });
});

describe('languageRequest', () => {
  it('spots a message that is only a language choice', () => {
    assert.equal(languageRequest('Français', ALL), 'fr');
    assert.equal(languageRequest('  english!! ', ALL), 'en');
    assert.equal(languageRequest('عربي', ALL), 'ar');
    assert.equal(languageRequest('tounsi', ALL), 'ar-TN');
    assert.equal(languageRequest('بالتونسي', ALL), 'ar-TN');
  });

  it('ignores ordinary messages and languages the business does not offer', () => {
    assert.equal(languageRequest('bonjour', ALL), null);
    assert.equal(languageRequest('je parle français', ALL), null, 'only the whole message counts');
    assert.equal(languageRequest('english', ['fr', 'ar-TN']), null);
  });

  it('maps Arabic to Tunisian (and back) when only one is offered', () => {
    assert.equal(languageRequest('عربي', ['ar-TN', 'fr']), 'ar-TN');
    assert.equal(languageRequest('tounsi', ['ar', 'fr']), 'ar');
  });
});

describe('parseLanguageChoice', () => {
  const options = ['ar-TN', 'fr', 'en'];
  it('accepts the number in any form, or a language name', () => {
    assert.equal(parseLanguageChoice('1', options), 'ar-TN');
    assert.equal(parseLanguageChoice('2️⃣', options), 'fr');
    assert.equal(parseLanguageChoice('٣', options), 'en');
    assert.equal(parseLanguageChoice(' 2. ', options), 'fr');
    assert.equal(parseLanguageChoice('English', options), 'en');
  });
  it('returns null for anything else', () => {
    for (const text of ['4', '0', 'ok', '12', 'bonjour', '']) assert.equal(parseLanguageChoice(text, options), null, text);
  });
});

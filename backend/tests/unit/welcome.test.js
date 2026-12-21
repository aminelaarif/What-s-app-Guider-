import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { menuLanguages } from '../../src/modules/welcome/welcome.service.js';

describe('menuLanguages', () => {
  const business = { default_language: 'fr', enabled_languages: ['ar-TN', 'fr', 'en'], welcome_ask_language: true };
  const templates = [
    { language: 'ar-TN', body: 'Aslema', is_enabled: true },
    { language: 'fr', body: 'Bonjour', is_enabled: true },
    { language: 'en', body: 'Hello', is_enabled: false },
  ];

  it('lists languages with a welcome switched on, default first', () => {
    assert.deepEqual(menuLanguages(business, templates), ['fr', 'ar-TN']);
  });
  it('leaves out languages the business does not use', () => {
    assert.deepEqual(menuLanguages({ ...business, enabled_languages: ['fr'] }, templates), ['fr']);
  });
});

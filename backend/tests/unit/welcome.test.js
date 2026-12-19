import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fillPlaceholders, menuLanguages, pickTemplate, welcomeStep } from '../../src/modules/welcome/welcome.service.js';

describe('fillPlaceholders', () => {
  it('fills the customer and business names', () => {
    assert.equal(
      fillPlaceholders('Aslema {{customer_name}} 👋 Merhbé bik fi {{ business_name }}!', { customerName: 'Sami', businessName: 'Padel Club' }),
      'Aslema Sami 👋 Merhbé bik fi Padel Club!',
    );
  });

  it('leaves no gap when the name is unknown', () => {
    const names = { customerName: null, businessName: 'Padel Club' };
    assert.equal(fillPlaceholders('Hello {{customer_name}}, welcome to {{business_name}}!', names), 'Hello, welcome to Padel Club!');
    assert.equal(fillPlaceholders('Bonjour {{customer_name}} !', names), 'Bonjour !');
    assert.equal(fillPlaceholders('مرحبا {{customer_name}}، أهلا بك', names), 'مرحبا، أهلا بك');
    assert.equal(fillPlaceholders('{{customer_name}}\nLine two', names), 'Line two');
  });

  it('keeps line breaks and unknown placeholders as written', () => {
    assert.equal(fillPlaceholders('Hi!\n\n1. Book\n2. Prices {{other}}', { customerName: 'A', businessName: 'B' }), 'Hi!\n\n1. Book\n2. Prices {{other}}');
  });
});

describe('pickTemplate', () => {
  const rows = [
    { language: 'fr', body: 'Bonjour', is_enabled: true },
    { language: 'ar-TN', body: 'Aslema', is_enabled: true },
    { language: 'en', body: 'Hello', is_enabled: false },
  ];

  it("uses the customer's language when it has a text switched on", () => {
    assert.equal(pickTemplate(rows, { language: 'fr', defaultLanguage: 'ar-TN' }).body, 'Bonjour');
  });

  it('falls back to the default language, then to any text switched on', () => {
    assert.equal(pickTemplate(rows, { language: 'en', defaultLanguage: 'ar-TN' }).body, 'Aslema', 'en is switched off');
    assert.equal(pickTemplate(rows, { language: 'ar', defaultLanguage: 'en' }).body, 'Bonjour');
  });

  it('returns null when nothing is switched on', () => {
    assert.equal(pickTemplate([{ language: 'fr', body: 'x', is_enabled: false }], { language: 'fr', defaultLanguage: 'fr' }), null);
    assert.equal(pickTemplate([], { language: 'fr', defaultLanguage: 'fr' }), null);
  });
});

describe('welcomeStep', () => {
  const business = { default_language: 'fr', enabled_languages: ['ar-TN', 'fr', 'en'], welcome_ask_language: true };
  const templates = [
    { language: 'ar-TN', body: 'Aslema', is_enabled: true },
    { language: 'fr', body: 'Bonjour', is_enabled: true },
    { language: 'en', body: 'Hello', is_enabled: false },
  ];
  const step = (over = {}) => welcomeStep({ business, templates, customer: { welcomed_at: null, language: null }, conversation: { automation_state: {} }, ...over });

  it('lists languages with a welcome, default first', () => {
    assert.deepEqual(menuLanguages(business, templates), ['fr', 'ar-TN']);
  });
  it('asks for the language first, then welcomes', () => {
    assert.equal(step(), 'ask_language');
    assert.equal(step({ conversation: { automation_state: { awaiting: 'language_choice', ask_count: 1 } } }), 'ask_language');
    assert.equal(step({ conversation: { automation_state: { awaiting: 'language_choice', ask_count: 2 } } }), 'welcome');
    assert.equal(step({ languageChoice: 'fr' }), 'welcome');
    assert.equal(step({ languageRequest: 'en' }), 'welcome');
    assert.equal(step({ customer: { welcomed_at: null, language: 'fr' } }), 'welcome');
    assert.equal(step({ business: { ...business, welcome_ask_language: false } }), 'welcome');
  });
  it('none once welcomed or with no welcome on', () => {
    assert.equal(step({ customer: { welcomed_at: new Date(), language: null } }), 'none');
    assert.equal(step({ templates: [] }), 'none');
  });
});

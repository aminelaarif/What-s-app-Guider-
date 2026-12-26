import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './load.js';

const { buildPrompt, fallbackAnalysis, fixedChecks, planActions, welcomeStep } = load('15-decide.json', 'Prepare');
// The node after Gemini has its own copy of the decision code: test that one.
const { parseGeminiAnswer, geminiError, pausedUntil, nextDailyReset, planActions: planAfterGemini } = load('15-decide.json', 'Decide');

const FAQ = 'f0000000-0000-4000-8000-000000000001';
const RULE = 'r0000000-0000-4000-8000-000000000002';
const HANDOFF_RULE = 'r0000000-0000-4000-8000-000000000003';

// A webhook (schema 2.0) for a customer writing to one number. over: deep-ish overrides.
function event(over = {}) {
  const settings = {
    languages: { default: 'fr', enabled: ['fr', 'en', 'ar-TN'], confirmations: { fr: 'C’est noté (fr)', en: 'Got it (en)', 'ar-TN': 'باهي (ar-TN)' } },
    hours: { state: 'open', is_open: true, away_kind: null, replies_when_closed: true, timezone: 'Africa/Tunis' },
    away: { kind: null, interval_minutes: 240, recently_sent: false, texts: {} },
    welcome: { welcomed: true, ask_language: true, menu_options: ['fr', 'ar-TN'], awaiting_language_choice: false, asked_options: [], ask_count: 0, max_asks: 2, texts: { fr: 'Bienvenue !', 'ar-TN': 'Marhba !' } },
    handoff: { send_message: true, auto_resume_hours: null },
    keyword_rules: [
      { id: RULE, name: 'Promo', keywords: ['promo'], keywords_normalized: ['promo'], match_type: 'contains_any', priority: 0, action: 'reply_text', own_number: true, created_at: '2026-01-01T00:00:00Z', replies: { fr: 'Promo -20%' } },
      { id: HANDOFF_RULE, name: 'Talk to someone', keywords: ['employee'], keywords_normalized: ['employee'], match_type: 'contains_any', priority: 0, action: 'handoff', own_number: false, created_at: '2026-01-01T00:00:00Z', replies: {} },
    ],
    faqs: [
      { id: FAQ, keywords: ['prix', '9adeh'], keywords_normalized: ['prix', '9adeh'], match_type: 'contains_any', priority: 0, own_number: false, created_at: '2026-01-01T00:00:00Z', texts: { fr: { question: 'Prix ?', answer: '40 DT' }, en: { question: 'Price?', answer: '40 TND' } } },
    ],
    ai: { enabled: true, business_description: 'Padel club', instructions: '', min_confidence: 0.6, handoff_when_unsure: false, extract_fields: ['date', 'time', 'party_size'] },
    orders: { enabled: false },
    ...over.settings,
  };
  for (const k of ['hours', 'away', 'welcome', 'ai', 'orders']) if (over[k]) settings[k] = { ...settings[k], ...over[k] };
  return {
    schema_version: '2.0', event_id: 'evt-1', context_token: 'tok',
    business: { id: 'b1', name: 'Padel Club', default_language: 'fr', enabled_languages: ['fr', 'en', 'ar-TN'], automation_enabled: true, timezone: 'Africa/Tunis', ...over.business },
    whatsapp_account: { id: 'acc-a', label: 'Courts' },
    customer: { id: 'c1', name: 'Sami', phone_number: '+21655123456', language: null, is_blocked: false, ...over.customer },
    conversation: { id: 'conv1', handling_mode: 'bot', ...over.conversation },
    message: { id: 'm1', type: 'text', text: 'Bonjour, quel est le prix ?', ...over.message },
    settings,
    recent_messages: over.recent_messages ?? [],
  };
}
const ai = (over = {}) => ({ source: 'ai', language: 'fr', language_source: 'detected', intent: 'question', match: null, wants_human: false, ...over });

describe('fixedChecks: rules that need no AI', () => {
  it('stops for automation off, blocked customers and human mode', () => {
    assert.deepEqual(fixedChecks(event({ business: { automation_enabled: false } })), { stop: true, reason: 'automation_off' });
    assert.equal(fixedChecks(event({ customer: { is_blocked: true } })).reason, 'blocked');
    assert.equal(fixedChecks(event({ conversation: { handling_mode: 'human' } })).reason, 'human_mode');
  });
  it('#ping → pong, no AI', () => {
    const r = fixedChecks(event({ message: { text: ' #PING ' } }));
    assert.equal(r.done, true);
    assert.deepEqual(r.actions, [{ type: 'send', step: 'test', source: 'test', text: 'pong ✅' }]);
  });
  it('a new customer gets the language list first; "2" picks the language and gets the welcome', () => {
    const first = fixedChecks(event({ welcome: { welcomed: false } }));
    assert.deepEqual(first.actions, [{ type: 'language_menu' }]);
    assert.equal(first.analysis.source, 'rules');

    const choice = fixedChecks(event({ welcome: { welcomed: false, awaiting_language_choice: true, asked_options: ['fr', 'ar-TN'], ask_count: 1 }, message: { text: '2️⃣' } }));
    assert.equal(choice.analysis.language, 'ar-TN');
    assert.equal(choice.analysis.language_source, 'choice');
    assert.deepEqual(choice.actions, [{ type: 'send', step: 'welcome', source: 'welcome', text: 'Marhba !' }]);
  });
  it('a language name: saved and confirmed when already welcomed', () => {
    const r = fixedChecks(event({ message: { text: 'English' } }));
    assert.equal(r.analysis.language, 'en');
    assert.equal(r.analysis.language_source, 'request');
    assert.deepEqual(r.actions, [{ type: 'send', step: 'language', source: 'language', text: 'Got it (en)' }]);
  });
  it('closed and not answering while closed → only the away message, no AI', () => {
    const r = fixedChecks(event({ hours: { away_kind: 'out_of_hours', replies_when_closed: false }, away: { kind: 'out_of_hours', texts: { fr: 'Fermé' } } }));
    assert.equal(r.done, true);
    assert.deepEqual(r.actions, [{ type: 'send', step: 'away', source: 'away', text: 'Fermé' }]);
    const recently = fixedChecks(event({ hours: { away_kind: 'out_of_hours', replies_when_closed: false }, away: { kind: 'out_of_hours', recently_sent: true, texts: { fr: 'Fermé' } } }));
    assert.deepEqual(recently.actions, []);
  });
  it('a picture without text: nothing to understand', () => {
    const r = fixedChecks(event({ message: { type: 'image', text: null } }));
    assert.equal(r.done, true);
    assert.deepEqual(r.actions, []);
  });
  it('anything else goes to Gemini', () => {
    assert.equal(fixedChecks(event()).needsAi, true);
    assert.equal(fixedChecks(event({ hours: { away_kind: 'out_of_hours' } })).needsAi, true, 'closed but still answering');
  });
});

describe('welcomeStep', () => {
  const step = (over, ctx = {}) => welcomeStep(event(over), ctx);
  it('asks for the language, then welcomes; never asks forever', () => {
    assert.equal(step({ welcome: { welcomed: false } }), 'ask_language');
    assert.equal(step({ welcome: { welcomed: false, awaiting_language_choice: true, ask_count: 1 } }), 'ask_language');
    assert.equal(step({ welcome: { welcomed: false, awaiting_language_choice: true, ask_count: 2 } }), 'welcome');
    assert.equal(step({ welcome: { welcomed: false } }, { choice: 'fr' }), 'welcome');
    assert.equal(step({ welcome: { welcomed: false }, customer: { language: 'fr' } }), 'welcome');
    assert.equal(step({ welcome: { welcomed: false, ask_language: false } }), 'welcome');
    assert.equal(step({ welcome: { welcomed: false, menu_options: ['fr'] } }), 'welcome');
  });
  it('none once welcomed or with no welcome text', () => {
    assert.equal(step({}), 'none');
    assert.equal(step({ welcome: { welcomed: false, texts: {} } }), 'none');
  });
});

describe('planActions: what gets sent, in order', () => {
  it('Gemini\'s own reply when it is sure; unsure → nothing', () => {
    const e = event();
    assert.deepEqual(planActions(e, ai({ language: 'en', confidence: 0.9, reply: 'A court is 40 TND per hour.', match: { kind: 'faq', id: FAQ, confidence: 0.9 } })),
      [{ type: 'send', step: 'ai', source: 'ai', text: 'A court is 40 TND per hour.', ref: FAQ }]);
    assert.deepEqual(planActions(e, ai({ confidence: 0.4, reply: 'Peut-être 40 DT ?' })), []);
    assert.deepEqual(planActions(e, ai({ confidence: 0.9, reply: '' })), [], 'no reply written → nothing');
  });
  it('the keyword fallback sends the FAQ\'s own answer in the customer language', () => {
    const e = event();
    const fb = (over) => ({ ...ai(over), source: 'fallback' });
    assert.deepEqual(planActions(e, fb({ language: 'en', match: { kind: 'faq', id: FAQ, confidence: 1 } })), [{ type: 'send', step: 'faq', source: 'faq', text: '40 TND', ref: FAQ }]);
    assert.equal(planActions(e, fb({ language: 'ar-TN', match: { kind: 'faq', id: FAQ, confidence: 1 } }))[0].text, '40 DT', 'no ar-TN text: default language');
  });
  it('rules: their own text, word for word, or hand over; a customer asking for a person is handed over', () => {
    const e = event();
    assert.deepEqual(planActions(e, ai({ confidence: 1, reply: 'something else', match: { kind: 'keyword', id: RULE, confidence: 1 } })), [{ type: 'send', step: 'keyword', source: 'keyword', text: 'Promo -20%', ref: RULE }]);
    assert.deepEqual(planActions(e, ai({ match: { kind: 'keyword', id: HANDOFF_RULE, confidence: 1 } })), [{ type: 'handoff', reason: 'keyword:Talk to someone', rule_id: HANDOFF_RULE, language: 'fr' }]);
    assert.deepEqual(planActions(e, ai({ wants_human: true, reply: 'Bien sûr' })), [{ type: 'handoff', reason: 'ai:customer_asked', rule_id: null, language: 'fr' }]);
  });
  it('the setting "hand over when unsure" only acts on real questions answered by Gemini', () => {
    const e = event({ ai: { handoff_when_unsure: true } });
    assert.equal(planActions(e, ai({ intent: 'booking_request', confidence: 0.2 }))[0].reason, 'ai:unsure');
    assert.deepEqual(planActions(e, ai({ intent: 'thanks_bye' })), []);
    assert.deepEqual(planActions(e, { ...ai({ intent: 'question' }), source: 'fallback' }), [], 'not on the fallback');
  });
  it('while away: the away message says the bot can help, then the answer', () => {
    const awayEvent = (over = {}) => event({
      hours: { away_kind: 'manual_away', ...over.hours },
      away: { kind: 'manual_away', texts: { fr: 'Absents' }, assistant_note: { fr: 'Je suis l’assistant. Que cherchez-vous ?', en: 'I am the assistant. What do you need?' }, assistant_note_answering: { fr: 'Je suis l’assistant.', en: 'I am the assistant.' }, ...over.away },
      ai: over.ai,
      orders: over.orders,
    });
    const answer = ai({ confidence: 0.9, reply: '40 DT de l’heure.' });
    const steps = (e, a, c) => planActions(e, a, c).map((x) => x.step ?? x.type);
    const actions = planActions(awayEvent(), answer, { step: 'welcome' });
    assert.deepEqual(actions.map((a) => a.step), ['welcome', 'away', 'ai']);
    assert.equal(actions[1].text, 'Absents\n\nJe suis l’assistant.');
    // The note is in the language of the away text, not of the customer.
    assert.equal(planActions(awayEvent(), { ...answer, language: 'en' })[0].text, 'Absents\n\nJe suis l’assistant.');

    const hello = ai({ intent: 'greeting', confidence: 1, reply: 'Bonjour ! Comment puis-je vous aider ?' });
    assert.deepEqual(steps(awayEvent(), hello), ['away'], 'one message, not two greetings');
    assert.equal(planActions(awayEvent(), hello)[0].text, 'Absents\n\nJe suis l’assistant. Que cherchez-vous ?', 'asks only when nothing follows');
    const buys = planActions(awayEvent({ orders: takesOrders() }), { ...answer, reply: '', order: { step: 'wants', items: 'AMD Ryzen 5 5600' } });
    assert.deepEqual(buys.map((a) => a.text), ['Absents\n\nJe suis l’assistant.', 'Juste votre adresse ?']);
    assert.deepEqual(steps(awayEvent({ away: { recently_sent: true } }), hello), ['ai'], 'later greetings are answered');
    assert.deepEqual(steps(awayEvent({ away: { texts: {} } }), hello), ['ai'], 'no away text: still answered');
    assert.deepEqual(steps(event(), hello), ['ai']);

    // The bot doesn't help: no promise that it does.
    assert.equal(planActions(awayEvent({ ai: { enabled: false } }), { ...answer, source: 'fallback' })[0].text, 'Absents');
    assert.equal(fixedChecks(awayEvent({ hours: { replies_when_closed: false } })).actions[0].text, 'Absents');
    // A person is asked for: the away message first, without the note.
    const handoff = planActions(awayEvent(), ai({ wants_human: true }));
    assert.deepEqual(handoff.map((a) => a.step ?? a.type), ['away', 'handoff']);
    assert.equal(handoff[0].text, 'Absents');
  });
  it('both copies of the decision code are the same', () => {
    assert.equal(planActions.toString(), planAfterGemini.toString());
  });
});

describe('Gemini node: prompt and checking its answer', () => {
  it('hides the customer name in our own earlier messages', () => {
    const recent = (name, text) => JSON.parse(buildPrompt(event({ customer: { name }, recent_messages: [{ from: 'bot', text }] })).prompt).recent_messages[0].text;
    assert.equal(recent('Sami', 'Merci Sami ! Où habitez-vous ?'), 'Merci (customer) ! Où habitez-vous ?');
    assert.equal(recent('Al (shop)', 'Hi Al (shop), all good? $5'), 'Hi (customer), all good? $5');
    assert.equal(recent('سامي', 'مرحبا سامي!'), 'مرحبا (customer)!');
    assert.equal(recent('Ali', 'Alimentation'), 'Alimentation');
    assert.equal(recent(null, 'Bonjour'), 'Bonjour');
  });

  it('the prompt has the knowledge, the hours and the message, but no customer name or phone number', () => {
    const body = buildPrompt(event({ recent_messages: [{ from: 'customer', text: 'Bonjour', at: 'x' }] }), { now: new Date('2026-12-20T10:00:00Z') });
    const all = JSON.stringify(body);
    assert.match(all, /Padel club/);
    assert.match(all, /40 DT/);
    assert.match(all, /quel est le prix/);
    assert.match(all, /2026-12-20/);
    assert.match(all, /open_now/);
    assert.doesNotMatch(all, /Sami|21655123456/);
    assert.equal(typeof body.system, 'string');
    assert.equal(JSON.parse(body.prompt).newest_message, 'Bonjour, quel est le prix ?');
  });
  it('tells Gemini when nobody is there, and when the team is back', () => {
    const system = (over) => buildPrompt(event(over)).system;
    assert.doesNotMatch(system({}), /Nobody from the team/);
    const hours = { away_kind: 'manual_away', back_at: { fr: 'demain à 12:13', en: 'tomorrow at 12:13' } };
    const due = system({ hours, away: { kind: 'manual_away', texts: { fr: 'Absents' } } });
    assert.match(due, /back tomorrow at 12:13 \(business local time\)/);
    assert.match(due, /do not repeat it, only answer/);
    assert.match(system({ hours, away: { kind: 'manual_away', recently_sent: true, texts: { fr: 'Absents' } } }), /already got the away message/);
    assert.match(system({ hours: { away_kind: 'manual_away', back_at: {} } }), /no return time/);
  });
  it('accepts a good answer (also wrapped in "output"), keeps only known ids and wanted details', () => {
    const a = parseGeminiAnswer(event(), { output: {
      language: 'en', intent: 'booking_request', reply: ' A court is 40 TND. ', match_kind: 'faq', match_id: FAQ, confidence: 1.4, wants_human: false,
      sentiment: 'neutral', urgent: false, summary: ' Wants a court ', entities: { date: '2026-12-24', party_size: '4', customer_name: 'Sami' },
    } });
    assert.equal(a.source, 'ai');
    assert.equal(a.language, 'en');
    assert.equal(a.language_source, 'detected');
    assert.equal(a.reply, 'A court is 40 TND.');
    assert.deepEqual(a.match, { kind: 'faq', id: FAQ, confidence: 1 });
    assert.deepEqual(a.entities, { date: '2026-12-24', party_size: 4 }, 'customer_name is not asked for');
    assert.equal(a.summary, 'Wants a court');
  });
  it('the language of the message wins over the saved one; a request wins over both', () => {
    const e = event({ customer: { language: 'fr' } });
    assert.equal(parseGeminiAnswer(e, { language: 'en', intent: 'question', match_kind: 'none', confidence: 0 }).language, 'en');
    assert.equal(parseGeminiAnswer(e, { language: '', intent: 'question', match_kind: 'none', confidence: 0 }).language, 'fr');
    const req = parseGeminiAnswer(e, { language: 'fr', language_request: 'en', intent: 'other', match_kind: 'none', confidence: 0 });
    assert.deepEqual([req.language, req.language_source, req.intent], ['en', 'request', 'language_change']);
  });
  it('refuses invalid JSON, unknown intents and ids from another number', () => {
    assert.throws(() => parseGeminiAnswer(event(), '{oops'), /INVALID_JSON/);
    assert.throws(() => parseGeminiAnswer(event(), { intent: 'spam' }), /INVALID_INTENT/);
    assert.throws(() => parseGeminiAnswer(event(), { intent: 'question', match_kind: 'faq', match_id: 'someone-else' }), /UNKNOWN_MATCH_ID/);
  });
  it('turns the node\'s errors into short codes and pauses Gemini on a 429', () => {
    const now = Date.UTC(2026, 11, 20, 10, 0, 0);
    assert.deepEqual(geminiError('[GoogleGenerativeAI Error]: [429 Too Many Requests] Resource has been exhausted', now), { error: 'HTTP_429 rate limited', pauseUntil: now + 60_000 });
    const daily = geminiError('429 Quota exceeded: GenerateRequestsPerDayPerProjectPerModel-FreeTier', now);
    assert.equal(daily.pauseUntil, Date.UTC(2026, 11, 20, 8, 0, 0) + 24 * 3600_000);
    assert.equal(nextDailyReset(Date.UTC(2026, 11, 20, 7, 0, 0)), Date.UTC(2026, 11, 20, 8, 0, 0));
    assert.match(geminiError('[500 Internal Server Error] Internal error').error, /^HTTP_500/);
    assert.equal(geminiError('Request timed out').error, 'TIMEOUT');
    assert.match(geminiError("Model output doesn't fit required format").error, /^INVALID_ANSWER/);
    assert.equal(pausedUntil({ gemini_paused_until: now + 5 }, now), now + 5);
    assert.equal(pausedUntil({ gemini_paused_until: now - 5 }, now), null);
  });
});

// The orders block of a number that takes orders. over: awaiting_details, open_order...
const takesOrders = (over = {}) => ({
  enabled: true, keywords: ['veux commander', 'n7eb nechri'], keywords_normalized: ['veux commander', 'n7eb nechri'],
  awaiting_details: false, ask_count: 0, max_asks: 2, request: null, open_order: null,
  texts: { ask: { fr: 'Votre commande et votre adresse ?', en: 'Your order and address?' }, ask_address: { fr: 'Juste votre adresse ?' }, received: { fr: 'Reçue n° {{order_number}}' } }, ...over,
});
const waiting = (over = {}) => takesOrders({ awaiting_details: true, ask_count: 1, request: { items: '2 pizzas', address: null }, ...over });
const gemini = (e, over) => parseGeminiAnswer(e, { language: 'fr', intent: 'order', reply: '', match_kind: 'none', match_id: '', confidence: 0.9, wants_human: false, ...over });

describe('orders', () => {
  const types = (list) => list.map((a) => a.type);
  it('off (the default): never an order; a customer who wants to buy goes to the team', () => {
    const orders = { enabled: false, keywords_normalized: ['veux commander'] };
    const e = event({ orders });
    const buyer = [{ type: 'handoff', reason: 'ai:wants_to_order', rule_id: null, language: 'fr' }];
    // Also when Gemini wrote a reply: it is not sent.
    const wants = { order_step: 'wants', order_items: '2 pizzas', reply: 'Votre adresse ?' };
    assert.deepEqual(planActions(e, gemini(e, wants)), buyer);
    assert.deepEqual(planAfterGemini(e, gemini(e, wants)), buyer);
    assert.deepEqual(planActions(e, gemini(e, { ...wants, match_kind: 'faq', match_id: FAQ })), buyer);
    assert.equal(planActions(e, gemini(e, { ...wants, match_kind: 'keyword', match_id: RULE }))[0].text, 'Promo -20%', 'the business wrote a rule for it');
    assert.equal(planActions(e, gemini(e, { ...wants, wants_human: true }))[0].reason, 'ai:customer_asked');
    for (const order_step of ['details', 'adds', 'cancels', 'none']) assert.deepEqual(planActions(e, gemini(e, { order_step })), [], order_step);
    assert.deepEqual(types(planActions(e, gemini(e, { intent: 'question', order_step: 'none', reply: '40 DT' }))), ['send']);
    // Closed without answers: only the away message.
    assert.deepEqual(planActions(e, gemini(e, wants), { answersAllowed: false }), []);
    // Without Gemini: the order words.
    const plain = (text, over = { orders }) => { const x = event({ ...over, message: { text } }); return planActions(x, fallbackAnalysis(x)); };
    assert.deepEqual(plain('je veux commander'), buyer);
    assert.deepEqual(types(plain('quel est le prix ?')), ['send']);
    assert.deepEqual(plain('je veux commander', {}), [], 'no order words');
    assert.match(buildPrompt(e).system, /does not take orders/);
    assert.doesNotMatch(buildPrompt(e).system, /This business takes orders|order_address:/);
  });
  it('wants to buy → asks for the details; with the address already given → places it', () => {
    const e = event({ orders: takesOrders() });
    const ask = planActions(e, gemini(e, { order_step: 'wants', order_items: ' 2 pizzas ' }));
    assert.deepEqual(ask, [{ type: 'order_ask', language: 'fr', items: '2 pizzas', address: null, customer_name: null, only_address: true, text: 'Juste votre adresse ?' }]);
    const bare = planActions(e, gemini(e, { order_step: 'wants' }))[0];
    assert.deepEqual([bare.only_address, bare.text], [false, 'Votre commande et votre adresse ?'], 'no product yet: the full question');
    const started = event({ orders: waiting() });
    assert.equal(planActions(started, gemini(started, { order_step: 'details', order_name: 'Sami' }))[0].only_address, true, 'the product came with an earlier message');
    const place = planActions(e, gemini(e, { order_step: 'wants', order_items: '2 pizzas', order_address: '12 rue de Marseille' }));
    assert.deepEqual(types(place), ['order_place']);
    assert.equal(place[0].address, '12 rue de Marseille');
    assert.equal(place[0].update, false);
  });
  it('waiting: an address places the order; without one it asks once more, then places it anyway', () => {
    const e = event({ orders: waiting() });
    assert.deepEqual(types(planActions(e, gemini(e, { order_step: 'details', order_address: 'Sousse' }))), ['order_place']);
    assert.deepEqual(types(planActions(e, gemini(e, { order_step: 'details', order_items: '3 pizzas' }))), ['order_ask']);
    const twice = event({ orders: waiting({ ask_count: 2 }) });
    assert.deepEqual(types(planActions(twice, gemini(twice, { order_step: 'details', order_items: '3 pizzas' }))), ['order_place']);
    const known = event({ orders: waiting({ request: { items: null, address: 'Sousse' } }) });
    assert.deepEqual(types(planActions(known, gemini(known, { order_step: 'details', order_items: '3 pizzas' }))), ['order_place']);
  });
  it('waiting: a question is answered, "cancels" cancels, a person is handed over', () => {
    const e = event({ orders: waiting() });
    assert.deepEqual(types(planActions(e, gemini(e, { intent: 'question', order_step: 'none', reply: '40 DT', match_kind: 'faq', match_id: FAQ }))), ['send']);
    assert.deepEqual(planActions(e, gemini(e, { order_step: 'cancels' })), [{ type: 'order_cancel', language: 'fr' }]);
    assert.deepEqual(types(planActions(e, gemini(e, { order_step: 'details', order_address: 'Sousse', wants_human: true }))), ['handoff']);
    assert.deepEqual(types(planActions(e, gemini(e, { order_step: 'details', order_address: 'Sousse', match_kind: 'keyword', match_id: HANDOFF_RULE }))), ['handoff']);
  });
  it('steps that make no sense here do nothing: details or cancel when not waiting, adding to no order', () => {
    const e = event({ orders: takesOrders() });
    for (const order_step of ['details', 'cancels', 'adds']) assert.deepEqual(planActions(e, gemini(e, { order_step, order_address: 'Sousse' })), [], order_step);
  });
  it('adds to the order the team has not confirmed yet', () => {
    const e = event({ orders: takesOrders({ open_order: { number: 7, items: '2 pizzas', address: 'Sousse' } }) });
    const [a] = planActions(e, gemini(e, { order_step: 'adds', order_items: '2 pizzas, 1 coca' }));
    assert.deepEqual([a.type, a.update, a.items], ['order_place', true, '2 pizzas, 1 coca']);
    assert.match(buildPrompt(e).system, /"adds" when/);
    assert.equal(JSON.parse(buildPrompt(e).prompt).open_order.number, 7);
  });
  it('goes before a keyword rule, after welcome and away', () => {
    const e = event({ orders: takesOrders(), hours: { away_kind: 'out_of_hours' }, away: { kind: 'out_of_hours', texts: { fr: 'Fermé' } } });
    const list = planActions(e, gemini(e, { order_step: 'wants', match_kind: 'keyword', match_id: RULE }), { step: 'welcome' });
    assert.deepEqual(list.map((a) => a.step ?? a.type), ['welcome', 'away', 'order_ask']);
  });
  it('a location pin while waiting is the address, without AI', () => {
    const pin = { type: 'location', text: 'Café, Lac 2\n36.8441,10.2725' };
    const r = fixedChecks(event({ orders: waiting(), message: pin }));
    assert.equal(r.done, true);
    assert.equal(r.analysis.intent, 'order');
    assert.deepEqual([r.actions[0].type, r.actions[0].address, r.actions[0].latitude, r.actions[0].longitude], ['order_place', 'Café, Lac 2', 36.8441, 10.2725]);
    const bare = fixedChecks(event({ orders: waiting(), message: { type: 'location', text: '-36.8,10' } }));
    assert.deepEqual([bare.actions[0].address, bare.actions[0].latitude], [null, -36.8]);
    assert.equal(fixedChecks(event({ orders: takesOrders(), message: pin })).needsAi, true, 'not waiting: an ordinary message');
  });
  it('closed without answers: an order already started is finished, nothing else is answered', () => {
    const closed = { hours: { away_kind: 'out_of_hours', replies_when_closed: false } };
    const e = event({ ...closed, orders: waiting() });
    const r = fixedChecks(e);
    assert.equal(r.needsAi, true);
    assert.deepEqual(types(planActions(e, gemini(e, { order_step: 'details', order_address: 'Sousse' }), r.context)), ['order_place']);
    assert.deepEqual(planActions(e, gemini(e, { intent: 'question', order_step: 'none', reply: '40 DT' }), r.context), []);
    assert.equal(fixedChecks(event({ ...closed, orders: takesOrders() })).done, true);
  });
  it('without Gemini: order words, then the next message is the details', () => {
    const plan = (over, text) => { const e = event({ ...over, message: { text } }); return planActions(e, fallbackAnalysis(e)); };
    const on = { orders: takesOrders() };
    const wait = { orders: waiting() };
    assert.deepEqual([plan(on, 'Je veux commander 2 pizzas')[0].type, plan(on, 'Je veux commander 2 pizzas')[0].items], ['order_ask', 'Je veux commander 2 pizzas']);
    assert.deepEqual(types(plan(on, 'Aslema, n7eb nechri')), ['order_ask']);
    assert.equal(plan(on, 'Aslema, n7eb nechri')[0].only_address, false, 'the words can’t tell if there is a product');
    assert.deepEqual(types(plan(on, 'quel est le prix ?')), ['send'], 'an ordinary FAQ');
    assert.deepEqual([plan(wait, '12 rue de Marseille, Tunis')[0].type, plan(wait, '12 rue de Marseille, Tunis')[0].address], ['order_place', '12 rue de Marseille, Tunis']);
    assert.deepEqual(plan(wait, 'Merci !'), []);
    assert.deepEqual(types(plan(wait, 'Annuler')), ['order_cancel']);
    assert.deepEqual(types(plan(wait, 'quel est le prix ?')), ['send'], 'answered, still waiting');
    assert.deepEqual(types(plan(wait, 'employee please')), ['handoff']);
  });
  it('both copies of the order code are the same', () => {
    assert.equal(load('15-decide.json', 'Prepare').orderActions.toString(), load('15-decide.json', 'Decide').orderActions.toString());
  });
});

describe('fallbackAnalysis (no AI)', () => {
  it('matches keywords and guesses the language', () => {
    const a = fallbackAnalysis(event({ message: { text: 'Aslema, 9adeh soum terrain?' } }), { error: 'HTTP_429 rate limited' });
    assert.equal(a.source, 'fallback');
    assert.equal(a.language, 'ar-TN');
    assert.deepEqual(a.match, { kind: 'faq', id: FAQ, confidence: 1 });
    assert.equal(a.error, 'HTTP_429 rate limited');
    const handoff = fallbackAnalysis(event({ message: { text: 'employee please' } }));
    assert.equal(handoff.intent, 'handoff_request');
    assert.deepEqual(planActions(event(), handoff)[0].rule_id, HANDOFF_RULE);
    assert.equal(fallbackAnalysis(event({ message: { text: 'merci' }, customer: { language: 'en' } })).language, 'en');
  });
});

describe('chat menu', () => {
  const HOURS = 'opt-hours', PRICE = 'opt-price', BOOK = 'opt-book', TEAM = 'opt-team', MORE = 'opt-more', CLUB = 'opt-club';
  const option = (id, action, label, over = {}) => ({ id, action, labels: { fr: label, en: `${label} (en)` }, texts: {}, faq_id: null, ...over });
  const menu = (over = {}) => ({
    enabled: true, keywords: ['menu', 'القائمة'], keywords_normalized: ['menu', 'القايمه'],
    show_on_greeting: true, show_when_lost: true, handoff_when_lost: true, max_lost: 3, shown: null,
    back_hint: { fr: '0 = menu', en: '0 = menu (en)' },
    menus: [
      { id: 'main', texts: { fr: 'MENU fr', en: 'MENU en' }, options: [
        option(HOURS, 'reply', 'Horaires', { texts: { fr: 'De 8h à 23h, Sami' } }),
        option(PRICE, 'faq', 'Tarifs', { faq_id: FAQ }),
        option(BOOK, 'order', 'Réserver'),
        option(MORE, 'submenu', 'Le club'),
        option(TEAM, 'handoff', 'Équipe'),
      ] },
      { id: MORE, texts: { fr: 'CLUB fr' }, options: [option(CLUB, 'reply', 'Parking', { texts: { fr: 'Parking gratuit' } })] },
    ],
    ...over,
  });
  const shown = (over = {}) => ({ menu_id: 'main', options: [HOURS, PRICE, BOOK, MORE, TEAM], language: 'fr', is_last: true, lost_count: 0, ...over });
  const ev = (text, over = {}) => event({ ...over, message: { text }, settings: { menu: menu(over.menu), ...over.settings } });
  const act = (text, over) => fixedChecks(ev(text, over));

  it('its word opens it, in the language it was written in', () => {
    assert.deepEqual(act('Menu').actions, [{ type: 'menu_show', menu_id: 'main', language: 'fr', lost: false, text: 'MENU fr' }]);
    assert.equal(act('القائمة').analysis.source, 'rules');
    assert.equal(act('menu', { menu: { enabled: false } }).needsAi, true);
    assert.equal(fixedChecks(event({ message: { text: 'menu' } })).needsAi, true); // a number without menu settings
  });
  it('a number right after the list picks the option, without Gemini', () => {
    const at = (t, over) => act(t, { menu: { shown: shown() }, ...over }).actions;
    assert.deepEqual(at('1'), [{ type: 'send', step: 'menu_reply', source: 'menu', text: 'De 8h à 23h, Sami\n\n0 = menu', ref: null }]);
    assert.deepEqual(at('٢'), [{ type: 'send', step: 'menu_reply', source: 'menu', text: '40 DT\n\n0 = menu', ref: FAQ }]);
    assert.deepEqual(at('4'), [{ type: 'menu_show', menu_id: MORE, language: 'fr', lost: false, text: 'CLUB fr' }]);
    assert.deepEqual(at('5'), [{ type: 'handoff', reason: 'menu:Équipe', rule_id: null, language: 'fr' }]);
    assert.deepEqual(at('tarifs (EN)')[0].ref, FAQ);
    assert.equal(at('0')[0].menu_id, 'main');
  });
  it('the order option asks for the details, or hands over while orders are off', () => {
    const over = { menu: { shown: shown() } };
    assert.equal(act('3', over).actions[0].reason, 'ai:wants_to_order');
    const on = act('3', { ...over, orders: { enabled: true, pending: null, shared_location: null, texts: { ask: { fr: 'Nom, adresse ?' } } } });
    assert.equal(on.actions[0].type, 'order_ask');
    assert.equal(on.actions[0].text, 'Nom, adresse ?');
  });
  it('a number that answers something else goes to Gemini; 0 still opens the menu', () => {
    const over = { menu: { shown: shown({ is_last: false }) } };
    assert.equal(act('4', over).needsAi, true);
    assert.equal(act('0', over).actions[0].menu_id, 'main');
  });
  it('a wrong number shows the list again, then a person takes over', () => {
    const at = (n, over) => act('9', { menu: { shown: shown({ lost_count: n }), ...over } }).actions;
    assert.equal(at(0)[0].lost, true);
    assert.equal(at(1)[0].type, 'menu_show');
    assert.deepEqual(at(2), [{ type: 'handoff', reason: 'menu_lost', rule_id: null, language: 'fr' }]);
    assert.deepEqual(at(2, { handoff_when_lost: false }), []);
  });
  it('comes after the welcome once the language is picked', () => {
    const r = act('2', { welcome: { welcomed: false, awaiting_language_choice: true, asked_options: ['fr', 'ar-TN'], ask_count: 1 } });
    assert.deepEqual(r.actions.map((a) => a.type), ['send', 'menu_show']);
    assert.equal(r.actions[1].language, 'ar-TN');
  });
  it('answers a greeting instead of Gemini, and shows after an unanswered question', () => {
    const plan = (over, menuOver) => planAfterGemini(ev('x', { menu: menuOver }), ai({ confidence: 0.9, ...over }), {});
    assert.equal(plan({ intent: 'greeting', reply: 'Bonjour !' })[0].type, 'menu_show');
    assert.equal(plan({ intent: 'greeting', reply: 'Bonjour !' }, { show_on_greeting: false })[0].source, 'ai');
    assert.equal(plan({ intent: 'question', reply: 'Oui' })[0].source, 'ai');
    assert.equal(plan({ intent: 'question', reply: '' })[0].lost, true);
    assert.deepEqual(plan({ intent: 'question', reply: '' }, { show_when_lost: false }), []);
    assert.deepEqual(plan({ intent: 'thanks', reply: '' }), []);
    assert.deepEqual(plan({ intent: 'other', reply: '' }), []);
    assert.equal(plan({ intent: 'other', reply: '' }, { shown: shown() })[0].lost, true);
    assert.equal(planAfterGemini(ev('x'), ai({ reply: '' }), { step: 'welcome' }).at(-1).lost, false);
    assert.equal(planAfterGemini(ev('x', { ai: { handoff_when_unsure: true } }), ai({ reply: '' }), {})[0].reason, 'ai:unsure');
  });
  it('Gemini can pick an option or open the menu; an unknown id is an error', () => {
    const e = ev('je veux les horaires');
    const out = (over) => ({ language: 'fr', intent: 'question', match_kind: 'menu', match_id: HOURS, reply: '', wants_human: false, confidence: 0.9, ...over });
    const a = parseGeminiAnswer(e, out());
    assert.equal(a.match, null);
    assert.deepEqual(a.menu, { option: HOURS });
    assert.equal(planAfterGemini(e, a, {})[0].step, 'menu_reply');
    assert.equal(planAfterGemini(e, parseGeminiAnswer(e, out({ match_id: 'main' })), {})[0].menu_id, 'main');
    assert.equal(parseGeminiAnswer(e, out({ confidence: 0.3 })).menu, null);
    assert.throws(() => parseGeminiAnswer(e, out({ match_id: 'nope' })), /UNKNOWN_MATCH_ID/);
  });
  it('without Gemini: words in a sentence, an option\'s name, else the list again', () => {
    const plan = (text, over) => { const e = ev(text, over); return planActions(e, fallbackAnalysis(e, 'GEMINI_ERROR'), {}); };
    assert.equal(plan('je veux voir le menu svp')[0].menu_id, 'main');
    assert.equal(plan('horaires')[0].step, 'menu_reply');
    assert.equal(plan('2', { menu: { shown: shown({ is_last: false }) } })[0].ref, FAQ);
    assert.equal(plan('Bonjour')[0].lost, false);
    assert.equal(plan('avez-vous des vestiaires')[0].lost, true);
    assert.deepEqual(plan('merci'), []);
    assert.equal(plan('c’est quoi le prix')[0].source, 'faq');
    // Our order question, then the menu: the next words are not an address.
    const orders = { enabled: true, awaiting_details: true, keywords: ['commander'], keywords_normalized: ['commander'], pending: null, texts: {} };
    assert.equal(plan('des vestiaires ?', { orders, menu: { shown: shown() } })[0].type, 'menu_show');
    assert.equal(plan('12 rue du Lac', { orders })[0].type, 'order_place');
  });
  it('tells Gemini about the menu, never the customer\'s names', () => {
    const e = ev('4', { menu: { shown: shown({ is_last: false }) }, customer: { name: 'Sami', names: ['Sami', 'Sami B', 'Mr Ali'] }, recent_messages: [{ role: 'customer', text: 'ici Sami B, avant Mr Ali' }] });
    const { system, prompt } = buildPrompt(e, {});
    assert.match(system, /chat_menu/);
    assert.match(prompt, /on_screen/);
    assert.doesNotMatch(prompt + system, /Sami|Ali/);
    assert.doesNotMatch(buildPrompt(event(), {}).prompt, /chat_menu/);
  });
});

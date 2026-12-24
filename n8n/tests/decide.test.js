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
    ...over.settings,
  };
  for (const k of ['hours', 'away', 'welcome', 'ai']) if (over[k]) settings[k] = { ...settings[k], ...over[k] };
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
      away: { kind: 'manual_away', texts: { fr: 'Absents' }, assistant_note: { fr: 'Je suis l’assistant.', en: 'I am the assistant.' }, ...over.away },
      ai: over.ai,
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

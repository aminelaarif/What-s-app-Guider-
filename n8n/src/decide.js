// Workflow 15 "Decide": what to do with one customer message.
//
// Everything comes from the webhook (schema 2.0): the message, the customer,
// the conversation and the `settings` of the WhatsApp number the customer
// wrote to (FAQs, keyword rules, hours, away, welcome, handoff, AI settings).
// n8n asks the backend for nothing here.
//
//   1. fixedChecks()   rules that need no AI: automation off, blocked, human
//                      mode, #ping, the language list, a language name, closed
//                      without answers, no text. Cheap and predictable.
//   2. Gemini          one call (gemini.js) when the fixed checks leave it open;
//      or fallback     fallbackAnalysis(): the keyword rules and the language
//                      guess, when Gemini is off, failing or rate-limited.
//   3. planActions()   welcome → answer or handoff → away, or a language
//                      confirmation. Workflow 80 runs them in that order.
//
// Each action: { type: 'send', step, source, text, ref? } | { type: 'language_menu' }
//            | { type: 'handoff', reason, rule_id, language }
import { normalize } from './normalize.js';
import { detectLanguage, languageRequest, parseLanguageChoice } from './language.js';
import { findKeywordMatch } from './keywords.js';

export const INTENTS = ['greeting', 'question', 'handoff_request', 'language_change', 'booking_request', 'complaint', 'thanks_bye', 'other'];
export const SENTIMENTS = ['positive', 'neutral', 'negative'];
export const PING = '#ping';
// Intents where "the bot doesn't know" means a person should answer (setting handoff_when_unsure).
const NEEDS_AN_ANSWER = ['question', 'booking_request', 'complaint'];

const enabledLanguages = (e) => (e.settings && e.settings.languages && e.settings.languages.enabled) || e.business.enabled_languages || [];
const defaultLanguage = (e) => (e.settings && e.settings.languages && e.settings.languages.default) || e.business.default_language;

// The text in `language`, else the default language, else any. texts: { fr: '...', en: '...' }.
export function pickText(texts, language, fallbackLanguage) {
  const entries = Object.entries(texts || {}).filter(([, t]) => typeof t === 'string' && t.trim());
  const found = entries.find(([l]) => l === language) || entries.find(([l]) => l === fallbackLanguage) || entries[0];
  return found ? { language: found[0], text: found[1] } : null;
}

// What the first-contact flow should do with this message:
//   'none' (already welcomed, or no welcome text), 'ask_language' (send the numbered list), 'welcome'.
export function welcomeStep(e, { choice, request }) {
  const w = e.settings.welcome;
  const anyText = Object.keys(w.texts || {}).length > 0;
  if (w.welcomed || !anyText) return 'none';
  if (choice || request) return 'welcome';
  if (w.awaiting_language_choice) return (w.ask_count || 1) < (w.max_asks || 2) ? 'ask_language' : 'welcome';
  if (e.customer.language) return 'welcome';
  if (w.ask_language && (w.menu_options || []).length >= 2) return 'ask_language';
  return 'welcome';
}

// The analysis object reported to the backend (POST /internal/v1/ai/analysis).
function baseAnalysis(source, over = {}) {
  return {
    source, language: null, language_source: null, intent: 'other', match: null, confidence: null,
    wants_human: false, entities: {}, sentiment: null, urgent: false, summary: null, model: null, latency_ms: null, error: null,
    ...over,
  };
}

// Step 1. Returns { stop, reason } | { done: true, analysis, actions } | { needsAi, context }.
// context carries what the later steps need (choice, request, welcome step).
export function fixedChecks(e) {
  if (!e.business.automation_enabled) return { stop: true, reason: 'automation_off' };
  if (e.customer.is_blocked) return { stop: true, reason: 'blocked' };
  if (e.conversation.handling_mode !== 'bot') return { stop: true, reason: 'human_mode' };

  const s = e.settings;
  const enabled = enabledLanguages(e);
  const text = typeof e.message.text === 'string' ? e.message.text.trim() : '';
  const saved = enabled.includes(e.customer.language) ? e.customer.language : null;

  if (text.toLowerCase() === PING) {
    return { done: true, analysis: baseAnalysis('rules', { language: saved, language_source: saved ? 'saved' : null }), actions: [{ type: 'send', step: 'test', source: 'test', text: 'pong ✅' }] };
  }

  const choice = s.welcome.awaiting_language_choice && text ? parseLanguageChoice(text, s.welcome.asked_options || []) : null;
  const request = !choice && text ? languageRequest(text, enabled) : null;
  const step = welcomeStep(e, { choice, request });
  const context = { text, choice, request, step };

  // The numbered language list: the message is not analysed (the customer hasn't picked a language yet).
  if (step === 'ask_language') {
    return { done: true, analysis: baseAnalysis('rules', { intent: 'greeting' }), actions: [{ type: 'language_menu' }], context };
  }

  // The message IS a language: "2" after the list, or "français". Save it; welcome or confirm.
  if (choice || request) {
    const language = choice || request;
    return {
      done: true,
      analysis: baseAnalysis('rules', { language, language_source: choice ? 'choice' : 'request', intent: 'language_change' }),
      actions: planActions(e, baseAnalysis('rules', { language, intent: 'language_change' }), context),
      context,
    };
  }

  const closed = Boolean(s.hours.away_kind);
  // Closed (or manual away) and the number doesn't answer while closed: only the away message.
  // Media without text: nothing to understand, only the away message when closed.
  if ((closed && !s.hours.replies_when_closed) || !text) {
    const language = saved || defaultLanguage(e);
    const analysis = baseAnalysis('rules', { language, language_source: saved ? 'saved' : 'default' });
    return { done: true, analysis, actions: planActions(e, analysis, { ...context, answersAllowed: false }), context };
  }

  return { needsAi: true, context };
}

// Fallback for step 2: the keyword rules and the language guess (no AI).
export function fallbackAnalysis(e, { error = null } = {}) {
  const enabled = enabledLanguages(e);
  const text = e.message.text || '';
  const saved = enabled.includes(e.customer.language) ? e.customer.language : null;
  const detected = detectLanguage(text, enabled);
  const { winner } = findKeywordMatch(text, e.settings);
  return baseAnalysis('fallback', {
    language: saved || detected || defaultLanguage(e),
    language_source: saved ? 'saved' : detected ? 'detected' : 'default',
    intent: winner ? (winner.kind === 'keyword' && winner.action === 'handoff' ? 'handoff_request' : 'question') : 'other',
    match: winner ? { kind: winner.kind, id: winner.id, confidence: 1 } : null,
    confidence: winner ? 1 : null,
    error,
  });
}

// Step 3: the actions, in order. analysis.language is the reply language.
// context.answersAllowed false = only the away message (closed without answers).
export function planActions(e, analysis, context = {}) {
  const s = e.settings;
  const dflt = defaultLanguage(e);
  const language = analysis.language || dflt;
  const actions = [];
  const step = context.step || 'none';

  if (step === 'welcome') {
    const w = pickText(s.welcome.texts, language, dflt);
    if (w) actions.push({ type: 'send', step: 'welcome', source: 'welcome', text: w.text });
  }

  let answered = false;
  let handedOff = false;
  if (context.answersAllowed !== false && analysis.source !== 'rules') {
    const min = typeof s.ai.min_confidence === 'number' ? s.ai.min_confidence : 0.6;
    const sure = analysis.match && (analysis.match.confidence == null || analysis.match.confidence >= min);
    const rule = sure && analysis.match.kind === 'keyword' ? (s.keyword_rules || []).find((r) => r.id === analysis.match.id) : null;
    const faq = sure && analysis.match.kind === 'faq' ? (s.faqs || []).find((f) => f.id === analysis.match.id) : null;

    if (rule && rule.action === 'handoff') {
      actions.push({ type: 'handoff', reason: `keyword:${rule.name}`.slice(0, 200), rule_id: rule.id, language });
      handedOff = true;
    } else if (analysis.wants_human || analysis.intent === 'handoff_request') {
      actions.push({ type: 'handoff', reason: 'ai:customer_asked', rule_id: null, language });
      handedOff = true;
    } else if (rule) {
      const t = pickText(rule.replies, language, dflt);
      if (t) { actions.push({ type: 'send', step: 'keyword', source: 'keyword', text: t.text, ref: rule.id }); answered = true; }
    } else if (faq) {
      const answers = Object.fromEntries(Object.entries(faq.texts || {}).map(([l, x]) => [l, x.answer]));
      const t = pickText(answers, language, dflt);
      if (t) { actions.push({ type: 'send', step: 'faq', source: 'faq', text: t.text, ref: faq.id }); answered = true; }
    }

    if (!answered && !handedOff && analysis.source === 'ai' && s.ai.handoff_when_unsure && NEEDS_AN_ANSWER.includes(analysis.intent)) {
      actions.push({ type: 'handoff', reason: 'ai:unsure', rule_id: null, language });
      handedOff = true;
    }
  }

  // A language choice with nothing else to send: confirm it.
  if (analysis.intent === 'language_change' && !actions.length && (context.choice || context.request || analysis.language_source === 'request')) {
    const c = pickText(s.languages.confirmations, language, dflt);
    if (c) actions.push({ type: 'send', step: 'language', source: 'language', text: c.text });
  }

  // Away message after the answer, unless a person takes over.
  if (!handedOff && s.away.kind && !s.away.recently_sent) {
    const a = pickText(s.away.texts, language, dflt);
    if (a) actions.push({ type: 'send', step: 'away', source: 'away', text: a.text });
  }
  return actions;
}

// ------------------------------------------------------------------ Gemini

// The JSON schema Gemini must answer with. The languages and the ids are the
// number's own (enums built per request), so Gemini can't invent a language the
// number doesn't use or an id from another number.
export function responseSchema(e) {
  const s = e.settings;
  const ids = [...(s.keyword_rules || []).map((r) => r.id), ...(s.faqs || []).map((f) => f.id)];
  const fields = (s.ai.extract_fields || []);
  const entityProps = {};
  if (fields.includes('date')) entityProps.date = { type: 'STRING', nullable: true, description: 'YYYY-MM-DD, in the business timezone' };
  if (fields.includes('time')) entityProps.time = { type: 'STRING', nullable: true, description: 'HH:MM, 24 hours' };
  if (fields.includes('party_size')) entityProps.party_size = { type: 'INTEGER', nullable: true };
  if (fields.includes('customer_name')) entityProps.customer_name = { type: 'STRING', nullable: true };
  if (fields.includes('product_or_service')) entityProps.product_or_service = { type: 'STRING', nullable: true };
  const schema = {
    type: 'OBJECT',
    properties: {
      language: { type: 'STRING', enum: enabledLanguages(e), nullable: true },
      language_request: { type: 'STRING', enum: enabledLanguages(e), nullable: true },
      intent: { type: 'STRING', enum: INTENTS },
      match_kind: { type: 'STRING', enum: ['keyword', 'faq', 'none'] },
      match_id: ids.length ? { type: 'STRING', enum: ids, nullable: true } : { type: 'STRING', nullable: true },
      confidence: { type: 'NUMBER' },
      wants_human: { type: 'BOOLEAN' },
      sentiment: { type: 'STRING', enum: SENTIMENTS },
      urgent: { type: 'BOOLEAN' },
      summary: { type: 'STRING' },
    },
    required: ['language', 'intent', 'match_kind', 'confidence', 'wants_human', 'sentiment', 'urgent', 'summary'],
  };
  if (Object.keys(entityProps).length) schema.properties.entities = { type: 'OBJECT', properties: entityProps };
  return schema;
}

const LANGUAGE_NAMES = { ar: 'Modern Standard Arabic', 'ar-TN': 'Tunisian Arabic (Derja, also written in Latin letters with digits: "3aslema", "9adeh")', fr: 'French', en: 'English' };

// The request body for Gemini's generateContent. Only message texts, no names
// or phone numbers (Google may read free-tier prompts).
export function buildPrompt(e, { now = new Date() } = {}) {
  const s = e.settings;
  const dflt = defaultLanguage(e);
  const languages = enabledLanguages(e);
  const pick = (texts) => pickText(texts, e.customer.language || dflt, dflt);
  const knowledge = {
    keyword_rules: (s.keyword_rules || []).map((r) => ({
      id: r.id, name: r.name, keywords: r.keywords, action: r.action === 'handoff' ? 'hand over to a person' : 'reply',
      reply: (pick(r.replies) || {}).text || null,
    })),
    faqs: (s.faqs || []).map((f) => {
      const t = pick(Object.fromEntries(Object.entries(f.texts || {}).map(([l, x]) => [l, `${x.question}\n${x.answer}`])));
      const [question, ...answer] = ((t && t.text) || '').split('\n');
      return { id: f.id, question, answer: answer.join('\n'), keywords: f.keywords };
    }),
  };
  const system = [
    `You read WhatsApp messages sent to "${e.business.name}"${e.whatsapp_account && e.whatsapp_account.label ? ` (number: ${e.whatsapp_account.label})` : ''}.`,
    'You do not write replies. You classify the newest customer message and pick which of the business\'s own answers fits, so the bot can send it.',
    s.ai.business_description ? `About the business: ${s.ai.business_description}` : '',
    s.ai.instructions ? `Business rules: ${s.ai.instructions}` : '',
    `Languages this number answers in: ${languages.map((l) => `${l} = ${LANGUAGE_NAMES[l] || l}`).join('; ')}. Default: ${dflt}.`,
    'language: the language of the newest message, one of those codes, or null if you cannot tell (very short or mixed messages).',
    'language_request: set only when the customer asks to be answered in another language ("english please", "بالتونسي").',
    'match_kind/match_id: the keyword rule or FAQ whose meaning answers the message, whatever words or language the customer used. Keyword rules are the business\'s explicit orders: prefer a rule over an FAQ when both fit. Use match_kind "none" and match_id null when nothing fits; never guess.',
    'confidence: 0 to 1, how sure you are of match_kind/match_id.',
    'wants_human: true when the customer asks for a person, an employee, a manager or a call.',
    'urgent: true for complaints that need attention now, emergencies, or angry customers.',
    'summary: one short line in the business default language, without names or phone numbers.',
    `entities: details from the message only (never invented). Today is ${now.toISOString().slice(0, 10)}; timezone ${s.hours.timezone || e.business.timezone}.`,
  ].filter(Boolean).join('\n');
  const user = JSON.stringify({
    business_open_now: s.hours.is_open,
    knowledge,
    recent_messages: (e.recent_messages || []).map((m) => ({ from: m.from, text: m.text })),
    newest_message: e.message.text,
  });
  return {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [{ text: user }] }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: responseSchema(e), maxOutputTokens: 1024 },
  };
}

// Gemini's answer → the analysis, checked field by field. Throws when the answer
// can't be used (the caller then uses the fallback).
export function parseGeminiAnswer(e, raw) {
  let data;
  try { data = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (error) { throw new Error('INVALID_JSON'); }
  if (!data || typeof data !== 'object') throw new Error('INVALID_JSON');
  const s = e.settings;
  const enabled = enabledLanguages(e);
  if (!INTENTS.includes(data.intent)) throw new Error('INVALID_INTENT');
  const saved = enabled.includes(e.customer.language) ? e.customer.language : null;
  const detected = enabled.includes(data.language) ? data.language : null;
  const requested = enabled.includes(data.language_request) ? data.language_request : null;

  let match = null;
  if (data.match_kind === 'keyword' || data.match_kind === 'faq') {
    const list = data.match_kind === 'keyword' ? s.keyword_rules || [] : s.faqs || [];
    if (!list.some((x) => x.id === data.match_id)) throw new Error('UNKNOWN_MATCH_ID');
    const confidence = Number(data.confidence);
    match = { kind: data.match_kind, id: data.match_id, confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0 };
  }
  const fields = s.ai.extract_fields || [];
  const entities = {};
  for (const [k, v] of Object.entries(data.entities || {})) {
    if (!fields.includes(k) || v === null || v === undefined || v === '') continue;
    if (k === 'party_size') { const n = Number(v); if (Number.isInteger(n) && n > 0 && n < 1000) entities[k] = n; continue; }
    entities[k] = String(v).trim().slice(0, 200);
  }
  return baseAnalysis('ai', {
    language: requested || saved || detected || defaultLanguage(e),
    language_source: requested ? 'request' : saved ? 'saved' : detected ? 'detected' : 'default',
    intent: requested && data.intent === 'other' ? 'language_change' : data.intent,
    match,
    confidence: match ? match.confidence : null,
    wants_human: data.wants_human === true,
    entities,
    sentiment: SENTIMENTS.includes(data.sentiment) ? data.sentiment : null,
    urgent: data.urgent === true,
    summary: typeof data.summary === 'string' && data.summary.trim() ? data.summary.trim().slice(0, 300) : null,
  });
}

// Same text, normalized: used by tests and the dry run to show what matched.
export { normalize };

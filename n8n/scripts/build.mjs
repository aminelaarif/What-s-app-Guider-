#!/usr/bin/env node
// Builds n8n/workflows/*.json from the code in n8n/src/.
//
// The decision logic (fixed checks, the Gemini prompt and its checks, the
// keyword fallback, the actions) lives in plain JavaScript files in n8n/src/,
// so it can be read, reviewed and unit-tested (n8n/tests/, `npm test`). n8n
// Code nodes can't import files, so this script pastes the code each node
// needs into the workflow JSON. Run it after changing n8n/src/, then import:
//
//   node n8n/scripts/build.mjs && ./n8n/scripts/import.sh
//
// Don't edit the Code nodes of 00, 15, 16 or 80 in the n8n editor: the next
// build overwrites them. 90 (error handler) is not built: edit its JSON.
import { readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (name) => readFileSync(join(ROOT, 'src', name), 'utf8');

// A module's code without its import/export keywords, so several can be pasted into one Code node.
function inline(name) {
  return src(name)
    .split('\n')
    .filter((line) => !/^import .* from '.*';$/.test(line) && !/^export \{.*\};$/.test(line))
    .map((line) => line.replace(/^export (async function|function|const|let|class) /, '$1 '))
    .join('\n');
}
const bundle = (...names) => names.map((n) => `// ---- n8n/src/${n} ----\n${inline(n)}`).join('\n');
const BANNER = '// Built from n8n/src/ by n8n/scripts/build.mjs. Do not edit here: edit n8n/src/ and rebuild.\n';

const SETTINGS = { executionOrder: 'v1', saveManualExecutions: true, callerPolicy: 'workflowsFromSameOwner', errorWorkflow: 'waAutoErrors0090' };
const base = (id, name, nodes, connections, settings = SETTINGS) => ({
  id, name, active: false, nodes, connections, settings, pinData: {}, tags: [], meta: { templateCredsSetupCompleted: true },
});
let uid = 0;
const nodeId = (prefix) => `${prefix}-0000-4000-8000-${String(++uid).padStart(12, '0')}`;
const code = (prefix, name, position, jsCode) => ({
  id: nodeId(prefix), name, type: 'n8n-nodes-base.code', typeVersion: 2, position, parameters: { jsCode: BANNER + jsCode },
});
const trigger = (prefix) => ({
  id: nodeId(prefix), name: 'When called by another workflow', type: 'n8n-nodes-base.executeWorkflowTrigger', typeVersion: 1.1,
  position: [0, 300], parameters: { inputSource: 'passthrough' },
});
const execute = (prefix, name, position, workflowId) => ({
  id: nodeId(prefix), name, type: 'n8n-nodes-base.executeWorkflow', typeVersion: 1.2, position,
  parameters: {
    source: 'database',
    workflowId: { __rl: true, value: workflowId, mode: 'id' },
    workflowInputs: { mappingMode: 'defineBelow', value: {}, matchingColumns: [], schema: [], attemptToConvertTypes: false, convertFieldsToString: true },
    options: { waitForSubWorkflow: true },
  },
});
const ifTrue = (prefix, name, position, expression) => ({
  id: nodeId(prefix), name, type: 'n8n-nodes-base.if', typeVersion: 2.2, position,
  parameters: {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
      conditions: [{ id: nodeId(prefix), leftValue: `={{ ${expression} }}`, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }],
      combinator: 'and',
    },
    options: {},
  },
});
const webhook = (prefix, name, path, webhookId) => ({
  id: nodeId(prefix), name, type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [0, 300],
  parameters: { httpMethod: 'POST', path, responseMode: 'responseNode', options: { rawBody: true } }, webhookId,
});
const respond = (prefix, name, position, status, body) => ({
  id: nodeId(prefix), name, type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1, position,
  parameters: { respondWith: 'json', responseBody: body, options: { responseCode: status } },
});
// connections: [[from, to, outputIndex = 0], ...]
function connect(pairs) {
  const out = {};
  for (const [from, to, index = 0] of pairs) {
    out[from] ??= { main: [] };
    while (out[from].main.length <= index) out[from].main.push([]);
    out[from].main[index].push({ node: to, type: 'main', index: 0 });
  }
  return out;
}

// A call to the backend's internal API with the event's context token. Never throws.
const BACKEND_CALL = `
async function backend(method, path, body, headers = {}) {
  try {
    const res = await this.helpers.httpRequest({
      method,
      url: $env.BACKEND_INTERNAL_URL + '/internal/v1' + path,
      headers: { Authorization: 'Bearer ' + $env.N8N_INTERNAL_API_KEY, 'X-Context-Token': event.context_token, ...headers },
      body,
      json: true,
      timeout: 15000,
      returnFullResponse: true,
      ignoreHttpStatusErrors: true,
    });
    return { status: res.statusCode, body: res.body };
  } catch (error) {
    return { status: null, body: null, error: error.message };
  }
}
`;

const VERIFY_SIGNATURE = `// Is this request really from our backend? (docs/03 section 10)
// X-Signature = "sha256=" + HMAC-SHA256(N8N_WEBHOOK_SECRET, X-Timestamp + "." + raw body)
// The timestamp must be less than 5 minutes old, so a recorded request can't be replayed.
const crypto = require('crypto');
const MAX_SKEW_SECONDS = 300;

const item = $input.first();
const headers = item.json.headers || {};
let raw = '';
try {
  raw = (await this.helpers.getBinaryDataBuffer(0, 'data')).toString('utf8');
} catch (error) {
  raw = item.binary && item.binary.data && item.binary.data.data
    ? Buffer.from(item.binary.data.data, 'base64').toString('utf8')
    : '';
}

function check() {
  const secret = $env.N8N_WEBHOOK_SECRET;
  if (!secret) return 'n8n has no N8N_WEBHOOK_SECRET';
  const timestamp = Number(headers['x-timestamp']);
  if (!Number.isInteger(timestamp)) return 'missing timestamp';
  if (Math.abs(Date.now() / 1000 - timestamp) > MAX_SKEW_SECONDS) return 'timestamp too old';
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(timestamp + '.' + raw).digest('hex');
  const given = String(headers['x-signature'] || '');
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return 'bad signature';
  return null;
}

const reason = check();
let event = null;
if (!reason) {
  try { event = JSON.parse(raw); } catch (error) { return [{ json: { valid: false, reason: 'invalid JSON' } }]; }
}
return [{ json: { valid: !reason, reason, event_id: headers['x-event-id'] || null, event } }];
`;

// ---------------------------------------------------------------- 15 Decide
function decideWorkflow() {
  const p = 'f0000000';
  const fixed = code(p, 'Fixed checks', [240, 300], `${bundle('normalize.js', 'language.js', 'keywords.js', 'decide.js')}

// ---- node ----
// Rules that need no AI: automation off, blocked, human mode, #ping, the
// language list, a language name, closed without answers, no text.
const input = $input.first().json;
const event = input.event || input;
if (!event || !event.settings) throw new Error('No settings in the webhook: is the backend on schema 2.0?');
const result = fixedChecks(event);
return [{ json: { event, ...result } }];
`);
  const askAi = ifTrue(p, 'Ask Gemini?', [480, 300], '$json.needsAi === true');
  const gemini = code(p, 'Ask Gemini (or fallback)', [720, 200], `${bundle('normalize.js', 'language.js', 'keywords.js', 'decide.js', 'gemini.js')}

// ---- node ----
// One Gemini call with the number's FAQs, rules and settings. If Gemini is
// switched off for this number, has no key, fails or is rate-limited: the
// keyword fallback answers, as before the AI.
const d = $input.first().json;
const event = d.event;
const pause = $getWorkflowStaticData('global');
const model = $env.GEMINI_MODEL || DEFAULT_MODEL;
let analysis;
if (!event.settings.ai.enabled) {
  analysis = fallbackAnalysis(event);
} else {
  const res = await callGemini((options) => this.helpers.httpRequest(options), {
    apiKey: $env.GEMINI_API_KEY,
    model,
    baseUrl: $env.GEMINI_BASE_URL || DEFAULT_BASE_URL,
    body: buildPrompt(event),
    pause,
  });
  if (res.ok) {
    try {
      analysis = parseGeminiAnswer(event, res.text);
    } catch (error) {
      analysis = fallbackAnalysis(event, { error: 'INVALID_ANSWER ' + error.message });
    }
  } else {
    analysis = fallbackAnalysis(event, { error: res.error === 'NO_API_KEY' ? null : res.error });
  }
  analysis.model = res.error === 'NO_API_KEY' ? null : res.model;
  analysis.latency_ms = res.latency_ms;
}
return [{ json: { ...d, needsAi: false, analysis, actions: planActions(event, analysis, d.context) } }];
`);
  const done = code(p, 'Decision', [960, 300], `// ---- node ----
// What workflow 80 runs: { event, stop?, reason?, analysis, actions }.
const d = $input.first().json;
return [{ json: { event: d.event, stop: Boolean(d.stop), reason: d.reason || null, analysis: d.analysis || null, actions: d.actions || [] } }];
`);
  return base('waDecideMsg00015', '15 Decide', [trigger(p), fixed, askAi, gemini, done], connect([
    ['When called by another workflow', 'Fixed checks'],
    ['Fixed checks', 'Ask Gemini?'],
    ['Ask Gemini?', 'Ask Gemini (or fallback)', 0],
    ['Ask Gemini?', 'Decision', 1],
    ['Ask Gemini (or fallback)', 'Decision'],
  ]));
}

// ---------------------------------------------------------------- 80 Act
function actWorkflow() {
  const p = 'e0000000';
  const run = code(p, 'Run actions', [240, 300], `${bundle('act.js')}

// ---- node ----
const d = $input.first().json;
const event = d.event;
${BACKEND_CALL}
if (d.stop) return [{ json: { ...d, done: [], skipped: [], errors: [] } }];
const result = await runActions((method, path, body, headers) => backend.call(this, method, path, body, headers), event, d.actions || []);
return [{ json: { ...d, ...result } }];
`);
  return base('waSendMessage080', '80 Act', [trigger(p), run], connect([['When called by another workflow', 'Run actions']]));
}

// ---------------------------------------------------------------- 00 Incoming
function incomingWorkflow() {
  const p = 'a0000000';
  const report = code(p, 'Report and ack', [1320, 200], `${bundle('act.js')}

// ---- node ----
// Tells the backend what n8n understood and did (shown in the dashboard), then
// that the event is finished. result: the steps joined with "_":
// "welcome_faq", "keyword_away", "handoff", "language_menu", "test", "ignored".
const d = $input.first().json;
const event = d.event;
${BACKEND_CALL}
let result = 'ignored';
if (!d.stop && d.analysis) {
  result = resultTag(d.done || []);
  const res = await backend.call(this, 'POST', '/ai/analysis', { ...d.analysis, actions: d.done || [] });
  if (res.status !== 200 && res.status !== 201) {
    await backend.call(this, 'POST', '/automation/errors', {
      event_id: event.event_id, workflow_name: $workflow.name, workflow_execution_id: String($execution.id), node_name: 'Report and ack',
      error_code: (res.body && res.body.error && res.body.error.code) || (res.status ? 'HTTP_' + res.status : 'NETWORK_ERROR'),
      message: 'Could not save the analysis: ' + (res.error || (res.body && res.body.error && res.body.error.message) || 'HTTP ' + res.status),
      severity: 'warning',
    });
  }
}
await backend.call(this, 'POST', '/automation/ack', { event_id: event.event_id, result });
return [{ json: { event_id: event.event_id, result, reason: d.reason || null, analysis: d.analysis, skipped: d.skipped || [], errors: d.errors || [] } }];
`);
  return base('waIncomingMsg000', '00 Incoming Message Handler', [
    webhook(p, 'Webhook: wa-incoming', 'wa-incoming', '5c1e7a9e-0b7d-4a51-9f0e-3a7c2b1e9d00'),
    code(p, 'Verify signature', [220, 300], VERIFY_SIGNATURE),
    ifTrue(p, 'Valid?', [440, 300], '$json.valid'),
    respond(p, 'Respond 200', [660, 200], 200, '={"received": true}'),
    respond(p, 'Respond 401', [660, 420], 401, '={"error": "invalid signature"}'),
    execute(p, 'Decide (15)', [880, 200], 'waDecideMsg00015'),
    execute(p, 'Act (80)', [1100, 200], 'waSendMessage080'),
    report,
  ], connect([
    ['Webhook: wa-incoming', 'Verify signature'],
    ['Verify signature', 'Valid?'],
    ['Valid?', 'Respond 200', 0],
    ['Valid?', 'Respond 401', 1],
    ['Respond 200', 'Decide (15)'],
    ['Decide (15)', 'Act (80)'],
    ['Act (80)', 'Report and ack'],
  ]));
}

// ---------------------------------------------------------------- 16 Test a message
function testWorkflow() {
  const p = 'b0000000';
  const preview = code(p, 'Preview', [880, 200], `// ---- node ----
// The dashboard's "Test a message": what 15 understood and what 80 would send.
// Nothing is sent and nothing is saved.
const d = $input.first().json;
const a = d.analysis || {};
const s = d.event.settings;
let label = null;
if (a.match) {
  const rule = a.match.kind === 'keyword' ? (s.keyword_rules || []).find((r) => r.id === a.match.id) : null;
  const faq = a.match.kind === 'faq' ? (s.faqs || []).find((f) => f.id === a.match.id) : null;
  const lang = a.language || s.languages.default;
  label = rule ? rule.name : faq ? ((faq.texts[lang] || faq.texts[s.languages.default] || Object.values(faq.texts)[0] || {}).question || null) : null;
}
return [{ json: {
  stop: d.stop, reason: d.reason,
  source: a.source || null, language: a.language || null, languageSource: a.language_source || null,
  intent: a.intent || null, match: a.match ? { ...a.match, label } : null, wantsHuman: Boolean(a.wants_human),
  entities: a.entities || {}, sentiment: a.sentiment || null, urgent: Boolean(a.urgent), summary: a.summary || null,
  model: a.model || null, latencyMs: a.latency_ms ?? null, error: a.error || null,
  actions: (d.actions || []).map((x) => ({ type: x.type, source: x.source || null, text: x.text || null, ref: x.ref || x.rule_id || null })),
} }];
`);
  return base('waAiTestMsg00016', '16 Test a Message', [
    webhook(p, 'Webhook: ai-test', 'ai-test', '7d2f8b1a-3c4e-4f6a-9b8c-1d2e3f4a5b60'),
    code(p, 'Verify signature', [220, 300], VERIFY_SIGNATURE),
    ifTrue(p, 'Valid?', [440, 300], '$json.valid && $json.event && $json.event.dry_run === true'),
    execute(p, 'Decide (15)', [660, 200], 'waDecideMsg00015'),
    preview,
    { ...respond(p, 'Respond', [1100, 200], 200, '={{ JSON.stringify($json) }}') },
    respond(p, 'Respond 401', [660, 420], 401, '={"error": "invalid signature"}'),
  ], connect([
    ['Webhook: ai-test', 'Verify signature'],
    ['Verify signature', 'Valid?'],
    ['Valid?', 'Decide (15)', 0],
    ['Valid?', 'Respond 401', 1],
    ['Decide (15)', 'Preview'],
    ['Preview', 'Respond'],
  ]));
}

const OUT = join(ROOT, 'workflows');
const files = {
  '00-incoming-message-handler.json': incomingWorkflow(),
  '15-decide.json': decideWorkflow(),
  '16-test-a-message.json': testWorkflow(),
  '80-act.json': actWorkflow(),
};
for (const [file, workflow] of Object.entries(files)) writeFileSync(join(OUT, file), `${JSON.stringify(workflow, null, 2)}\n`);
// The workflows the AI replaced (language, welcome, away, FAQs, keyword rules, handoff, send).
for (const old of ['10-customer-identification.json', '20-welcome-message.json', '30-business-hours-away.json', '40-faq-automation.json',
  '50-keyword-automation.json', '70-human-handoff.json', '80-send-message.json']) {
  if (existsSync(join(OUT, old))) rmSync(join(OUT, old));
}
console.log(`Built ${Object.keys(files).join(', ')} in n8n/workflows/`);

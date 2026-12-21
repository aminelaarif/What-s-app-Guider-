import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './load.js';

const { resultTag, runActions } = load('80-act.json', 'Run actions');

// A fake backend: answers each path with the next scripted response.
function fakeBackend(script) {
  const calls = [];
  const fn = async (method, path, body, headers) => {
    calls.push({ method, path, body, headers });
    const list = script[path] || [];
    return list.length ? list.shift() : { status: 202, body: { message_id: 'm' } };
  };
  fn.calls = calls;
  return fn;
}
const event = { event_id: 'evt-1' };
const run = (backend, actions) => runActions(backend, event, actions, { waits: [1, 1, 1], sleep: async () => {} });

describe('runActions', () => {
  it('sends in order with event_id:step keys and the FAQ id', async () => {
    const backend = fakeBackend({});
    const r = await run(backend, [
      { type: 'send', step: 'welcome', source: 'welcome', text: 'Hi' },
      { type: 'send', step: 'faq', source: 'faq', text: '40 DT', ref: 'faq-1' },
    ]);
    assert.deepEqual(r.done, ['welcome', 'faq']);
    assert.deepEqual(backend.calls.map((c) => [c.path, c.headers['Idempotency-Key'], c.body.automation_ref]), [
      ['/messages/send', 'evt-1:welcome', undefined], ['/messages/send', 'evt-1:faq', 'faq-1'],
    ]);
  });
  it('retries 5xx and 503, skips a 409, stops when a person took over', async () => {
    const backend = fakeBackend({
      '/messages/send': [
        { status: 503, body: {} }, { status: 202, body: {} },
        { status: 409, body: { error: { code: 'ALREADY_WELCOMED' } } },
        { status: 409, body: { error: { code: 'CONVERSATION_IN_HUMAN_MODE' } } },
      ],
    });
    const r = await run(backend, [
      { type: 'send', step: 'faq', source: 'faq', text: 'a' },
      { type: 'send', step: 'welcome', source: 'welcome', text: 'b' },
      { type: 'send', step: 'keyword', source: 'keyword', text: 'c' },
      { type: 'send', step: 'away', source: 'away', text: 'd' },
    ]);
    assert.deepEqual(r.done, ['faq']);
    assert.deepEqual(r.skipped.map((s) => s.reason), ['ALREADY_WELCOMED', 'CONVERSATION_IN_HUMAN_MODE']);
    assert.equal(backend.calls.filter((c) => c.path === '/messages/send').length, 4, 'the away message is not tried');
  });
  it('a refused FAQ (422) is reported, the next action still runs', async () => {
    const backend = fakeBackend({ '/messages/send': [{ status: 422, body: { error: { code: 'AUTOMATION_REF_NOT_ON_NUMBER', message: 'no' } } }] });
    const r = await run(backend, [{ type: 'send', step: 'faq', source: 'faq', text: 'a', ref: 'x' }, { type: 'send', step: 'away', source: 'away', text: 'b' }]);
    assert.deepEqual(r.done, ['away']);
    assert.deepEqual(r.errors, [{ step: 'faq', code: 'AUTOMATION_REF_NOT_ON_NUMBER' }]);
    assert.equal(backend.calls[1].path, '/automation/errors');
  });
  it('language list: asks the backend, sends its text; handoff stops the rest', async () => {
    const backend = fakeBackend({
      '/language-menu': [{ status: 200, body: { send: true, text: '1️⃣ تونسي\n2️⃣ Français' } }],
      '/conversation/handoff': [{ status: 200, body: { handed_off: true } }],
    });
    const r = await run(backend, [{ type: 'language_menu' }, { type: 'handoff', reason: 'ai:customer_asked', rule_id: null, language: 'fr' }, { type: 'send', step: 'away', source: 'away', text: 'x' }]);
    assert.deepEqual(r.done, ['language_menu', 'handoff']);
    assert.equal(backend.calls[1].body.text, '1️⃣ تونسي\n2️⃣ Français');
    assert.equal(backend.calls[2].headers['Idempotency-Key'], 'evt-1:handoff');
    assert.equal(backend.calls.length, 3);
  });
  it('result tags for the ack', () => {
    assert.equal(resultTag([]), 'ignored');
    assert.equal(resultTag(['welcome', 'faq', 'away']), 'welcome_faq_away');
  });
});

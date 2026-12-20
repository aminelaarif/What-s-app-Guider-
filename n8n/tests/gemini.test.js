import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { callGemini, nextDailyReset } from '../src/gemini.js';

const answer = (text) => ({ statusCode: 200, body: { candidates: [{ content: { parts: [{ text }] } }] } });
function fakeRequest(responses) {
  const calls = [];
  const fn = async (options) => {
    calls.push(options);
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  fn.calls = calls;
  return fn;
}
const opts = (request, over = {}) => ({ request, apiKey: 'k', model: 'gemini-test', baseUrl: 'http://mock/', body: { contents: [] }, pause: {}, sleep: async () => {}, ...over });
const call = (request, over) => { const o = opts(request, over); return callGemini(o.request, o); };

describe('callGemini', () => {
  it('returns the text of the answer, with the key in a header', async () => {
    const request = fakeRequest([answer('{"intent":"question"}')]);
    const res = await call(request);
    assert.equal(res.ok, true);
    assert.equal(res.text, '{"intent":"question"}');
    assert.equal(request.calls[0].url, 'http://mock/v1beta/models/gemini-test:generateContent');
    assert.equal(request.calls[0].headers['x-goog-api-key'], 'k');
    assert.equal(request.calls[0].timeout, 8000);
  });
  it('no key: no call', async () => {
    const request = fakeRequest([]);
    assert.equal((await call(request, { apiKey: '' })).error, 'NO_API_KEY');
    assert.equal(request.calls.length, 0);
  });
  it('5xx: one retry, then gives up', async () => {
    const ok = fakeRequest([{ statusCode: 503, body: {} }, answer('{}')]);
    assert.equal((await call(ok)).ok, true);
    const ko = fakeRequest([{ statusCode: 500, body: {} }, { statusCode: 500, body: {} }]);
    const res = await call(ko);
    assert.equal(res.ok, false);
    assert.match(res.error, /^HTTP_500/);
    assert.equal(ko.calls.length, 2);
  });
  it('429: no retry, pauses every number for 60 s (or until the daily reset)', async () => {
    const pause = {};
    let now = 1_000_000;
    const request = fakeRequest([{ statusCode: 429, body: { error: { message: 'Resource exhausted' } } }]);
    const res = await call(request, { pause, now: () => now });
    assert.equal(res.error, 'HTTP_429 rate limited');
    assert.equal(pause.gemini_paused_until, now + 60_000);
    const during = await call(fakeRequest([]), { pause, now: () => now + 30_000 });
    assert.match(during.error, /^RATE_LIMITED/);
    now += 61_000;
    assert.equal((await call(fakeRequest([answer('{}')]), { pause, now: () => now })).ok, true, 'back after the pause');

    const daily = {};
    await call(fakeRequest([{ statusCode: 429, body: { error: { message: 'Quota exceeded for GenerateRequestsPerDayPerProjectPerModel' } } }]), { pause: daily, now: () => Date.UTC(2026, 11, 20, 12) });
    assert.equal(daily.gemini_paused_until, Date.UTC(2026, 11, 21, 8));
  });
  it('timeouts and empty answers fail cleanly', async () => {
    const err = new Error('timeout of 8000ms exceeded');
    assert.equal((await call(fakeRequest([err]))).error, 'TIMEOUT');
    assert.equal((await call(fakeRequest([{ statusCode: 200, body: { candidates: [] } }]))).error, 'EMPTY_ANSWER');
  });
  it('the daily reset is the next 08:00 UTC', () => {
    assert.equal(nextDailyReset(Date.UTC(2026, 11, 20, 7)), Date.UTC(2026, 11, 20, 8));
    assert.equal(nextDailyReset(Date.UTC(2026, 11, 20, 9)), Date.UTC(2026, 11, 21, 8));
  });
});

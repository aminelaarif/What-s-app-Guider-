// One call to Google Gemini (generateContent), with the limits of the free tier
// in mind. Never throws: returns { ok: true, text, model, latency_ms } or
// { ok: false, error, model, latency_ms }.
//
//   timeout (8 s)       → fallback for this message
//   5xx                 → one retry after 1 s, then fallback
//   429 (rate limit)    → no retry; fallback, and Gemini is paused for 60 s on
//                         every number (all businesses share one Google project
//                         quota), or until 08:00 UTC (midnight Pacific) when the
//                         daily quota is used up
//   no API key          → fallback, no error
//
// `pause` is n8n's workflow static data ($getWorkflowStaticData('global')):
// it survives between executions of the published workflow.
export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com';
const TIMEOUT_MS = 8000;
const RATE_LIMIT_PAUSE_MS = 60_000;

// The next 08:00 UTC: when Google resets the requests-per-day quota (midnight Pacific, winter time).
export function nextDailyReset(now = Date.now()) {
  const d = new Date(now);
  const reset = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 8, 0, 0);
  return reset > now ? reset : reset + 24 * 3600_000;
}

export function pausedUntil(pause, now = Date.now()) {
  return pause && pause.gemini_paused_until && pause.gemini_paused_until > now ? pause.gemini_paused_until : null;
}

function isDailyQuota(body) {
  const text = typeof body === 'string' ? body : JSON.stringify(body || {});
  return /per ?day|PerDay|daily/i.test(text);
}

// request: (options) => Promise<{ statusCode, body }> (n8n's this.helpers.httpRequest with returnFullResponse).
export async function callGemini(request, { apiKey, model = DEFAULT_MODEL, baseUrl = DEFAULT_BASE_URL, body, pause, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const started = now();
  const done = (result) => ({ model, latency_ms: Math.max(0, Math.round(now() - started)), ...result });
  if (!apiKey) return done({ ok: false, error: 'NO_API_KEY' });
  const until = pausedUntil(pause, now());
  if (until) return done({ ok: false, error: `RATE_LIMITED paused until ${new Date(until).toISOString()}` });

  const url = `${String(baseUrl).replace(/\/+$/, '')}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  for (let attempt = 0; attempt < 2; attempt++) {
    let res;
    try {
      res = await request({
        method: 'POST',
        url,
        headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
        body,
        json: true,
        timeout: TIMEOUT_MS,
        returnFullResponse: true,
        ignoreHttpStatusErrors: true,
      });
    } catch (error) {
      const timedOut = /timeout|ETIMEDOUT|ECONNABORTED/i.test(String(error && (error.code || error.message)));
      return done({ ok: false, error: timedOut ? 'TIMEOUT' : `NETWORK_ERROR ${String(error && error.message).slice(0, 120)}` });
    }
    const status = res.statusCode;
    if (status === 200) {
      const parts = (((res.body || {}).candidates || [])[0] || {}).content;
      const text = parts && Array.isArray(parts.parts) ? parts.parts.map((p) => p.text || '').join('') : '';
      if (!text) return done({ ok: false, error: 'EMPTY_ANSWER' });
      return done({ ok: true, text });
    }
    if (status === 429) {
      if (pause) pause.gemini_paused_until = isDailyQuota(res.body) ? nextDailyReset(now()) : now() + RATE_LIMIT_PAUSE_MS;
      return done({ ok: false, error: isDailyQuota(res.body) ? 'HTTP_429 daily quota used up' : 'HTTP_429 rate limited' });
    }
    if (status >= 500 && attempt === 0) { await sleep(1000); continue; }
    const message = res.body && res.body.error && res.body.error.message;
    return done({ ok: false, error: `HTTP_${status}${message ? ` ${String(message).slice(0, 150)}` : ''}` });
  }
  return done({ ok: false, error: 'HTTP_5xx' });
}

// Workflow 80 "Act": runs the actions workflow 15 decided, one after the
// other, through the backend. The ONLY place where n8n sends WhatsApp replies.
//
//   send           POST /internal/v1/messages/send, Idempotency-Key = event_id:step,
//                  so a retried workflow never sends twice
//   language_menu  POST /internal/v1/language-menu (records that a choice is
//                  awaited), then sends the list it returns
//   handoff        POST /internal/v1/conversation/handoff: the backend sends the
//                  confirmation and gives the conversation to a person
//
//   409 (a person took over, the welcome or a recent away message was already
//   sent): skip quietly; a person took over → stop everything after.
//   5xx / 503 (number offline) / 429 / network error: retry 3 times (5 s, 15 s, 30 s).
//   Anything else (e.g. 422, the backend refused a FAQ of another number): report
//   to /automation/errors and go on with the next action.
export const WAITS_MS = [5000, 15000, 30000];

// call(method, path, body, headers) → { status, body, error? } (never throws).
export async function runActions(call, event, actions, { waits = WAITS_MS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const done = [];
  const skipped = [];
  const errors = [];

  async function withRetries(path, body, headers) {
    let res;
    for (let attempt = 0; attempt <= waits.length; attempt++) {
      res = await call('POST', path, body, headers);
      const retryable = res.status === null || res.status === 429 || res.status >= 500;
      if (!retryable || attempt === waits.length) break;
      await sleep(waits[attempt]);
    }
    return res;
  }

  async function report(step, res) {
    const code = (res.body && res.body.error && res.body.error.code) || (res.status ? `HTTP_${res.status}` : 'NETWORK_ERROR');
    const message = res.error || (res.body && res.body.error && res.body.error.message) || `HTTP ${res.status}`;
    errors.push({ step, code });
    await call('POST', '/automation/errors', {
      event_id: event.event_id,
      workflow_name: '80 Act',
      node_name: 'Run actions',
      error_code: String(code).slice(0, 60).replace(/[^A-Za-z0-9_.-]/g, '_'),
      message: String(message).slice(0, 2000),
      severity: 'error',
      details: { step, status: res.status },
    });
  }

  async function send(step, source, text, ref) {
    const body = { type: 'text', text, automation_source: source };
    if (ref) body.automation_ref = ref;
    const res = await withRetries('/messages/send', body, { 'Idempotency-Key': `${event.event_id}:${step}` });
    const code = res.body && res.body.error && res.body.error.code;
    if (res.status === 200 || res.status === 202) { done.push(step); return 'sent'; }
    if (res.status === 409) { skipped.push({ step, reason: code || 'conflict' }); return code === 'CONVERSATION_IN_HUMAN_MODE' ? 'stop' : 'skipped'; }
    await report(step, res);
    return 'error';
  }

  for (const action of actions) {
    let outcome;
    if (action.type === 'send') {
      outcome = await send(action.step, action.source, action.text, action.ref);
    } else if (action.type === 'language_menu') {
      const res = await withRetries('/language-menu', {}, {});
      if (res.status === 200 && res.body && res.body.send) outcome = await send('language_menu', 'language_menu', res.body.text);
      else if (res.status === 200) { skipped.push({ step: 'language_menu', reason: (res.body && res.body.reason) || 'not_sent' }); outcome = 'skipped'; }
      else { await report('language_menu', res); outcome = 'error'; }
    } else if (action.type === 'handoff') {
      const res = await withRetries('/conversation/handoff', {
        reason: action.reason, language: action.language || null, rule_id: action.rule_id || null, send_message: true,
      }, { 'Idempotency-Key': `${event.event_id}:handoff` });
      if (res.status === 200 && res.body && res.body.handed_off) { done.push('handoff'); outcome = 'stop'; }
      else if (res.status === 200) { skipped.push({ step: 'handoff', reason: 'already_human' }); outcome = 'stop'; }
      else { await report('handoff', res); outcome = 'error'; }
    }
    if (outcome === 'stop') break;
  }
  return { done, skipped, errors };
}

// Short result for the event's ack: "welcome_faq", "keyword_away", "ignored"...
export function resultTag(done) {
  const tag = done.length ? done.join('_') : 'ignored';
  return tag.slice(0, 40).replace(/_+$/, '');
}

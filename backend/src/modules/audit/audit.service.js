// Writes to the append-only audit_logs table.
import { db } from '../../lib/db.js';

const SECRET_KEY = /password|token|secret|hash|cookie/i;

// Replaces the value of any key that looks secret, at any depth.
export function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, SECRET_KEY.test(k) ? '[redacted]' : redact(v)]),
    );
  }
  return value;
}

export async function record(
  { businessId = null, actorType = 'user', actorUserId = null, action, targetType = null, targetId = null, changes = null, req },
  { trx } = {},
) {
  await (trx ?? db)('audit_logs').insert({
    business_id: businessId,
    actor_type: actorType,
    actor_user_id: actorUserId,
    action,
    target_type: targetType,
    target_id: targetId,
    ip: req?.ip ?? null,
    user_agent: req?.get?.('user-agent')?.slice(0, 500) ?? null,
    changes: changes ? JSON.stringify(redact(changes)) : null,
  });
}

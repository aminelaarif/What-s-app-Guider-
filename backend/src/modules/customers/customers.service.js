// Customers pages: who wrote to each WhatsApp number, and what the team knows
// about them (name, language, tags, notes, blocked, marked as a spammer).
//
// Blocked: their messages still arrive in the inbox, but the bot doesn't
// answer them (nothing is sent to n8n, skip_reason customer_blocked).
import { transaction } from '../../lib/db.js';
import { errors } from '../../lib/errors.js';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import * as audit from '../audit/audit.service.js';
import { setSpam } from '../flood/flood.repository.js';
import { publishConversation } from '../messaging/realtime.js';
import * as repo from './customers.repository.js';

export function toCustomerDto(c) {
  return {
    id: c.id,
    accountId: c.whatsapp_account_id,
    name: c.display_name || c.profile_name || null,
    // displayName = written by the team, profileName = from WhatsApp.
    displayName: c.display_name,
    profileName: c.profile_name,
    phoneNumber: c.phone_number,
    language: c.language,
    tags: c.tags,
    notes: c.notes,
    isBlocked: c.is_blocked,
    spam: c.spam_at ? { since: c.spam_at, source: c.spam_source, floodCount: c.flood_count } : null,
    firstContactAt: c.first_contact_at,
    lastContactAt: c.last_contact_at,
  };
}

const COLUMNS = { displayName: 'display_name', language: 'language', tags: 'tags', notes: 'notes', isBlocked: 'is_blocked' };

export function createCustomersService({ broker }) {
  async function getOrThrow(businessId, customerId) {
    const row = await repo.find(businessId, customerId);
    if (!row) throw errors.notFound('Customer');
    return row;
  }

  async function detail(businessId, customerId) {
    const row = await getOrThrow(businessId, customerId);
    const [conversations, orders, others] = await Promise.all([
      repo.conversations(businessId, customerId),
      repo.orders(businessId, customerId),
      repo.sameOnOtherNumbers(businessId, row),
    ]);
    return {
      customer: toCustomerDto(row),
      conversations: conversations.map((c) => ({ id: c.id, status: c.status, lastMessageAt: c.last_message_at, lastMessagePreview: c.last_message_preview })),
      orders: orders.map((o) => ({ id: o.id, number: o.number, status: o.status, items: o.items, createdAt: o.created_at })),
      onOtherNumbers: others.map((o) => ({ customerId: o.id, accountId: o.whatsapp_account_id })),
    };
  }

  return {
    async list(businessId, { cursor, limit, ...filters }) {
      const before = cursor ? decodeCursor(cursor) : null;
      if (cursor && !before) throw errors.badRequest('Invalid cursor.');
      const rows = await repo.list(businessId, { ...filters, before, limit });
      const items = rows.slice(0, limit);
      const last = items.at(-1);
      return { items: items.map(toCustomerDto), nextCursor: rows.length > limit ? encodeCursor(last.sort_key, last.id) : null };
    },

    async summary(businessId, { accountId }) {
      const all = { all: 0, blocked: 0, spam: 0 };
      const byNumber = {};
      const [counts, tags] = await Promise.all([repo.counts(businessId), repo.tags(businessId, { accountId })]);
      for (const { account_id: id, ...n } of counts) {
        byNumber[id] = n;
        for (const key of Object.keys(all)) all[key] += n[key];
      }
      return { counts: { all, byNumber }, tags };
    },

    detail,

    // patch: any of displayName, language, tags, notes, isBlocked, spam.
    async update(business, customerId, { spam, ...patch }, { req }) {
      const before = await getOrThrow(business.id, customerId);
      if (patch.language && patch.language !== before.language && !business.enabled_languages.includes(patch.language)) {
        throw errors.badRequest('This business doesn’t use that language.');
      }
      await transaction(async (trx) => {
        const data = Object.fromEntries(Object.entries(patch).map(([k, v]) => [COLUMNS[k], v]));
        const old = before.display_name;
        if (old && 'displayName' in patch && patch.displayName !== old) {
          data.former_names = [old, ...before.former_names.filter((n) => n !== old)].slice(0, 10);
        }
        if (Object.keys(data).length) await repo.update(business.id, customerId, data, { trx });
        const spamChanged = spam !== undefined && (await setSpam(trx, business.id, customerId, spam));
        // Which fields changed, not what the team wrote.
        const fields = Object.keys(patch).filter((k) => JSON.stringify(before[COLUMNS[k]]) !== JSON.stringify(patch[k]));
        const record = (action, changes) => audit.record({
          businessId: business.id, actorUserId: req.user.id, action, targetType: 'customer', targetId: customerId, changes, req,
        }, { trx });
        if (fields.includes('isBlocked')) await record(patch.isBlocked ? 'customer.block' : 'customer.unblock');
        if (spamChanged) await record(spam ? 'customer.mark_spam' : 'customer.unmark_spam');
        const edited = fields.filter((k) => k !== 'isBlocked');
        if (edited.length) await record('customer.update', { fields: edited });
      });
      const result = await detail(business.id, customerId);
      await broker.publish({ businessId: business.id, event: 'customer.updated', data: { id: customerId } });
      // The inbox shows the name and the tags of the chat's customer.
      if (result.conversations[0]) await publishConversation(broker, business.id, result.conversations[0].id);
      return result;
    },
  };
}

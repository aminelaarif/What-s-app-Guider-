// /api/v1/businesses/:businessId/orders   (every member)
//   GET    /?accountId=&status=&cursor=&limit=   the list, newest first
//   GET    /counts                               per status, all numbers and each number
//   GET    /:orderId/message?status=             what the customer would get (confirmed / rejected)
//   POST   /:orderId/confirm                     confirms and tells the customer
//   POST   /:orderId/reject  { reason? }         rejects and tells the customer
//
// /api/v1/businesses/:businessId/order-settings   (per WhatsApp number, like handoff settings)
//   GET    /?accountId=      settings for the scope (+ every number's in the "All numbers" view)
//   PUT    /?accountId=      save them                                    (owner/admin)
//   POST   /own?accountId=   give this number its own (a copy of the shared ones)
//   DELETE /own?accountId=   this number follows the shared settings again
import { Router } from 'express';
import { z } from 'zod';
import { transaction } from '../../lib/db.js';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import { errors } from '../../lib/errors.js';
import { LANGUAGES } from '../../lib/languages.js';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import * as audit from '../audit/audit.service.js';
import { botText } from '../automation/botTexts.js';
import { cleanKeywords } from '../replies/keywords.js';
import * as accountsRepo from '../whatsapp/accounts.repository.js';
import * as repo from './orders.repository.js';
import { MESSAGE_KINDS, settingsFor, toOrderDto, toSettingsDto } from './orders.service.js';

const accountId = z.uuid({ error: 'Invalid account id' });
const scopeQuery = z.object({ accountId: accountId.optional() });
const ownQuery = z.object({ accountId });
const orderParams = z.looseObject({ orderId: z.uuid({ error: 'Invalid order id' }) });
const listQuery = z.object({
  accountId: accountId.optional(),
  status: z.enum(['new', 'confirmed', 'rejected', 'all']).default('all'),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
const messageQuery = z.object({ status: z.enum(['confirmed', 'rejected']) });
const rejectBody = z.object({
  reason: z.string().trim().max(500, 'At most 500 characters.').nullish().transform((v) => v || null),
}).strict();

// { "fr": "...", "ar-TN": "..." }. Empty = the platform's own text.
const texts = z.partialRecord(z.enum(LANGUAGES), z.string().trim().max(1000, 'At most 1000 characters.')).default({})
  .transform((t) => Object.fromEntries(Object.entries(t).filter(([, text]) => text)));
export const putSettingsBody = z.object({
  enabled: z.boolean(),
  keywords: z.array(z.string().trim().min(1).max(60)).max(30, 'At most 30 words.'),
  messages: z.object({ ask: texts, ask_address: texts, received: texts, confirmed: texts, rejected: texts }).strict(),
}).strict();

async function checkAccount(businessId, id) {
  if (id && !(await accountsRepo.findForBusiness(businessId, id))) throw errors.notFound('WhatsApp number');
}

// ------------------------------------------------------------ orders

export function ordersRouter({ orders }) {
  const router = Router({ mergeParams: true });

  router.get('/', validate({ query: listQuery }), async (req, res) => {
    const { cursor, limit, ...filters } = req.validatedQuery;
    const rows = await repo.list(req.business.id, { ...filters, before: decodeCursor(cursor), limit });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    res.json({ items: page.map(toOrderDto), nextCursor: rows.length > limit ? encodeCursor(last.sort_key, last.id) : null });
  });

  router.get('/counts', async (req, res) => {
    const zero = () => ({ new: 0, confirmed: 0, rejected: 0 });
    const all = zero();
    const byNumber = {};
    for (const r of await repo.countByNumber(req.business.id)) {
      all[r.status] += r.n;
      (byNumber[r.account_id] ??= zero())[r.status] = r.n;
    }
    res.json({ all, byNumber });
  });

  router.get('/:orderId/message', validate({ params: orderParams, query: messageQuery }), async (req, res) => {
    const { order, text } = await orders.preview(req.business, req.params.orderId, req.validatedQuery.status);
    res.json({ text, language: order.language });
  });

  const decide = (status) => async (req, res) => {
    const row = await orders.decide(req.business, req.params.orderId, { status, reason: req.body.reason ?? null, membership: req.membership, req });
    res.json({ order: toOrderDto(row) });
  };
  router.post('/:orderId/confirm', validate({ params: orderParams, body: z.object({}).strict() }), decide('confirmed'));
  router.post('/:orderId/reject', validate({ params: orderParams, body: rejectBody }), decide('rejected'));

  return router;
}

// ------------------------------------------------------------ settings

async function pageDto(business, id) {
  const scoped = await settingsFor(business.id, id ?? null);
  const dto = {
    scope: { accountId: id ?? null, usesShared: Boolean(id) && scoped.usesShared, hasOwn: scoped.hasOwn },
    settings: scoped.settings,
    // What is sent when no text is written for a language.
    defaults: Object.fromEntries(Object.entries(MESSAGE_KINDS).map(([kind, key]) => [kind, Object.fromEntries(LANGUAGES.map((l) => [l, botText(key, l)]))])),
  };
  if (!id) {
    const [accounts, rows] = await Promise.all([accountsRepo.listForBusiness(business.id), repo.listSettings(business.id)]);
    dto.numbers = accounts.map((a) => {
      const own = rows.find((r) => r.whatsapp_account_id === a.id);
      return {
        accountId: a.id, label: a.label, phoneNumber: a.phone_number ?? null, usesShared: !own,
        enabled: toSettingsDto(own ?? rows.find((r) => !r.whatsapp_account_id)).enabled,
      };
    });
  }
  return dto;
}

const toRow = ({ keywords: list, ...rest }) => {
  const { keywords, normalized } = cleanKeywords(list);
  return { ...rest, keywords, keywordsNormalized: normalized };
};

export function orderSettingsRouter() {
  const router = Router({ mergeParams: true });
  const manage = requireRole('owner', 'admin');

  router.get('/', validate({ query: scopeQuery }), async (req, res) => {
    await checkAccount(req.business.id, req.validatedQuery.accountId);
    res.json(await pageDto(req.business, req.validatedQuery.accountId));
  });

  router.put('/', manage, validate({ query: scopeQuery, body: putSettingsBody }), async (req, res) => {
    const id = req.validatedQuery.accountId;
    await checkAccount(req.business.id, id);
    await transaction(async (trx) => {
      await repo.saveSettings(req.business.id, id ?? null, toRow(req.body), { trx });
      await audit.record({
        businessId: req.business.id, actorUserId: req.user.id, action: 'orders.settings_updated',
        targetType: id ? 'whatsapp_account' : 'business', targetId: id ?? req.business.id, changes: { enabled: req.body.enabled }, req,
      }, { trx });
    });
    res.json(await pageDto(req.business, id));
  });

  router.post('/own', manage, validate({ query: ownQuery }), async (req, res) => {
    const id = req.validatedQuery.accountId;
    await checkAccount(req.business.id, id);
    const current = await settingsFor(req.business.id, id);
    if (!current.hasOwn) {
      await transaction(async (trx) => {
        await repo.saveSettings(req.business.id, id, toRow(current.settings), { trx });
        await audit.record({
          businessId: req.business.id, actorUserId: req.user.id, action: 'orders.own_settings_created', targetType: 'whatsapp_account', targetId: id, req,
        }, { trx });
      });
    }
    res.status(201).json(await pageDto(req.business, id));
  });

  router.delete('/own', manage, validate({ query: ownQuery }), async (req, res) => {
    const id = req.validatedQuery.accountId;
    await checkAccount(req.business.id, id);
    await transaction(async (trx) => {
      await repo.deleteOwnSettings(req.business.id, id, { trx });
      await audit.record({
        businessId: req.business.id, actorUserId: req.user.id, action: 'orders.own_settings_removed', targetType: 'whatsapp_account', targetId: id, req,
      }, { trx });
    });
    res.json(await pageDto(req.business, id));
  });

  return router;
}

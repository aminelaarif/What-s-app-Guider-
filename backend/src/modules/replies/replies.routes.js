// FAQs and keyword rules (M10), per WhatsApp number.
//
//   /api/v1/businesses/:businessId/faqs
//   /api/v1/businesses/:businessId/keyword-rules
//     GET    /?accountId=      list (no accountId = every item; an id = what answers on that number)
//     POST   /                 create                      (owner/admin)
//     GET    /:id
//     PUT    /:id              replace                     (owner/admin)
//     PATCH  /:id/enabled      { isEnabled } switch        (owner/admin)
//     DELETE /:id                                          (owner/admin)
//   /api/v1/businesses/:businessId/automation/test-match
//     POST   { text, accountId?, language? } → which rule or FAQ would answer, and why
//
// Each FAQ or rule has accountId: null = it answers on every number, or the id
// of the one number it answers on. Every member can read; owners and admins write.
import { Router } from 'express';
import { transaction } from '../../lib/db.js';
import { AppError, errors } from '../../lib/errors.js';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import * as audit from '../audit/audit.service.js';
import * as accountsRepo from '../whatsapp/accounts.repository.js';
import * as repo from './replies.repository.js';
import { cleanKeywords } from './matcher.js';
import { MAX_FAQS, MAX_RULES, listWithConflicts, matchMessage, testLanguage, toDto, toItem } from './replies.service.js';
import { enabledBody, faqBody, idParams, listQuery, ruleBody, testMatchBody } from './replies.schemas.js';

// The number must belong to this business (and not be removed).
async function checkAccount(businessId, accountId) {
  if (!accountId) return null;
  const account = await accountsRepo.findForBusiness(businessId, accountId);
  if (!account) throw errors.notFound('WhatsApp number');
  return account;
}

const KIND = {
  faq: { label: 'FAQ', audit: 'faq', max: MAX_FAQS, body: faqBody, children: (b) => b.translations },
  keyword: { label: 'Keyword rule', audit: 'keyword_rule', max: MAX_RULES, body: ruleBody, children: (b) => b.replies },
};

function toData(kind, body) {
  const { keywords, normalized } = cleanKeywords(body.keywords);
  return {
    accountId: body.accountId,
    keywords,
    keywordsNormalized: normalized,
    matchType: body.matchType,
    priority: body.priority,
    isEnabled: body.isEnabled,
    name: body.name,
    actionType: body.actionType,
    children: KIND[kind].children(body),
  };
}

// What the audit log keeps: the settings, not the texts.
const auditChanges = (data) => ({
  accountId: data.accountId, keywords: data.keywords, matchType: data.matchType, priority: data.priority,
  isEnabled: data.isEnabled, languages: data.children.map((c) => c.language),
});

export function itemsRouter(kind) {
  const k = KIND[kind];
  const router = Router({ mergeParams: true });
  const manage = requireRole('owner', 'admin');

  // A fresh DTO with conflict warnings (they depend on the other items).
  async function dtoFor(businessId, row) {
    const list = await listWithConflicts(kind, businessId, undefined);
    return list.find((i) => i.id === row.id) ?? toDto(toItem(kind, row));
  }

  router.get('/', validate({ query: listQuery }), async (req, res) => {
    const { accountId } = req.validatedQuery;
    await checkAccount(req.business.id, accountId);
    res.json({ items: await listWithConflicts(kind, req.business.id, accountId) });
  });

  router.get('/:id', validate({ params: idParams }), async (req, res) => {
    const row = await repo.find(kind, req.business.id, req.params.id);
    if (!row) throw errors.notFound(k.label);
    res.json(await dtoFor(req.business.id, row));
  });

  router.post('/', manage, validate({ body: k.body }), async (req, res) => {
    await checkAccount(req.business.id, req.body.accountId);
    const data = toData(kind, req.body);
    const row = await transaction(async (trx) => {
      if ((await repo.count(kind, req.business.id, { trx })) >= k.max) {
        throw new AppError(409, 'REPLIES_LIMIT_REACHED', `A business can have at most ${k.max} items of this kind.`);
      }
      const created = await repo.create(kind, req.business.id, data, { trx });
      await audit.record({
        businessId: req.business.id, actorUserId: req.user.id, action: `${k.audit}.created`,
        targetType: k.audit, targetId: created.id, changes: auditChanges(data), req,
      }, { trx });
      return created;
    });
    res.status(201).json(await dtoFor(req.business.id, row));
  });

  router.put('/:id', manage, validate({ params: idParams, body: k.body }), async (req, res) => {
    await checkAccount(req.business.id, req.body.accountId);
    const data = toData(kind, req.body);
    const row = await transaction(async (trx) => {
      const updated = await repo.update(kind, req.business.id, req.params.id, data, { trx });
      if (!updated) throw errors.notFound(k.label);
      await audit.record({
        businessId: req.business.id, actorUserId: req.user.id, action: `${k.audit}.updated`,
        targetType: k.audit, targetId: updated.id, changes: auditChanges(data), req,
      }, { trx });
      return updated;
    });
    res.json(await dtoFor(req.business.id, row));
  });

  router.patch('/:id/enabled', manage, validate({ params: idParams, body: enabledBody }), async (req, res) => {
    const row = await transaction(async (trx) => {
      const updated = await repo.setEnabled(kind, req.business.id, req.params.id, req.body.isEnabled, { trx });
      if (!updated) throw errors.notFound(k.label);
      await audit.record({
        businessId: req.business.id, actorUserId: req.user.id, action: `${k.audit}.${req.body.isEnabled ? 'enabled' : 'disabled'}`,
        targetType: k.audit, targetId: updated.id, req,
      }, { trx });
      return updated;
    });
    res.json(await dtoFor(req.business.id, row));
  });

  router.delete('/:id', manage, validate({ params: idParams }), async (req, res) => {
    await transaction(async (trx) => {
      const removed = await repo.remove(kind, req.business.id, req.params.id, { trx });
      if (!removed) throw errors.notFound(k.label);
      await audit.record({
        businessId: req.business.id, actorUserId: req.user.id, action: `${k.audit}.deleted`,
        targetType: k.audit, targetId: req.params.id, req,
      }, { trx });
    });
    res.status(204).end();
  });

  return router;
}

// POST /automation/test-match: the dashboard's "Test a message" tool. Same
// matching as real messages; nothing is sent and no counter changes.
export function testMatchHandler() {
  return [
    validate({ body: testMatchBody }),
    async (req, res) => {
      const { text, accountId, language: chosen } = req.body;
      await checkAccount(req.business.id, accountId);
      const { language, source } = testLanguage(req.business, text, chosen);
      const result = await matchMessage(req.business, { accountId, text, language, customerName: null });
      res.json({ language, languageSource: source, accountId, ...result });
    },
  ];
}

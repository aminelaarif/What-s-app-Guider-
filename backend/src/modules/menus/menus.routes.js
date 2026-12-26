// /api/v1/businesses/:businessId/chat-menu   (per WhatsApp number, like order settings)
//   GET    /?accountId=      the menu of the scope (+ every number's in the "All numbers" view)
//   PUT    /?accountId=      save it, options included                  (owner/admin)
//   POST   /own?accountId=   give this number its own (a copy of the shared one)
//   DELETE /own?accountId=   this number follows the shared menu again
import { Router } from 'express';
import { z } from 'zod';
import { prisma, transaction } from '../../lib/db.js';
import { AppError, errors } from '../../lib/errors.js';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import * as audit from '../audit/audit.service.js';
import { cleanKeywords } from '../replies/keywords.js';
import * as accountsRepo from '../whatsapp/accounts.repository.js';
import * as repo from './menus.repository.js';
import { putMenuBody } from './menus.schemas.js';
import { menuDefaults, menuFor, toMenuDto } from './menus.service.js';

const accountId = z.uuid({ error: 'Invalid account id' });
const scopeQuery = z.object({ accountId: accountId.optional() });
const ownQuery = z.object({ accountId });

async function checkAccount(businessId, id) {
  if (id && !(await accountsRepo.findForBusiness(businessId, id))) throw errors.notFound('WhatsApp number');
}

async function pageDto(business, id) {
  const scoped = await menuFor(business.id, id ?? null);
  const dto = {
    scope: { accountId: id ?? null, usesShared: Boolean(id) && scoped.usesShared, hasOwn: scoped.hasOwn },
    settings: scoped.menu,
    defaults: menuDefaults(),
  };
  if (!id) {
    const [accounts, rows] = await Promise.all([accountsRepo.listForBusiness(business.id), repo.listMenus(business.id)]);
    dto.numbers = accounts.map((a) => {
      const own = rows.find((r) => r.whatsapp_account_id === a.id);
      return {
        accountId: a.id, label: a.label, phoneNumber: a.phone_number ?? null, usesShared: !own,
        enabled: toMenuDto(own ?? rows.find((r) => !r.whatsapp_account_id)).enabled,
      };
    });
  }
  return dto;
}

const allOptions = (items) => items.flatMap((o) => [o, ...allOptions(o.items)]);

// The FAQs behind the options must exist in this business.
async function checkFaqs(businessId, items) {
  const ids = [...new Set(allOptions(items).map((o) => o.faqId).filter(Boolean))];
  if (ids.length && (await prisma.faq_items.count({ where: { business_id: businessId, id: { in: ids } } })) !== ids.length) {
    throw new AppError(422, 'MENU_FAQ_NOT_FOUND', 'An option uses an FAQ that was deleted. Choose another one.');
  }
}

const toRow = ({ keywords: list, ...rest }) => {
  const { keywords, normalized } = cleanKeywords(list);
  return { ...rest, keywords, keywordsNormalized: normalized };
};

export function chatMenuRouter() {
  const router = Router({ mergeParams: true });
  const manage = requireRole('owner', 'admin');

  router.get('/', validate({ query: scopeQuery }), async (req, res) => {
    await checkAccount(req.business.id, req.validatedQuery.accountId);
    res.json(await pageDto(req.business, req.validatedQuery.accountId));
  });

  router.put('/', manage, validate({ query: scopeQuery, body: putMenuBody }), async (req, res) => {
    const id = req.validatedQuery.accountId;
    await checkAccount(req.business.id, id);
    await checkFaqs(req.business.id, req.body.items);
    await transaction(async (trx) => {
      await repo.saveMenu(req.business.id, id ?? null, toRow(req.body), { trx });
      await audit.record({
        businessId: req.business.id, actorUserId: req.user.id, action: 'menu.updated',
        targetType: id ? 'whatsapp_account' : 'business', targetId: id ?? req.business.id,
        changes: { enabled: req.body.enabled, options: allOptions(req.body.items).length }, req,
      }, { trx });
    });
    res.json(await pageDto(req.business, id));
  });

  router.post('/own', manage, validate({ query: ownQuery }), async (req, res) => {
    const id = req.validatedQuery.accountId;
    await checkAccount(req.business.id, id);
    const current = await menuFor(req.business.id, id);
    if (!current.hasOwn) {
      await transaction(async (trx) => {
        await repo.saveMenu(req.business.id, id, toRow(current.menu), { trx });
        await audit.record({
          businessId: req.business.id, actorUserId: req.user.id, action: 'menu.own_created', targetType: 'whatsapp_account', targetId: id, req,
        }, { trx });
      });
    }
    res.status(201).json(await pageDto(req.business, id));
  });

  router.delete('/own', manage, validate({ query: ownQuery }), async (req, res) => {
    const id = req.validatedQuery.accountId;
    await checkAccount(req.business.id, id);
    await transaction(async (trx) => {
      await repo.deleteOwnMenu(req.business.id, id, { trx });
      await audit.record({
        businessId: req.business.id, actorUserId: req.user.id, action: 'menu.own_removed', targetType: 'whatsapp_account', targetId: id, req,
      }, { trx });
    });
    res.json(await pageDto(req.business, id));
  });

  return router;
}

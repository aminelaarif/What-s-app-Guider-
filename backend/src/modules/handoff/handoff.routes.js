// /api/v1/businesses/:businessId/handoff-settings (M12)
//
// What happens when the bot hands a conversation to a person, per WhatsApp
// number. Like opening hours, every number follows the shared settings
// ("All numbers") unless it has its own. ?accountId=<id> picks a number.
//
//   GET    /                 settings for the scope (+ every number's scope in the "All numbers" view)
//   PUT    /                 save them                                    (owner/admin)
//   POST   /own?accountId=   give this number its own (a copy of the shared ones)
//   DELETE /own?accountId=   this number follows the shared settings again
import { Router } from 'express';
import { z } from 'zod';
import { transaction } from '../../lib/db.js';
import { errors } from '../../lib/errors.js';
import { LANGUAGES } from '../../lib/languages.js';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import * as audit from '../audit/audit.service.js';
import { botText } from '../automation/botTexts.js';
import * as accountsRepo from '../whatsapp/accounts.repository.js';
import * as repo from './handoff.repository.js';
import { settingsFor, toSettingsDto } from './handoff.service.js';

const scopeQuery = z.object({ accountId: z.uuid({ error: 'Invalid account id' }).optional() });
const ownQuery = z.object({ accountId: z.uuid({ error: 'Invalid account id' }) });

export const putSettingsBody = z.object({
  sendMessage: z.boolean(),
  // { "fr": "Merci ! ...", "ar-TN": "..." }. Empty = the platform's own text.
  messages: z.partialRecord(z.enum(LANGUAGES), z.string().trim().max(1000, 'At most 1000 characters.')).default({}),
  autoResumeHours: z.int().min(1).max(168).nullable(),
}).strict();

async function checkAccount(businessId, accountId) {
  if (!accountId) return null;
  const account = await accountsRepo.findForBusiness(businessId, accountId);
  if (!account) throw errors.notFound('WhatsApp number');
  return account;
}

async function pageDto(business, accountId) {
  const scoped = await settingsFor(business.id, accountId ?? null);
  const dto = {
    scope: { accountId: accountId ?? null, usesShared: Boolean(accountId) && scoped.usesShared, hasOwn: scoped.hasOwn },
    settings: scoped.settings,
    // What is sent when no text is written for a language.
    defaults: Object.fromEntries(LANGUAGES.map((l) => [l, botText('handoffConfirm', l)])),
  };
  if (!accountId) {
    const [accounts, rows] = await Promise.all([accountsRepo.listForBusiness(business.id), repo.listSettings(business.id)]);
    dto.numbers = accounts.map((a) => {
      const own = rows.find((r) => r.whatsapp_account_id === a.id);
      return {
        accountId: a.id, label: a.label, phoneNumber: a.phone_number ?? null, usesShared: !own,
        autoResumeHours: toSettingsDto(own ?? rows.find((r) => !r.whatsapp_account_id)).autoResumeHours,
      };
    });
  }
  return dto;
}

export function handoffSettingsRouter() {
  const router = Router({ mergeParams: true });
  const manage = requireRole('owner', 'admin');

  router.get('/', validate({ query: scopeQuery }), async (req, res) => {
    await checkAccount(req.business.id, req.validatedQuery.accountId);
    res.json(await pageDto(req.business, req.validatedQuery.accountId));
  });

  router.put('/', manage, validate({ query: scopeQuery, body: putSettingsBody }), async (req, res) => {
    const { accountId } = req.validatedQuery;
    await checkAccount(req.business.id, accountId);
    const messages = Object.fromEntries(Object.entries(req.body.messages).filter(([, text]) => text));
    await transaction(async (trx) => {
      await repo.saveSettings(req.business.id, accountId ?? null, { ...req.body, messages }, { trx });
      await audit.record({
        businessId: req.business.id, actorUserId: req.user.id, action: 'handoff.settings_updated',
        targetType: accountId ? 'whatsapp_account' : 'business', targetId: accountId ?? req.business.id,
        changes: { sendMessage: req.body.sendMessage, autoResumeHours: req.body.autoResumeHours, languages: Object.keys(messages) }, req,
      }, { trx });
    });
    res.json(await pageDto(req.business, accountId));
  });

  router.post('/own', manage, validate({ query: ownQuery }), async (req, res) => {
    const { accountId } = req.validatedQuery;
    await checkAccount(req.business.id, accountId);
    const current = await settingsFor(req.business.id, accountId);
    if (!current.hasOwn) {
      await transaction(async (trx) => {
        await repo.saveSettings(req.business.id, accountId, current.settings, { trx });
        await audit.record({
          businessId: req.business.id, actorUserId: req.user.id, action: 'handoff.own_settings_created',
          targetType: 'whatsapp_account', targetId: accountId, req,
        }, { trx });
      });
    }
    res.status(201).json(await pageDto(req.business, accountId));
  });

  router.delete('/own', manage, validate({ query: ownQuery }), async (req, res) => {
    const { accountId } = req.validatedQuery;
    await checkAccount(req.business.id, accountId);
    await transaction(async (trx) => {
      await repo.deleteOwnSettings(req.business.id, accountId, { trx });
      await audit.record({
        businessId: req.business.id, actorUserId: req.user.id, action: 'handoff.own_settings_removed',
        targetType: 'whatsapp_account', targetId: accountId, req,
      }, { trx });
    });
    res.json(await pageDto(req.business, accountId));
  });

  return router;
}

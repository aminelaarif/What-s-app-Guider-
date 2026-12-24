// /api/v1/businesses/:businessId/flood-settings (spam protection)
//
// How many messages one customer may send before the bot goes quiet in their
// chat, per WhatsApp number. Every number follows the shared settings ("All
// numbers") unless it has its own. ?accountId=<id> picks a number.
//
//   GET    /                 settings for the scope (+ every number's in the "All numbers" view)
//   GET    /spammers         customers marked as spammers (one number, or all)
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
import * as repo from './flood.repository.js';
import { settingsFor, toSettingsDto } from './flood.service.js';

const scopeQuery = z.object({ accountId: z.uuid({ error: 'Invalid account id' }).optional() });
const ownQuery = z.object({ accountId: z.uuid({ error: 'Invalid account id' }) });

export const putSettingsBody = z.object({
  enabled: z.boolean(),
  maxPerMinute: z.int().min(3).max(100),
  maxPerHour: z.int().min(10).max(1000),
  pauseMinutes: z.int().min(1).max(1440),
  sendNotice: z.boolean(),
  // { "fr": "...", "ar-TN": "..." }. Empty = the platform's own text.
  messages: z.partialRecord(z.enum(LANGUAGES), z.string().trim().max(1000, 'At most 1000 characters.')).default({}),
  numberMaxPerMinute: z.int().min(10).max(1000),
}).strict().refine((b) => b.maxPerHour >= b.maxPerMinute, {
  path: ['maxPerHour'], message: 'The hourly limit must be at least the limit per minute.',
});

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
    defaults: Object.fromEntries(LANGUAGES.map((l) => [l, botText('floodPaused', l)])),
  };
  if (!accountId) {
    const [accounts, rows] = await Promise.all([accountsRepo.listForBusiness(business.id), repo.listSettings(business.id)]);
    dto.numbers = accounts.map((a) => {
      const own = rows.find((r) => r.whatsapp_account_id === a.id);
      return {
        accountId: a.id, label: a.label, phoneNumber: a.phone_number ?? null, usesShared: !own,
        settings: toSettingsDto(own ?? rows.find((r) => !r.whatsapp_account_id)),
      };
    });
  }
  return dto;
}

export function floodSettingsRouter() {
  const router = Router({ mergeParams: true });
  const manage = requireRole('owner', 'admin');

  router.get('/', validate({ query: scopeQuery }), async (req, res) => {
    await checkAccount(req.business.id, req.validatedQuery.accountId);
    res.json(await pageDto(req.business, req.validatedQuery.accountId));
  });

  router.get('/spammers', validate({ query: scopeQuery }), async (req, res) => {
    const { accountId } = req.validatedQuery;
    await checkAccount(req.business.id, accountId);
    const rows = await repo.listSpammers(req.business.id, { accountId });
    res.json({
      items: rows.map((r) => ({
        customerId: r.id,
        conversationId: r.conversation_id,
        accountId: r.whatsapp_account_id,
        name: r.display_name || r.profile_name || null,
        phoneNumber: r.phone_number,
        markedAt: r.spam_at,
        source: r.spam_source,
        floodCount: r.flood_count,
        lastFloodAt: r.last_flood_at,
      })),
    });
  });

  router.put('/', manage, validate({ query: scopeQuery, body: putSettingsBody }), async (req, res) => {
    const { accountId } = req.validatedQuery;
    await checkAccount(req.business.id, accountId);
    const messages = Object.fromEntries(Object.entries(req.body.messages).filter(([, text]) => text));
    await transaction(async (trx) => {
      await repo.saveSettings(req.business.id, accountId ?? null, { ...req.body, messages }, { trx });
      await audit.record({
        businessId: req.business.id, actorUserId: req.user.id, action: 'flood.settings_updated',
        targetType: accountId ? 'whatsapp_account' : 'business', targetId: accountId ?? req.business.id,
        changes: { ...req.body, messages: undefined, languages: Object.keys(messages) }, req,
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
          businessId: req.business.id, actorUserId: req.user.id, action: 'flood.own_settings_created',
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
        businessId: req.business.id, actorUserId: req.user.id, action: 'flood.own_settings_removed',
        targetType: 'whatsapp_account', targetId: accountId, req,
      }, { trx });
    });
    res.json(await pageDto(req.business, accountId));
  });

  return router;
}

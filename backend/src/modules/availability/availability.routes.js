// /api/v1/businesses/:businessId/availability: opening hours and away messages (M9).
//
// Every number either follows the business's shared settings ("All numbers")
// or has its own. ?accountId=<id> picks a number; without it, the shared
// settings are read and edited.
//
//   GET    /                 settings + live status for the scope
//   GET    /numbers          every number's status (the "All numbers" view)
//   PUT    /hours            weekly hours + holidays          (owner/admin)
//   PUT    /away             manual away + interval + texts   (owner/admin)
//   POST   /own?accountId=   give this number its own settings (a copy of the shared ones)
//   DELETE /own?accountId=   this number follows the shared settings again
import { Router } from 'express';
import { transaction } from '../../lib/db.js';
import { errors } from '../../lib/errors.js';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import * as audit from '../audit/audit.service.js';
import * as accountsRepo from '../whatsapp/accounts.repository.js';
import { settingsFor as aiSettingsFor } from '../ai/ai.service.js';
import { botText } from '../automation/botTexts.js';
import * as repo from './availability.repository.js';
import { availabilityFor, placeholderExamples, toSettingsDto, statusFor, toStatusDto } from './availability.service.js';
import { ownScopeQuery, putAwayBody, putHoursBody, scopeQuery } from './availability.schemas.js';
import { LANGUAGES } from '../../lib/languages.js';

// The number must belong to this business (and not be removed).
async function checkAccount(businessId, accountId) {
  if (!accountId) return null;
  const account = await accountsRepo.findForBusiness(businessId, accountId);
  if (!account) throw errors.notFound('WhatsApp number');
  return account;
}

async function pageDto(business, accountId) {
  const [a, ai] = await Promise.all([availabilityFor(business, accountId), aiSettingsFor(business.id, accountId ?? null)]);
  return {
    scope: { accountId: accountId ?? null, usesShared: a.usesShared, hasOwn: a.hasOwn },
    timezone: business.timezone,
    settings: a.settings,
    status: toStatusDto(a.status),
    // Values for {{opens_at}} / {{away_until}} in the preview, per language.
    examples: placeholderExamples(business, a.status, LANGUAGES),
    // The line added under the away message when the bot keeps answering while
    // away (repliesWhenClosed), per language. null: the AI is off, nothing is added.
    assistantNote: ai.settings.enabled ? Object.fromEntries(LANGUAGES.map((l) => [l, botText('awayAssistant', l)])) : null,
  };
}

export function availabilityRouter() {
  const router = Router({ mergeParams: true });
  const manage = requireRole('owner', 'admin');

  router.get('/', validate({ query: scopeQuery }), async (req, res) => {
    const { accountId } = req.validatedQuery;
    await checkAccount(req.business.id, accountId);
    res.json(await pageDto(req.business, accountId));
  });

  router.get('/numbers', async (req, res) => {
    const [accounts, profiles] = await Promise.all([accountsRepo.listForBusiness(req.business.id), repo.listProfiles(req.business.id)]);
    const now = Date.now();
    const sharedSettings = toSettingsDto(profiles.find((p) => !p.whatsapp_account_id));
    res.json({
      timezone: req.business.timezone,
      shared: { status: toStatusDto(statusFor(req.business, sharedSettings, now)) },
      numbers: accounts.map((account) => {
        const own = profiles.find((p) => p.whatsapp_account_id === account.id);
        const settings = own ? toSettingsDto(own) : sharedSettings;
        return {
          accountId: account.id,
          label: account.label,
          phoneNumber: account.phone_number ?? null,
          usesShared: !own,
          status: toStatusDto(statusFor(req.business, settings, now)),
        };
      }),
    });
  });

  // Saves one part of the settings for the scope. A number without its own
  // settings gets them now (copied from the shared ones, then changed).
  const save = (part, write) => async (req, res) => {
    const { accountId } = req.validatedQuery;
    await checkAccount(req.business.id, accountId);
    await transaction(async (trx) => {
      const profile = await repo.ensureProfile(req.business.id, accountId, { trx });
      await write(req.business.id, profile.id, req.body, { trx });
      await audit.record({
        businessId: req.business.id,
        actorUserId: req.user.id,
        action: `availability.${part}_updated`,
        targetType: accountId ? 'whatsapp_account' : 'business',
        targetId: accountId ?? req.business.id,
        changes: part === 'hours'
          ? { hoursEnabled: req.body.hoursEnabled, ranges: req.body.weekly.length, holidays: req.body.holidays.length }
          : { manualAway: req.body.manualAway, awayIntervalMinutes: req.body.awayIntervalMinutes, repliesWhenClosed: req.body.repliesWhenClosed, messages: req.body.messages.map((m) => `${m.kind}:${m.language}:${m.isEnabled ? 'on' : 'off'}`) },
        req,
      }, { trx });
    });
    res.json(await pageDto(req.business, accountId));
  };

  router.put('/hours', manage, validate({ query: scopeQuery, body: putHoursBody }), save('hours', repo.replaceHours));
  router.put('/away', manage, validate({ query: scopeQuery, body: putAwayBody }), save('away', repo.replaceAway));

  router.post('/own', manage, validate({ query: ownScopeQuery }), async (req, res) => {
    const { accountId } = req.validatedQuery;
    await checkAccount(req.business.id, accountId);
    await transaction(async (trx) => {
      await repo.ensureProfile(req.business.id, accountId, { trx });
      await audit.record({
        businessId: req.business.id, actorUserId: req.user.id, action: 'availability.own_settings_created',
        targetType: 'whatsapp_account', targetId: accountId, req,
      }, { trx });
    });
    res.status(201).json(await pageDto(req.business, accountId));
  });

  router.delete('/own', manage, validate({ query: ownScopeQuery }), async (req, res) => {
    const { accountId } = req.validatedQuery;
    await checkAccount(req.business.id, accountId);
    await transaction(async (trx) => {
      await repo.deleteOwnProfile(req.business.id, accountId, { trx });
      await audit.record({
        businessId: req.business.id, actorUserId: req.user.id, action: 'availability.own_settings_removed',
        targetType: 'whatsapp_account', targetId: accountId, req,
      }, { trx });
    });
    res.json(await pageDto(req.business, accountId));
  });

  return router;
}

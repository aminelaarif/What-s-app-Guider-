// AI message analysis: the dashboard side.
//
//   /api/v1/businesses/:businessId/ai-settings          (per WhatsApp number, like handoff settings)
//     GET    /?accountId=      settings for the scope (+ every number's scope in the "All numbers" view)
//     PUT    /?accountId=      save them                                      (owner/admin)
//     POST   /own?accountId=   give this number its own (a copy of the shared ones)
//     DELETE /own?accountId=   this number follows the shared settings again
//   /api/v1/businesses/:businessId/automation/ai-usage?accountId=   calls in the last 24 h, fallbacks, last error (owner/admin)
//   /api/v1/businesses/:businessId/automation/test-match            "Test a message" (owner/admin)
//     POST { text, accountId?, language? } → runs n8n's decision without sending or saving anything
//   /api/v1/businesses/:businessId/conversations/:conversationId/analysis   what n8n understood (every member)
import { Router } from 'express';
import { z } from 'zod';
import { transaction } from '../../lib/db.js';
import { AppError, errors } from '../../lib/errors.js';
import { LANGUAGES } from '../../lib/languages.js';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import * as audit from '../audit/audit.service.js';
import * as accountsRepo from '../whatsapp/accounts.repository.js';
import { prisma } from '../../lib/db.js';
import { buildDecisionSettings } from '../automation/decisionSettings.js';
import { callN8n } from '../automation/delivery.worker.js';
import { SCHEMA_VERSION } from '../automation/events.service.js';
import * as repo from './ai.repository.js';
import { EXTRACT_FIELDS, settingsFor, toAnalysisDto, toSettingsDto } from './ai.service.js';

const scopeQuery = z.object({ accountId: z.uuid({ error: 'Invalid account id' }).optional() });
const ownQuery = z.object({ accountId: z.uuid({ error: 'Invalid account id' }) });
const conversationParams = z.looseObject({ conversationId: z.uuid({ error: 'Invalid conversation id' }) });

export const putSettingsBody = z.object({
  enabled: z.boolean(),
  businessDescription: z.string().trim().max(2000, 'At most 2000 characters.').default(''),
  instructions: z.string().trim().max(2000, 'At most 2000 characters.').default(''),
  minConfidence: z.number().min(0.3).max(0.95).transform((v) => Math.round(v * 100) / 100),
  handoffWhenUnsure: z.boolean(),
  extractFields: z.array(z.enum(EXTRACT_FIELDS)).max(EXTRACT_FIELDS.length).transform((list) => [...new Set(list)]),
}).strict();

export const testMessageBody = z.object({
  text: z.string().trim().min(1, 'Write a message to test.').max(1000),
  accountId: z.uuid({ error: 'Invalid account id' }).nullish().transform((v) => v ?? null),
  language: z.enum(LANGUAGES).nullish().transform((v) => v ?? null),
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
    extractFields: EXTRACT_FIELDS,
  };
  if (!accountId) {
    const [accounts, rows] = await Promise.all([accountsRepo.listForBusiness(business.id), repo.listSettings(business.id)]);
    const shared = rows.find((r) => !r.whatsapp_account_id);
    dto.numbers = accounts.map((a) => {
      const own = rows.find((r) => r.whatsapp_account_id === a.id);
      return { accountId: a.id, label: a.label, phoneNumber: a.phone_number ?? null, usesShared: !own, enabled: toSettingsDto(own ?? shared).enabled };
    });
  }
  return dto;
}

export function aiSettingsRouter() {
  const router = Router({ mergeParams: true });
  const manage = requireRole('owner', 'admin');

  router.get('/', validate({ query: scopeQuery }), async (req, res) => {
    await checkAccount(req.business.id, req.validatedQuery.accountId);
    res.json(await pageDto(req.business, req.validatedQuery.accountId));
  });

  router.put('/', manage, validate({ query: scopeQuery, body: putSettingsBody }), async (req, res) => {
    const { accountId } = req.validatedQuery;
    await checkAccount(req.business.id, accountId);
    await transaction(async (trx) => {
      await repo.saveSettings(req.business.id, accountId ?? null, req.body, { trx });
      await audit.record({
        businessId: req.business.id, actorUserId: req.user.id, action: 'ai.settings_updated',
        targetType: accountId ? 'whatsapp_account' : 'business', targetId: accountId ?? req.business.id,
        changes: { enabled: req.body.enabled, minConfidence: req.body.minConfidence, handoffWhenUnsure: req.body.handoffWhenUnsure, extractFields: req.body.extractFields },
        req,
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
          businessId: req.business.id, actorUserId: req.user.id, action: 'ai.own_settings_created',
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
        businessId: req.business.id, actorUserId: req.user.id, action: 'ai.own_settings_removed',
        targetType: 'whatsapp_account', targetId: accountId, req,
      }, { trx });
    });
    res.json(await pageDto(req.business, accountId));
  });

  return router;
}

const DAY_MS = 24 * 60 * 60 * 1000;

// GET /automation/ai-usage?accountId=: the last 24 hours, per number.
export function aiUsageHandler() {
  return [
    requireRole('owner', 'admin'),
    validate({ query: scopeQuery }),
    async (req, res) => {
      const { accountId } = req.validatedQuery;
      await checkAccount(req.business.id, accountId);
      const [rows, last] = await Promise.all([
        repo.usageSince(req.business.id, new Date(Date.now() - DAY_MS), { accountId }),
        repo.lastError(req.business.id, { accountId }),
      ]);
      const perNumber = new Map();
      const totals = { ai: 0, fallback: 0, rules: 0, errors: 0, rateLimited: 0 };
      for (const r of rows) {
        const n = perNumber.get(r.whatsapp_account_id) ?? { accountId: r.whatsapp_account_id, ai: 0, fallback: 0, rules: 0, errors: 0, rateLimited: 0 };
        n[r.source] += r.total;
        n.errors += r.errors;
        n.rateLimited += r.rate_limited;
        perNumber.set(r.whatsapp_account_id, n);
        totals[r.source] += r.total;
        totals.errors += r.errors;
        totals.rateLimited += r.rate_limited;
      }
      res.json({
        accountId: accountId ?? null,
        last24h: totals,
        numbers: [...perNumber.values()],
        lastError: last ? { error: last.error, at: last.created_at, accountId: last.whatsapp_account_id } : null,
      });
    },
  ];
}

// POST /automation/test-match: "Test a message". The backend builds the same
// webhook a real message would get (the number's settings, a customer with no
// history) and n8n runs its real decision in dry-run: nothing is sent, nothing
// is saved, no counter moves. n8n answers what it understood and what it would send.
export function testMessageHandler({ callN8nFn } = {}) {
  const call = callN8nFn ?? callN8n;
  return [
    requireRole('owner', 'admin'),
    validate({ body: testMessageBody }),
    async (req, res) => {
      const { text, accountId, language } = req.body;
      const account = await checkAccount(req.business.id, accountId);
      const business = req.business;
      const customer = { id: null, display_name: null, profile_name: null, language, welcomed_at: new Date(), is_blocked: false };
      const settings = await buildDecisionSettings({ business, account, customer, conversation: { automation_state: {} } });
      const payload = {
        schema_version: SCHEMA_VERSION,
        event_type: 'message.test',
        dry_run: true,
        business: {
          id: business.id, name: business.name, timezone: business.timezone,
          default_language: business.default_language, enabled_languages: business.enabled_languages, automation_enabled: true,
        },
        whatsapp_account: account ? { id: account.id, label: account.label, provider: account.provider, phone_number: account.phone_number ?? null } : null,
        customer: { id: null, phone_number: null, name: null, language, is_new: false, is_blocked: false },
        conversation: { id: null, status: 'open', handling_mode: 'bot', assigned_member_id: null },
        message: { id: null, type: 'text', text },
        settings,
        recent_messages: [],
      };
      const result = await call('n8n.ai-test', payload);
      if (!result.ok) {
        throw new AppError(502, 'N8N_TEST_FAILED', `n8n did not answer the test (${result.error ?? `HTTP ${result.status}`}). Check that n8n is running and its workflows are imported.`);
      }
      res.json({ accountId, ...result.body });
    },
  ];
}

// GET /conversations/:conversationId/analysis: the latest analyses, newest first.
export function conversationAnalysisHandler() {
  return [
    validate({ params: conversationParams }),
    async (req, res) => {
      const conversation = await prisma.conversations.findFirst({
        where: { business_id: req.business.id, id: req.params.conversationId },
        select: { id: true },
      });
      if (!conversation) throw errors.notFound('Conversation');
      const rows = await repo.latestForConversation(req.business.id, conversation.id, { limit: 5 });
      res.json({ items: rows.map(toAnalysisDto) });
    },
  ];
}

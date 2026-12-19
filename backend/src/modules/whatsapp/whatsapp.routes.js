// /api/v1/businesses/:businessId/whatsapp
// Mounted after requireAuth + requireCsrf + requireMembership (businesses router).
import { Router } from 'express';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import { errors } from '../../lib/errors.js';
import { isProduction } from '../../config/env.js';
import { toAccountDto, toConnectionEventDto } from './whatsapp.serializers.js';
import { accountParams, createAccountBody, eventsQuery, simulateMessageBody, updateAccountBody } from './whatsapp.schemas.js';

const managers = requireRole('owner', 'admin');

export function whatsappRouter({ whatsapp }) {
  const router = Router({ mergeParams: true });
  const params = validate({ params: accountParams });

  router.get('/accounts', async (req, res) => {
    const rows = await whatsapp.list(req.business.id);
    res.json({ items: rows.map(toAccountDto) });
  });

  router.post('/accounts', managers, validate({ body: createAccountBody }), async (req, res) => {
    const account = await whatsapp.create(req.business.id, req.body, req);
    res.status(201).json({ account: toAccountDto(account) });
  });

  // Rename a number (the label people see, e.g. "Shop" or "Support").
  router.patch('/accounts/:accountId', managers, validate({ params: accountParams, body: updateAccountBody }), async (req, res) => {
    const account = await whatsapp.rename(req.business.id, req.params.accountId, req.body, req);
    res.json({ account: toAccountDto(account) });
  });

  // Remove a number: unlinks the phone and hides it. Old conversations stay.
  router.delete('/accounts/:accountId', managers, params, async (req, res) => {
    await whatsapp.remove(req.business.id, req.params.accountId, req);
    res.status(204).end();
  });

  router.post('/accounts/:accountId/connect', managers, params, async (req, res) => {
    const account = await whatsapp.connect(req.business.id, req.params.accountId, req);
    res.status(202).json({ account: toAccountDto(account) });
  });

  // After a QR expired, "Generate new QR" simply starts the client again.
  router.post('/accounts/:accountId/qr/refresh', managers, params, async (req, res) => {
    const account = await whatsapp.connect(req.business.id, req.params.accountId, req);
    res.status(202).json({ account: toAccountDto(account) });
  });

  router.get('/accounts/:accountId/qr', managers, params, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await whatsapp.getQr(req.business.id, req.params.accountId));
  });

  router.post('/accounts/:accountId/logout', managers, params, async (req, res) => {
    const account = await whatsapp.logout(req.business.id, req.params.accountId, req);
    res.status(202).json({ account: toAccountDto(account) });
  });

  // Connection history (all members can read it).
  router.get('/accounts/:accountId/events', validate({ params: accountParams, query: eventsQuery }), async (req, res) => {
    const page = await whatsapp.history(req.business.id, req.params.accountId, req.validatedQuery);
    res.json({ items: page.items.map(toConnectionEventDto), nextCursor: page.nextCursor });
  });

  // Development helper for WA_PROVIDER=fake: pretend the QR was scanned.
  router.post('/accounts/:accountId/dev/simulate-scan', managers, params, async (req, res) => {
    if (isProduction) throw errors.notFound('Route');
    await whatsapp.simulateScan(req.business.id, req.params.accountId);
    res.status(202).json({ ok: true });
  });

  // Development helper for WA_PROVIDER=fake: pretend a customer sent a message.
  router.post(
    '/accounts/:accountId/dev/simulate-message',
    managers,
    validate({ params: accountParams, body: simulateMessageBody }),
    async (req, res) => {
      if (isProduction) throw errors.notFound('Route');
      await whatsapp.simulateMessage(req.business.id, req.params.accountId, req.body);
      res.status(202).json({ ok: true });
    },
  );

  return router;
}

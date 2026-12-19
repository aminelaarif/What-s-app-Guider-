// /api/v1/businesses/:businessId/welcome-messages
// Every member can read them; owners and admins can change them.
import { Router } from 'express';
import { transaction } from '../../lib/db.js';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import * as audit from '../audit/audit.service.js';
import * as welcomeRepo from './welcome.repository.js';
import { toWelcomeDto } from './welcome.service.js';
import { putWelcomeBody } from './welcome.schemas.js';

export function welcomeRouter() {
  const router = Router({ mergeParams: true });

  router.get('/', async (req, res) => {
    const rows = await welcomeRepo.listForBusiness(req.business.id);
    res.json({ items: rows.map(toWelcomeDto) });
  });

  router.put('/', requireRole('owner', 'admin'), validate({ body: putWelcomeBody }), async (req, res) => {
    const rows = await transaction(async (trx) => {
      const saved = await welcomeRepo.replaceAll(req.business.id, req.body.items, { trx });
      await audit.record({
        businessId: req.business.id,
        actorUserId: req.user.id,
        action: 'welcome_messages.updated',
        targetType: 'business',
        targetId: req.business.id,
        changes: { languages: req.body.items.map((i) => ({ language: i.language, isEnabled: i.isEnabled })) },
        req,
      }, { trx });
      return saved;
    });
    res.json({ items: rows.map(toWelcomeDto) });
  });

  return router;
}

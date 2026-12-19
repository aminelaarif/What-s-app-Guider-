// /api/v1/businesses/:businessId/welcome-messages
// Every member can read them; owners and admins can change them.
import { Router } from 'express';
import { transaction } from '../../lib/db.js';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import * as audit from '../audit/audit.service.js';
import * as welcomeRepo from './welcome.repository.js';
import { menuLanguages, toWelcomeDto } from './welcome.service.js';
import { languageMenuText } from '../automation/botTexts.js';
import { putWelcomeBody } from './welcome.schemas.js';

// What the page shows: the texts, the "ask for the language first" switch,
// and the language list exactly as a new customer would get it (or null when
// fewer than 2 languages have a welcome, so no list is sent).
function toPageDto(business, rows) {
  const options = menuLanguages(business, rows);
  return {
    items: rows.map(toWelcomeDto),
    askLanguage: business.welcome_ask_language,
    languageMenuPreview: options.length >= 2 ? languageMenuText(options, { businessName: business.name }) : null,
  };
}

export function welcomeRouter() {
  const router = Router({ mergeParams: true });

  router.get('/', async (req, res) => {
    const rows = await welcomeRepo.listForBusiness(req.business.id);
    res.json(toPageDto(req.business, rows));
  });

  router.put('/', requireRole('owner', 'admin'), validate({ body: putWelcomeBody }), async (req, res) => {
    const { items, askLanguage } = req.body;
    const { rows, business } = await transaction(async (trx) => {
      const saved = await welcomeRepo.replaceAll(req.business.id, items, { trx });
      const updated = askLanguage === undefined
        ? req.business
        : await trx.businesses.update({ where: { id: req.business.id }, data: { welcome_ask_language: askLanguage, updated_at: new Date() } });
      await audit.record({
        businessId: req.business.id,
        actorUserId: req.user.id,
        action: 'welcome_messages.updated',
        targetType: 'business',
        targetId: req.business.id,
        changes: { languages: items.map((i) => ({ language: i.language, isEnabled: i.isEnabled })), askLanguage },
        req,
      }, { trx });
      return { rows: saved, business: updated };
    });
    res.json(toPageDto(business, rows));
  });

  return router;
}

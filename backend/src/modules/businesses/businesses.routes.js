// /api/v1/businesses
//
// Order of checks on tenant routes:
//   requireAuth → requireCsrf → requireMembership → requireRole → validate → controller
import { Router } from 'express';
import { requireAuth } from '../../middleware/requireAuth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { requireMembership } from '../../middleware/requireMembership.js';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './businesses.controller.js';
import { createBusinessBody, updateBusinessBody } from './businesses.schemas.js';
import { whatsappRouter } from '../whatsapp/whatsapp.routes.js';
import { streamHandler } from '../realtime/stream.controller.js';
import { getOverview } from './overview.controller.js';
import { overviewQuery } from '../messaging/conversations.schemas.js';
import { conversationsRouter } from '../messaging/conversations.routes.js';
import { automationRouter } from '../automation/automation.routes.js';
import { welcomeRouter } from '../welcome/welcome.routes.js';
import { availabilityRouter } from '../availability/availability.routes.js';
import { itemsRouter } from '../replies/replies.routes.js';
import { aiSettingsRouter, aiUsageHandler, conversationAnalysisHandler, testMessageHandler } from '../ai/ai.routes.js';
import { handoffSettingsRouter } from '../handoff/handoff.routes.js';
import { floodSettingsRouter } from '../flood/flood.routes.js';
import { orderSettingsRouter, ordersRouter } from '../orders/orders.routes.js';
import { chatMenuRouter } from '../menus/menus.routes.js';
import { customersRouter } from '../customers/customers.routes.js';
import { membersRouter } from './members.routes.js';

export function businessesRouter({ limiters, whatsapp, broker, conversations, outbound, handoff, flood, orders, customers, automation }) {
  const router = Router();
  router.use(requireAuth, limiters.api, requireCsrf);

  router.get('/', controller.list);
  router.post('/', validate({ body: createBusinessBody }), controller.create);

  router.get('/:businessId', requireMembership, controller.get);
  router.patch(
    '/:businessId',
    requireMembership,
    requireRole('owner', 'admin'),
    validate({ body: updateBusinessBody }),
    controller.update,
  );

  router.get('/:businessId/overview', requireMembership, validate({ query: overviewQuery }), getOverview);
  router.get('/:businessId/stream', requireMembership, streamHandler(broker));
  router.use('/:businessId/whatsapp', requireMembership, whatsappRouter({ whatsapp }));
  router.get('/:businessId/conversations/:conversationId/analysis', requireMembership, ...conversationAnalysisHandler());
  router.use('/:businessId/conversations', requireMembership, conversationsRouter({ conversations, outbound, handoff, flood, limiters }));
  // AI: "Test a message" (runs n8n's decision in dry-run) and AI usage.
  router.post('/:businessId/automation/test-match', requireMembership, ...testMessageHandler({ callN8nFn: automation?.callN8nFn }));
  router.get('/:businessId/automation/ai-usage', requireMembership, ...aiUsageHandler());
  router.use('/:businessId/automation', requireMembership, automationRouter(automation));
  router.use('/:businessId/welcome-messages', requireMembership, welcomeRouter());
  router.use('/:businessId/availability', requireMembership, availabilityRouter());
  router.use('/:businessId/faqs', requireMembership, itemsRouter('faq'));
  router.use('/:businessId/keyword-rules', requireMembership, itemsRouter('keyword'));
  // M12
  router.use('/:businessId/handoff-settings', requireMembership, handoffSettingsRouter());
  router.use('/:businessId/flood-settings', requireMembership, floodSettingsRouter());
  router.use('/:businessId/orders', requireMembership, ordersRouter({ orders }));
  router.use('/:businessId/order-settings', requireMembership, orderSettingsRouter());
  router.use('/:businessId/chat-menu', requireMembership, chatMenuRouter());
  router.use('/:businessId/customers', requireMembership, customersRouter({ customers }));
  router.use('/:businessId/ai-settings', requireMembership, aiSettingsRouter());
  router.use('/:businessId/members', requireMembership, membersRouter({ broker }));

  return router;
}

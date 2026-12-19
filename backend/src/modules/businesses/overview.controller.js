// GET /api/v1/businesses/:businessId/overview
// A few numbers for the Overview page. Any member can see them.
// ?accountId=... limits them to one WhatsApp number.
import * as customersRepo from '../messaging/customers.repository.js';
import * as conversationsRepo from '../messaging/conversations.repository.js';

export async function getOverview(req, res) {
  const businessId = req.business.id;
  const { accountId } = req.validatedQuery;
  const [customers, conversations] = await Promise.all([
    customersRepo.countForBusiness(businessId, { accountId }),
    conversationsRepo.overviewCounts(businessId, { accountId }),
  ]);
  res.json({ customers, ...conversations });
}

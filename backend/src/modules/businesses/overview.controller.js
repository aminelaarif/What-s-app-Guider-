// GET /api/v1/businesses/:businessId/overview
// A few numbers for the Overview page. Any member can see them.
import * as customersRepo from '../messaging/customers.repository.js';
import * as conversationsRepo from '../messaging/conversations.repository.js';

export async function getOverview(req, res) {
  const businessId = req.business.id;
  const [customers, conversations] = await Promise.all([
    customersRepo.countForBusiness(businessId),
    conversationsRepo.overviewCounts(businessId),
  ]);
  res.json({ customers, ...conversations });
}

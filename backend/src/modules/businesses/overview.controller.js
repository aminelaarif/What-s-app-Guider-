// GET /api/v1/businesses/:businessId/overview
// A few numbers for the Overview page. Any member can see them.
// ?accountId=... limits them to one WhatsApp number. byNumber always lists
// every number's open/unread counts, so the number picker can show badges.
import * as customersRepo from '../messaging/customers.repository.js';
import * as conversationsRepo from '../messaging/conversations.repository.js';

export async function getOverview(req, res) {
  const businessId = req.business.id;
  const { accountId } = req.validatedQuery;
  const [customers, conversations, byNumber] = await Promise.all([
    customersRepo.countForBusiness(businessId, { accountId }),
    conversationsRepo.overviewCounts(businessId, { accountId }),
    conversationsRepo.countsByNumber(businessId),
  ]);
  res.json({ customers, ...conversations, byNumber });
}

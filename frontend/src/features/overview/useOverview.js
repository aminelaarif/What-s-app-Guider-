// The numbers on the Overview page. Kept fresh by the live stream
// (useBusinessStream invalidates this query when a conversation changes).
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/apiClient.js';

// Invalidating overviewKey(businessId) refreshes every number's counts too.
export const overviewKey = (businessId, accountId) => (accountId === undefined ? ['overview', businessId] : ['overview', businessId, accountId]);

// accountId: only one WhatsApp number's counts (null: the whole business).
export function useOverview(businessId, { enabled = true, accountId = null } = {}) {
  return useQuery({
    enabled: Boolean(businessId) && enabled,
    queryKey: overviewKey(businessId, accountId),
    queryFn: () => api(`/businesses/${businessId}/overview${accountId ? `?accountId=${accountId}` : ''}`),
    refetchInterval: 120_000, // safety net if the live stream was interrupted
  });
}

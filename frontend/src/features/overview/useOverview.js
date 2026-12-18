// The numbers on the Overview page. Kept fresh by the live stream
// (useBusinessStream invalidates this query when a conversation changes).
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/apiClient.js';

export const overviewKey = (businessId) => ['overview', businessId];

export function useOverview(businessId, { enabled = true } = {}) {
  return useQuery({
    enabled: Boolean(businessId) && enabled,
    queryKey: overviewKey(businessId),
    queryFn: () => api(`/businesses/${businessId}/overview`),
    refetchInterval: 120_000, // safety net if the live stream was interrupted
  });
}

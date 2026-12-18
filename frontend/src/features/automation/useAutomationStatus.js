// The Automation status page: is n8n up, what happened in the last 24 hours,
// and the latest errors. Owners and admins only (the API refuses agents).
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/apiClient.js';

export const automationStatusKey = (businessId) => ['automationStatus', businessId];

export function useAutomationStatus(businessId, { enabled = true } = {}) {
  return useQuery({
    enabled: Boolean(businessId) && enabled,
    queryKey: automationStatusKey(businessId),
    queryFn: () => api(`/businesses/${businessId}/automation/status`),
    refetchInterval: 30_000,
  });
}

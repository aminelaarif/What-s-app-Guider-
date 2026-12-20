// Opening hours and away messages (M9). Each WhatsApp number follows the
// business's shared settings ("All numbers") or has its own; accountId null
// means the shared settings.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/apiClient.js';

const base = (businessId) => `/businesses/${businessId}/availability`;
const withScope = (path, accountId) => (accountId ? `${path}?accountId=${encodeURIComponent(accountId)}` : path);
export const availabilityKey = (businessId, accountId) => ['availability', businessId, accountId ?? 'shared'];
const numbersKey = (businessId) => ['availability', businessId, 'numbers'];

export function useAvailability(businessId, accountId) {
  return useQuery({
    enabled: Boolean(businessId),
    queryKey: availabilityKey(businessId, accountId),
    queryFn: () => api(withScope(base(businessId), accountId)),
    refetchInterval: 60_000, // the open/closed status changes with the clock
  });
}

// Every number's status, for the "All numbers" view.
export function useAvailabilityNumbers(businessId, enabled = true) {
  return useQuery({
    enabled: Boolean(businessId) && enabled,
    queryKey: numbersKey(businessId),
    queryFn: () => api(`${base(businessId)}/numbers`),
    refetchInterval: 60_000,
  });
}

function useScopedMutation(businessId, accountId, request) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body) => request(body),
    onSuccess: (data) => {
      queryClient.setQueryData(availabilityKey(businessId, accountId), data);
      // Other scopes may show the shared settings, and the numbers list changes too.
      queryClient.invalidateQueries({
        queryKey: ['availability', businessId],
        predicate: (q) => q.queryKey[2] !== (accountId ?? 'shared'),
      });
    },
  });
}

export const useSaveHours = (businessId, accountId) =>
  useScopedMutation(businessId, accountId, (body) => api(withScope(`${base(businessId)}/hours`, accountId), { method: 'PUT', body }));

export const useSaveAway = (businessId, accountId) =>
  useScopedMutation(businessId, accountId, (body) => api(withScope(`${base(businessId)}/away`, accountId), { method: 'PUT', body }));

// Give a number its own settings (a copy of the shared ones), or send it back to the shared ones.
export const useCreateOwn = (businessId, accountId) =>
  useScopedMutation(businessId, accountId, () => api(withScope(`${base(businessId)}/own`, accountId), { method: 'POST', body: {} }));

export const useRemoveOwn = (businessId, accountId) =>
  useScopedMutation(businessId, accountId, () => api(withScope(`${base(businessId)}/own`, accountId), { method: 'DELETE' }));

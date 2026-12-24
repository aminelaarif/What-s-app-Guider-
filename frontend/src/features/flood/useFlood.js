// Spam protection settings, per WhatsApp number. accountId null = the
// shared settings ("All numbers"); a number without its own follows them.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/apiClient.js';
import { spammersKeyPrefix } from '../conversations/useConversations.js';

const base = (businessId) => `/businesses/${businessId}/flood-settings`;
const withScope = (path, accountId) => (accountId ? `${path}?accountId=${encodeURIComponent(accountId)}` : path);
export const floodKey = (businessId, accountId) => ['flood-settings', businessId, accountId ?? 'shared'];

export function useFloodSettings(businessId, accountId) {
  return useQuery({
    enabled: Boolean(businessId),
    queryKey: floodKey(businessId, accountId),
    queryFn: () => api(withScope(base(businessId), accountId)),
  });
}

function useScoped(businessId, accountId, request) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body) => request(body),
    onSuccess: (data) => {
      queryClient.setQueryData(floodKey(businessId, accountId), data);
      queryClient.invalidateQueries({
        queryKey: ['flood-settings', businessId],
        predicate: (q) => q.queryKey[2] !== (accountId ?? 'shared'),
      });
    },
  });
}

export const useSaveFlood = (businessId, accountId) =>
  useScoped(businessId, accountId, (body) => api(withScope(base(businessId), accountId), { method: 'PUT', body }));
export const useFloodOwn = (businessId, accountId) =>
  useScoped(businessId, accountId, () => api(withScope(`${base(businessId)}/own`, accountId), { method: 'POST', body: {} }));
export const useFloodShared = (businessId, accountId) =>
  useScoped(businessId, accountId, () => api(withScope(`${base(businessId)}/own`, accountId), { method: 'DELETE' }));

// Customers marked as spammers, on one number or all of them.
export function useSpammers(businessId, accountId) {
  return useQuery({
    enabled: Boolean(businessId),
    queryKey: [...spammersKeyPrefix(businessId), accountId ?? 'all'],
    queryFn: async () => (await api(withScope(`${base(businessId)}/spammers`, accountId))).items,
  });
}

// Human handoff settings (M12), per WhatsApp number. accountId null = the
// shared settings ("All numbers"); a number without its own follows them.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/apiClient.js';

const base = (businessId) => `/businesses/${businessId}/handoff-settings`;
const withScope = (path, accountId) => (accountId ? `${path}?accountId=${encodeURIComponent(accountId)}` : path);
export const handoffKey = (businessId, accountId) => ['handoff-settings', businessId, accountId ?? 'shared'];

export function useHandoffSettings(businessId, accountId) {
  return useQuery({
    enabled: Boolean(businessId),
    queryKey: handoffKey(businessId, accountId),
    queryFn: () => api(withScope(base(businessId), accountId)),
  });
}

function useScoped(businessId, accountId, request) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body) => request(body),
    onSuccess: (data) => {
      queryClient.setQueryData(handoffKey(businessId, accountId), data);
      queryClient.invalidateQueries({
        queryKey: ['handoff-settings', businessId],
        predicate: (q) => q.queryKey[2] !== (accountId ?? 'shared'),
      });
    },
  });
}

export const useSaveHandoff = (businessId, accountId) =>
  useScoped(businessId, accountId, (body) => api(withScope(base(businessId), accountId), { method: 'PUT', body }));
export const useHandoffOwn = (businessId, accountId) =>
  useScoped(businessId, accountId, () => api(withScope(`${base(businessId)}/own`, accountId), { method: 'POST', body: {} }));
export const useHandoffShared = (businessId, accountId) =>
  useScoped(businessId, accountId, () => api(withScope(`${base(businessId)}/own`, accountId), { method: 'DELETE' }));

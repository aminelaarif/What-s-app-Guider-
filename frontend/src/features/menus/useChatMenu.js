// The chat menu, per WhatsApp number. accountId null = the shared menu
// ("All numbers"); a number without its own follows it.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/apiClient.js';

const base = (businessId) => `/businesses/${businessId}/chat-menu`;
const withScope = (path, accountId) => (accountId ? `${path}?accountId=${encodeURIComponent(accountId)}` : path);
const menuKey = (businessId, accountId) => ['chat-menu', businessId, accountId ?? 'shared'];

export function useChatMenu(businessId, accountId) {
  return useQuery({
    enabled: Boolean(businessId),
    queryKey: menuKey(businessId, accountId),
    queryFn: () => api(withScope(base(businessId), accountId)),
  });
}

function useScoped(businessId, accountId, request) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body) => request(body),
    onSuccess: (data) => {
      queryClient.setQueryData(menuKey(businessId, accountId), data);
      queryClient.invalidateQueries({
        queryKey: ['chat-menu', businessId],
        predicate: (q) => q.queryKey[2] !== (accountId ?? 'shared'),
      });
    },
  });
}

export const useSaveChatMenu = (businessId, accountId) =>
  useScoped(businessId, accountId, (body) => api(withScope(base(businessId), accountId), { method: 'PUT', body }));
export const useChatMenuOwn = (businessId, accountId) =>
  useScoped(businessId, accountId, () => api(withScope(`${base(businessId)}/own`, accountId), { method: 'POST', body: {} }));
export const useChatMenuShared = (businessId, accountId) =>
  useScoped(businessId, accountId, () => api(withScope(`${base(businessId)}/own`, accountId), { method: 'DELETE' }));

// Orders: the list, confirm / reject, and the settings per WhatsApp number
// (accountId null = the shared settings, "All numbers").
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/apiClient.js';

const orders = (businessId) => `/businesses/${businessId}/orders`;
const settings = (businessId) => `/businesses/${businessId}/order-settings`;
const withScope = (path, accountId) => (accountId ? `${path}?accountId=${encodeURIComponent(accountId)}` : path);
// Every order query of a business starts with this key: the live stream refreshes them together.
export const ordersKey = (businessId) => ['orders', businessId];
const settingsKey = (businessId, accountId) => ['order-settings', businessId, accountId ?? 'shared'];

export function useOrders(businessId, { accountId, status }) {
  return useInfiniteQuery({
    queryKey: [...ordersKey(businessId), 'list', accountId ?? 'all', status],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ status });
      if (accountId) params.set('accountId', accountId);
      if (pageParam) params.set('cursor', pageParam);
      return api(`${orders(businessId)}?${params}`);
    },
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

// { all: { new, confirmed, rejected }, byNumber: { [accountId]: {...} } }
export function useOrderCounts(businessId) {
  return useQuery({
    enabled: Boolean(businessId),
    queryKey: [...ordersKey(businessId), 'counts'],
    queryFn: () => api(`${orders(businessId)}/counts`),
    refetchInterval: 120_000, // safety net if the live stream was interrupted
  });
}

// What the customer would get. status: confirmed | rejected.
export function useOrderMessage(businessId, orderId, status) {
  return useQuery({
    queryKey: ['order-message', businessId, orderId, status],
    queryFn: () => api(`${orders(businessId)}/${orderId}/message?status=${status}`),
    staleTime: 0,
  });
}

export function useDecideOrder(businessId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, status, reason }) => api(`${orders(businessId)}/${orderId}/${status === 'confirmed' ? 'confirm' : 'reject'}`, {
      method: 'POST', body: status === 'rejected' ? { reason } : {},
    }),
    // Also after an error: someone else may have decided it a moment ago.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ordersKey(businessId) }),
  });
}

// The confirmation didn't reach WhatsApp: send the same message again.
export function useResendNotice(businessId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ conversationId, messageId }) => api(`/businesses/${businessId}/conversations/${conversationId}/messages/${messageId}/retry`, { method: 'POST', body: {} }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ordersKey(businessId) }),
  });
}

// ------------------------------------------------------------ settings

export function useOrderSettings(businessId, accountId) {
  return useQuery({
    enabled: Boolean(businessId),
    queryKey: settingsKey(businessId, accountId),
    queryFn: () => api(withScope(settings(businessId), accountId)),
  });
}

function useScoped(businessId, accountId, request) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body) => request(body),
    onSuccess: (data) => {
      queryClient.setQueryData(settingsKey(businessId, accountId), data);
      queryClient.invalidateQueries({
        queryKey: ['order-settings', businessId],
        predicate: (q) => q.queryKey[2] !== (accountId ?? 'shared'),
      });
    },
  });
}

export const useSaveOrderSettings = (businessId, accountId) =>
  useScoped(businessId, accountId, (body) => api(withScope(settings(businessId), accountId), { method: 'PUT', body }));
export const useOrderSettingsOwn = (businessId, accountId) =>
  useScoped(businessId, accountId, () => api(withScope(`${settings(businessId)}/own`, accountId), { method: 'POST', body: {} }));
export const useOrderSettingsShared = (businessId, accountId) =>
  useScoped(businessId, accountId, () => api(withScope(`${settings(businessId)}/own`, accountId), { method: 'DELETE' }));

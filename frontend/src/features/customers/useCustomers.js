// Customers: the list (one WhatsApp number or all), one customer, and changes.
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/apiClient.js';

const base = (businessId) => `/businesses/${businessId}/customers`;
// Every customer query of a business starts with this key: the live stream refreshes them together.
export const customersKey = (businessId) => ['customers', businessId];
const detailKey = (businessId, customerId) => [...customersKey(businessId), 'detail', customerId];

export function useCustomers(businessId, { accountId, filter, tag, q }) {
  return useInfiniteQuery({
    queryKey: [...customersKey(businessId), 'list', accountId ?? 'all', filter, tag, q],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ filter });
      if (accountId) params.set('accountId', accountId);
      if (tag) params.set('tag', tag);
      if (q) params.set('q', q);
      if (pageParam) params.set('cursor', pageParam);
      return api(`${base(businessId)}?${params}`);
    },
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: (previous) => previous, // keep the list on screen while a search runs
  });
}

// { counts: { all: { all, blocked, spam }, byNumber: { [accountId]: {...} } }, tags: [{ tag, count }] }
export function useCustomersSummary(businessId, accountId) {
  return useQuery({
    queryKey: [...customersKey(businessId), 'summary', accountId ?? 'all'],
    queryFn: () => api(`${base(businessId)}/summary${accountId ? `?accountId=${accountId}` : ''}`),
    placeholderData: (previous) => previous,
  });
}

// { customer, conversations, orders, onOtherNumbers }
export function useCustomer(businessId, customerId) {
  return useQuery({
    queryKey: detailKey(businessId, customerId),
    queryFn: () => api(`${base(businessId)}/${customerId}`),
    retry: (count, err) => err.status !== 404 && count < 2,
  });
}

// mutate({ displayName?, language?, tags?, notes?, isBlocked?, spam? })
export function useUpdateCustomer(businessId, customerId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body) => api(`${base(businessId)}/${customerId}`, { method: 'PATCH', body }),
    onSuccess: (data) => {
      queryClient.setQueryData(detailKey(businessId, customerId), data);
      queryClient.invalidateQueries({ queryKey: customersKey(businessId), predicate: (q) => q.queryKey[2] !== 'detail' });
    },
  });
}

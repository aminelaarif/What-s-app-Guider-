// FAQs and keyword rules (M10). Both work the same way, so one set of hooks
// serves both: kind = 'faqs' | 'keyword-rules' (the URL segment).
// Each item has accountId: null = it answers on every number, or the id of
// the one number it answers on.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/apiClient.js';

const base = (businessId, kind) => `/businesses/${businessId}/${kind}`;
export const repliesKey = (businessId, kind) => ['replies', businessId, kind];

// Every item of the business (the page filters by number itself, so switching
// numbers is instant and the "All numbers" view can show everything).
export function useReplyItems(businessId, kind) {
  return useQuery({
    enabled: Boolean(businessId),
    queryKey: repliesKey(businessId, kind),
    queryFn: () => api(base(businessId, kind)),
    select: (data) => data.items,
  });
}

function useItemMutation(businessId, kind, request) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    // Conflict warnings depend on the other items, so reload the whole list.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: repliesKey(businessId, kind) }),
  });
}

// save({ id?, ...body }): creates without id, replaces with id.
export function useSaveReplyItem(businessId, kind) {
  return useItemMutation(businessId, kind, ({ id, ...body }) => (id
    ? api(`${base(businessId, kind)}/${id}`, { method: 'PUT', body })
    : api(base(businessId, kind), { method: 'POST', body })));
}

export function useToggleReplyItem(businessId, kind) {
  return useItemMutation(businessId, kind, ({ id, isEnabled }) => api(`${base(businessId, kind)}/${id}/enabled`, { method: 'PATCH', body: { isEnabled } }));
}

export function useDeleteReplyItem(businessId, kind) {
  return useItemMutation(businessId, kind, (id) => api(`${base(businessId, kind)}/${id}`, { method: 'DELETE' }));
}

// "Test a message": which rule or FAQ would answer, and why. Sends nothing.
export function useTestMatch(businessId) {
  return useMutation({
    mutationFn: ({ text, accountId, language }) => api(`/businesses/${businessId}/automation/test-match`, {
      method: 'POST',
      body: { text, accountId: accountId || null, language: language || null },
    }),
  });
}

// The team (M12): members of the business and their roles.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/apiClient.js';

export const membersKey = (businessId) => ['members', businessId];
const base = (businessId) => `/businesses/${businessId}/members`;

export function useMembers(businessId) {
  return useQuery({
    enabled: Boolean(businessId),
    queryKey: membersKey(businessId),
    queryFn: async () => (await api(base(businessId))).items,
    staleTime: 60_000,
  });
}

function useMemberMutation(businessId, request) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: membersKey(businessId) });
      queryClient.invalidateQueries({ queryKey: ['conversations', businessId] });
    },
  });
}

export const useAddMember = (businessId) =>
  useMemberMutation(businessId, (body) => api(base(businessId), { method: 'POST', body }));

export const useUpdateMember = (businessId) =>
  useMemberMutation(businessId, ({ memberId, ...body }) => api(`${base(businessId)}/${memberId}`, { method: 'PATCH', body }));

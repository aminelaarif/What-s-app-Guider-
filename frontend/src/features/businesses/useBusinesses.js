import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { api } from '../../lib/apiClient.js';
import { ME_KEY } from '../auth/useAuth.js';

export const businessKey = (id) => ['business', id];

export function useBusiness(businessId) {
  return useQuery({
    queryKey: businessKey(businessId),
    queryFn: () => api(`/businesses/${businessId}`),
    enabled: Boolean(businessId),
    retry: (count, err) => err.status !== 404 && count < 2,
  });
}

// The business in the current URL (/b/:businessId/...), with the user's role.
export function useCurrentBusiness() {
  const { businessId } = useParams();
  const query = useBusiness(businessId);
  return {
    ...query,
    businessId,
    business: query.data?.business,
    role: query.data?.role,
    canManage: ['owner', 'admin'].includes(query.data?.role),
  };
}

export function useUpdateBusiness(businessId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch) => api(`/businesses/${businessId}`, { method: 'PATCH', body: patch }),
    onSuccess: (data) => {
      queryClient.setQueryData(businessKey(businessId), data);
      queryClient.invalidateQueries({ queryKey: ME_KEY }); // the name in the switcher may have changed
    },
  });
}

export function useCreateBusiness() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input) => api('/businesses', { method: 'POST', body: input }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ME_KEY }),
  });
}

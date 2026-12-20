// Welcome messages (M8): one text per language, saved all at once.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/apiClient.js';
import { fillTemplate } from '../../lib/template.js';

export const welcomeKey = (businessId) => ['welcomeMessages', businessId];

export function useWelcomeMessages(businessId) {
  return useQuery({
    enabled: Boolean(businessId),
    queryKey: welcomeKey(businessId),
    queryFn: () => api(`/businesses/${businessId}/welcome-messages`),
  });
}

export function useSaveWelcomeMessages(businessId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ items, askLanguage }) => api(`/businesses/${businessId}/welcome-messages`, { method: 'PUT', body: { items, askLanguage } }),
    onSuccess: (data) => queryClient.setQueryData(welcomeKey(businessId), data),
  });
}

// Same rules as the backend (backend/src/modules/welcome/welcome.service.js).
export function fillPlaceholders(body, { customerName, businessName }) {
  return fillTemplate(body, { customer_name: customerName, business_name: businessName });
}

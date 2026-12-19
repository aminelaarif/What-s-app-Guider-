// Welcome messages (M8): one text per language, saved all at once.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/apiClient.js';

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

// Same rules as the backend (backend/src/modules/welcome/welcome.service.js),
// so the preview shows exactly what the customer will get.
export function fillPlaceholders(body, { customerName, businessName }) {
  const values = { customer_name: customerName?.trim() || '', business_name: businessName?.trim() || '' };
  return body
    .replace(/\{\{\s*(customer_name|business_name)\s*\}\}/g, (_m, key) => values[key])
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([,،])/g, '$1').trim())
    .join('\n')
    .trim();
}

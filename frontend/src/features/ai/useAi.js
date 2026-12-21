// AI message analysis (done in n8n with Google Gemini). The dashboard side:
//   - the AI settings, per WhatsApp number (accountId null = shared, "All numbers")
//   - how many messages the AI read in the last 24 h, and the last error
//   - "Test a message": n8n's real decision in dry run, nothing sent
//   - what the bot understood in one conversation
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/apiClient.js';

const base = (businessId) => `/businesses/${businessId}/ai-settings`;
const withScope = (path, accountId) => (accountId ? `${path}?accountId=${encodeURIComponent(accountId)}` : path);
export const aiSettingsKey = (businessId, accountId) => ['ai-settings', businessId, accountId ?? 'shared'];
export const analysisKey = (businessId, conversationId) => ['conversation-analysis', businessId, conversationId];

export function useAiSettings(businessId, accountId) {
  return useQuery({
    enabled: Boolean(businessId),
    queryKey: aiSettingsKey(businessId, accountId),
    queryFn: () => api(withScope(base(businessId), accountId)),
  });
}

function useScoped(businessId, accountId, request) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body) => request(body),
    onSuccess: (data) => {
      queryClient.setQueryData(aiSettingsKey(businessId, accountId), data);
      queryClient.invalidateQueries({
        queryKey: ['ai-settings', businessId],
        predicate: (q) => q.queryKey[2] !== (accountId ?? 'shared'),
      });
    },
  });
}

export const useSaveAiSettings = (businessId, accountId) =>
  useScoped(businessId, accountId, (body) => api(withScope(base(businessId), accountId), { method: 'PUT', body }));
export const useAiOwn = (businessId, accountId) =>
  useScoped(businessId, accountId, () => api(withScope(`${base(businessId)}/own`, accountId), { method: 'POST', body: {} }));
export const useAiShared = (businessId, accountId) =>
  useScoped(businessId, accountId, () => api(withScope(`${base(businessId)}/own`, accountId), { method: 'DELETE' }));

// Calls in the last 24 hours (AI / fallback / fixed rules), errors, Gemini limits hit.
export function useAiUsage(businessId, accountId, { enabled = true } = {}) {
  return useQuery({
    enabled: Boolean(businessId) && enabled,
    queryKey: ['ai-usage', businessId, accountId ?? 'all'],
    queryFn: () => api(withScope(`/businesses/${businessId}/automation/ai-usage`, accountId)),
    refetchInterval: 60_000,
  });
}

// "Test a message": n8n decides like for a real message, but sends and saves nothing.
export function useTestMessage(businessId) {
  return useMutation({
    mutationFn: ({ text, accountId, language }) => api(`/businesses/${businessId}/automation/test-match`, {
      method: 'POST',
      body: { text, accountId: accountId || null, language: language || null },
    }),
  });
}

// The last analyses of a conversation (newest first). Refreshed by the realtime
// "conversation updated" event, which the backend sends after each analysis.
export function useConversationAnalysis(businessId, conversationId) {
  return useQuery({
    enabled: Boolean(businessId && conversationId),
    queryKey: analysisKey(businessId, conversationId),
    queryFn: () => api(`/businesses/${businessId}/conversations/${conversationId}/analysis`),
  });
}

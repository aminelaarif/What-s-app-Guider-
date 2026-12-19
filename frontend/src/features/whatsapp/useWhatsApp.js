// Data hooks for the WhatsApp Connections page.
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/apiClient.js';

export const accountsKey = (businessId) => ['wa-accounts', businessId];
export const qrKey = (accountId) => ['wa-qr', accountId];
export const historyKey = (accountId) => ['wa-history', accountId];

const base = (businessId) => `/businesses/${businessId}/whatsapp/accounts`;

export function useWhatsAppAccounts(businessId) {
  return useQuery({
    queryKey: accountsKey(businessId),
    queryFn: async () => (await api(base(businessId))).items,
    // Live updates arrive over the stream; this is only a safety net.
    refetchInterval: 60_000,
  });
}

// The latest QR for an account. Normally filled by the live stream; if the page
// was opened mid-scan, fetch it once from the API.
export function useQr(businessId, accountId, enabled) {
  return useQuery({
    queryKey: qrKey(accountId),
    queryFn: async () => {
      try {
        return await api(`${base(businessId)}/${accountId}/qr`);
      } catch (err) {
        if (err.status === 404) return null;
        throw err;
      }
    },
    enabled: Boolean(enabled && accountId),
    staleTime: Infinity,
    retry: false,
  });
}

// Replace one account in the cached list (used by mutations and the live stream).
export function upsertAccount(queryClient, businessId, account) {
  queryClient.setQueryData(accountsKey(businessId), (list = []) => {
    const exists = list.some((a) => a.id === account.id);
    return exists ? list.map((a) => (a.id === account.id ? account : a)) : [...list, account];
  });
}

function useAccountAction(businessId, path) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (accountId) => api(`${base(businessId)}/${accountId}/${path}`, { method: 'POST', body: {} }),
    onSuccess: (data) => data?.account && upsertAccount(queryClient, businessId, data.account),
  });
}

export const useConnect = (businessId) => useAccountAction(businessId, 'connect');
export const useRefreshQr = (businessId) => useAccountAction(businessId, 'qr/refresh');
export const useLogoutWhatsApp = (businessId) => useAccountAction(businessId, 'logout');
export const useSimulateScan = (businessId) => useAccountAction(businessId, 'dev/simulate-scan');

// Test mode only: a pretend customer message, picked from a few samples.
const SAMPLE_MESSAGES = [
  { from: '+21655123456', profileName: 'Sami', body: 'Aslema, 9adeh soum terrain?' },
  { from: '+21622987654', profileName: 'Lina', body: 'Bonjour, vous êtes ouverts demain ?' },
  { from: '+21698111222', profileName: 'Youssef', body: 'السلام عليكم، نحب نحجز ملعب' },
];
export function useSimulateMessage(businessId) {
  return useMutation({
    mutationFn: ({ accountId, index }) =>
      api(`${base(businessId)}/${accountId}/dev/simulate-message`, {
        method: 'POST',
        body: SAMPLE_MESSAGES[index % SAMPLE_MESSAGES.length],
      }),
  });
}

// Take one account out of the cached list (after it was removed).
export function removeAccountFromCache(queryClient, businessId, accountId) {
  queryClient.setQueryData(accountsKey(businessId), (list = []) => list.filter((a) => a.id !== accountId));
  queryClient.removeQueries({ queryKey: qrKey(accountId) });
  queryClient.removeQueries({ queryKey: historyKey(accountId) });
}

// Give a number a new name, e.g. "Shop" or "Support".
export function useRenameAccount(businessId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ accountId, label }) => api(`${base(businessId)}/${accountId}`, { method: 'PATCH', body: { label } }),
    onSuccess: (data) => upsertAccount(queryClient, businessId, data.account),
  });
}

// Remove a number: unlinks the phone and hides it. Old conversations stay.
export function useRemoveAccount(businessId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (accountId) => api(`${base(businessId)}/${accountId}`, { method: 'DELETE' }),
    onSuccess: (_data, accountId) => removeAccountFromCache(queryClient, businessId, accountId),
  });
}

// Add a number: create the account (with an optional name), then connect it
// so its QR code shows right away.
export function useCreateAndConnect(businessId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ label } = {}) => {
      const { account } = await api(base(businessId), { method: 'POST', body: label ? { label } : {} });
      return api(`${base(businessId)}/${account.id}/connect`, { method: 'POST', body: {} });
    },
    onSuccess: (data) => upsertAccount(queryClient, businessId, data.account),
  });
}

// Connection history, newest first, loaded page by page.
export function useConnectionHistory(businessId, accountId) {
  return useInfiniteQuery({
    queryKey: historyKey(accountId),
    queryFn: ({ pageParam }) =>
      api(`${base(businessId)}/${accountId}/events?limit=15${pageParam ? `&cursor=${pageParam}` : ''}`),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor,
  });
}

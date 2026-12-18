// Auth state lives in one TanStack Query cache entry: ['me'].
//   data = { user, memberships, csrfToken }  → logged in
//   data = null                              → logged out
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, setCsrfToken } from '../../lib/apiClient.js';
import i18n, { hasSavedLanguage } from '../../i18n/index.js';

export const ME_KEY = ['me'];

async function fetchMe() {
  try {
    return await api('/auth/me');
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return null;
    throw err;
  }
}

// Call after any response that returns the "me" shape (login, register, me).
function storeMe(queryClient, me, { applyLanguage = false } = {}) {
  setCsrfToken(me?.csrfToken ?? null);
  queryClient.setQueryData(ME_KEY, me);
  if (applyLanguage && me?.user?.preferredLanguage) i18n.changeLanguage(me.user.preferredLanguage);
}

export function useMe() {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ME_KEY,
    queryFn: async () => {
      const me = await fetchMe();
      setCsrfToken(me?.csrfToken ?? null);
      // First visit on this browser: start in the user's saved language.
      if (me && !hasSavedLanguage()) storeMe(queryClient, me, { applyLanguage: true });
      return me;
    },
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
}

export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (credentials) => api('/auth/login', { method: 'POST', body: credentials }),
    onSuccess: (me) => storeMe(queryClient, me, { applyLanguage: true }),
  });
}

export function useRegister() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input) => api('/auth/register', { method: 'POST', body: input }),
    onSuccess: (me) => storeMe(queryClient, me),
  });
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api('/auth/logout', { method: 'POST', body: {} }),
    onSettled: () => {
      setCsrfToken(null);
      queryClient.clear(); // forget every cached business, conversation...
      queryClient.setQueryData(ME_KEY, null);
    },
  });
}

export function useUpdateMe() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch) => api('/auth/me', { method: 'PATCH', body: patch }),
    onSuccess: (me) => storeMe(queryClient, me),
  });
}

export function useChangePassword() {
  return useMutation({
    mutationFn: (input) => api('/auth/password', { method: 'POST', body: input }),
  });
}

// Data hooks for the inbox. Lists and threads are loaded page by page
// (cursor pagination); live updates from the stream patch these caches
// (see applyStreamEvent below, called by useBusinessStream).
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/apiClient.js';

export const listKeyPrefix = (businessId) => ['conversations', businessId];
export const listKey = (businessId, filters) => ['conversations', businessId, filters];
export const spammersKeyPrefix = (businessId) => ['spammers', businessId];
export const conversationKey = (conversationId) => ['conversation', conversationId];
export const threadKey = (conversationId) => ['thread', conversationId];

const base = (businessId) => `/businesses/${businessId}/conversations`;

export function useConversationList(businessId, filters) {
  return useInfiniteQuery({
    queryKey: listKey(businessId, filters),
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ status: filters.status, limit: '30' });
      if (filters.accountId) params.set('accountId', filters.accountId);
      if (filters.unread) params.set('unread', 'true');
      if (filters.q) params.set('q', filters.q);
      // M12: who answers / who has it.
      if (filters.mode) params.set('mode', filters.mode);
      if (filters.spam) params.set('spam', 'true');
      if (filters.assigned) params.set('assigned', filters.assigned);
      if (pageParam) params.set('cursor', pageParam);
      return api(`${base(businessId)}?${params}`);
    },
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: (previous) => previous, // keep the list on screen while a search runs
    refetchInterval: 120_000, // safety net if the live stream was interrupted
  });
}

export function useConversation(businessId, conversationId) {
  return useQuery({
    queryKey: conversationKey(conversationId),
    queryFn: async () => (await api(`${base(businessId)}/${conversationId}`)).conversation,
    enabled: Boolean(conversationId),
    retry: (count, err) => err.status !== 404 && count < 2,
  });
}

// Newest first: page 0 holds the latest messages; older ones load on scroll up.
export function useThread(businessId, conversationId) {
  return useInfiniteQuery({
    queryKey: threadKey(conversationId),
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '50' });
      if (pageParam) params.set('cursor', pageParam);
      return api(`${base(businessId)}/${conversationId}/messages?${params}`);
    },
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: Boolean(conversationId),
  });
}

// ------------------------------------------------------------------ helpers

function mapThread(queryClient, conversationId, fn) {
  queryClient.setQueryData(threadKey(conversationId), (data) => {
    if (!data) return data;
    return { ...data, pages: data.pages.map((p) => ({ ...p, items: fn(p.items) })) };
  });
}

// Adds a message at the newest end of a cached thread (once).
function addToThread(queryClient, message, { replaceId } = {}) {
  queryClient.setQueryData(threadKey(message.conversationId), (data) => {
    if (!data) return data;
    const all = data.pages.flatMap((p) => p.items);
    if (all.some((m) => m.id === message.id)) {
      // Already there (the stream was faster): just drop the optimistic copy.
      return { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.filter((m) => m.id !== replaceId) })) };
    }
    const [first, ...rest] = data.pages;
    const items = replaceId && first.items.some((m) => m.id === replaceId)
      ? first.items.map((m) => (m.id === replaceId ? message : m))
      : [message, ...first.items];
    return { ...data, pages: [{ ...first, items }, ...rest] };
  });
}

// Live updates from the stream (useBusinessStream).
export function applyStreamEvent(queryClient, businessId, name, data) {
  switch (name) {
    case 'conversation.updated':
      queryClient.setQueryData(conversationKey(data.id), data);
      queryClient.invalidateQueries({ queryKey: listKeyPrefix(businessId) });
      queryClient.invalidateQueries({ queryKey: spammersKeyPrefix(businessId) });
      queryClient.invalidateQueries({ queryKey: historyKey(data.id) });
      break;
    case 'message.created':
      addToThread(queryClient, data);
      break;
    case 'message.updated':
      mapThread(queryClient, data.conversationId, (items) => items.map((m) => (m.id === data.id ? data : m)));
      break;
    case 'message.removed':
      queryClient.getQueriesData({ queryKey: ['thread'] }).forEach(([key]) =>
        mapThread(queryClient, key[1], (items) => items.filter((m) => m.id !== data.id)));
      break;
    default:
  }
}

// ---------------------------------------------------------------- mutations

export function useSendReply(businessId, conversationId) {
  const queryClient = useQueryClient();
  return useMutation({
    // A new key per message: if the request is retried, the server sends it once.
    mutationFn: ({ body, key }) =>
      api(`${base(businessId)}/${conversationId}/messages`, { method: 'POST', body: { body }, headers: { 'Idempotency-Key': key } }),
    onMutate: ({ body, key }) => {
      // Show the reply straight away with a clock icon.
      addToThread(queryClient, {
        id: `pending-${key}`,
        conversationId,
        direction: 'outbound',
        senderType: 'agent',
        senderName: null,
        type: 'text',
        body,
        media: null,
        status: 'queued',
        error: null,
        timestamp: new Date().toISOString(),
        pending: true,
      });
    },
    onSuccess: (data, { key }) => addToThread(queryClient, data.message, { replaceId: `pending-${key}` }),
    onError: (_err, { key }) => mapThread(queryClient, conversationId, (items) => items.filter((m) => m.id !== `pending-${key}`)),
  });
}

export function useRetryMessage(businessId, conversationId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (messageId) => api(`${base(businessId)}/${conversationId}/messages/${messageId}/retry`, { method: 'POST', body: {} }),
    onSuccess: (data) => mapThread(queryClient, conversationId, (items) => items.map((m) => (m.id === data.message.id ? data.message : m))),
  });
}

export function useMarkRead(businessId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (conversationId) => api(`${base(businessId)}/${conversationId}/read`, { method: 'POST', body: {} }),
    onSuccess: (data) => queryClient.setQueryData(conversationKey(data.conversation.id), data.conversation),
  });
}

export function useSetStatus(businessId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ conversationId, status }) => api(`${base(businessId)}/${conversationId}`, { method: 'PATCH', body: { status } }),
    onSuccess: (data) => {
      queryClient.setQueryData(conversationKey(data.conversation.id), data.conversation);
      queryClient.invalidateQueries({ queryKey: listKeyPrefix(businessId) });
      queryClient.invalidateQueries({ queryKey: spammersKeyPrefix(businessId) });
    },
  });
}

// ------------------------------------------------------------ M12 handoff

export const historyKey = (conversationId) => ['conversation-history', conversationId];

// Take over / hand back to the bot / assign: all answer with the updated conversation.
function useConversationAction(businessId, path, toBody = (v) => v ?? {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ conversationId, ...vars }) => api(`${base(businessId)}/${conversationId}/${path}`, { method: 'POST', body: toBody(vars) }),
    onSuccess: (data) => {
      queryClient.setQueryData(conversationKey(data.conversation.id), data.conversation);
      queryClient.invalidateQueries({ queryKey: listKeyPrefix(businessId) });
      queryClient.invalidateQueries({ queryKey: spammersKeyPrefix(businessId) });
      queryClient.invalidateQueries({ queryKey: historyKey(data.conversation.id) });
    },
  });
}

export const useTakeOver = (businessId) => useConversationAction(businessId, 'handoff');
export const useResumeBot = (businessId) => useConversationAction(businessId, 'resume-automation', () => ({}));
export const useUnpauseBot = (businessId) => useConversationAction(businessId, 'unpause-bot', () => ({}));
// spam: true = mark as a spammer, false = remove the mark.
export const useMarkSpam = (businessId) => useConversationAction(businessId, 'spam', ({ spam }) => ({ spam }));
export const useAssign = (businessId) => useConversationAction(businessId, 'assign', ({ memberId }) => ({ memberId }));

export function useConversationHistory(businessId, conversationId, enabled) {
  return useQuery({
    queryKey: historyKey(conversationId),
    queryFn: async () => (await api(`${base(businessId)}/${conversationId}/history`)).items,
    enabled: Boolean(conversationId) && enabled,
  });
}

export const mediaUrl = (businessId, message) =>
  `/api/v1${base(businessId)}/${message.conversationId}/messages/${message.id}/media`;

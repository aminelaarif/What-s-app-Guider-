// Opens one live connection (Server-Sent Events) per open business and feeds
// updates straight into the TanStack Query cache, so every page re-renders by itself.
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { historyKey, qrKey, removeAccountFromCache, upsertAccount } from '../whatsapp/useWhatsApp.js';
import { overviewKey } from '../overview/useOverview.js';
import { applyStreamEvent } from '../conversations/useConversations.js';
import { ordersKey } from '../orders/useOrders.js';
import { customersKey } from '../customers/useCustomers.js';
import { analysisKey } from '../ai/useAi.js';

export function useBusinessStream(businessId) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!businessId) return undefined;
    // EventSource sends the session cookie and reconnects automatically.
    const source = new EventSource(`/api/v1/businesses/${businessId}/stream`);

    const on = (name, handler) =>
      source.addEventListener(name, (e) => {
        try {
          handler(JSON.parse(e.data));
        } catch {
          // ignore malformed events
        }
      });

    on('whatsapp.status', (account) => {
      const previous = queryClient.getQueryData(['wa-accounts', businessId])?.find((a) => a.id === account.id);
      upsertAccount(queryClient, businessId, account);
      // A real status change adds a history entry (heartbeats don't).
      if (previous?.status !== account.status) queryClient.invalidateQueries({ queryKey: historyKey(account.id) });
      if (account.status !== 'QR_PENDING') queryClient.setQueryData(qrKey(account.id), null);
    });
    // A number was removed (maybe by someone else, in another tab).
    on('whatsapp.removed', ({ id }) => removeAccountFromCache(queryClient, businessId, id));
    on('whatsapp.qr', (qr) => queryClient.setQueryData(qrKey(qr.accountId), qr));
    // A message arrived (or was typed on the business phone): counters changed.
    // Also sent after n8n reported what it understood (the thread's AI panel).
    on('conversation.updated', (conversation) => {
      queryClient.invalidateQueries({ queryKey: overviewKey(businessId) });
      queryClient.invalidateQueries({ queryKey: customersKey(businessId) }); // last contact, new customers, blocked
      if (conversation?.id) queryClient.invalidateQueries({ queryKey: analysisKey(businessId, conversation.id) });
      applyStreamEvent(queryClient, businessId, 'conversation.updated', conversation);
    });
    // The inbox (M6): new messages, ticks, and removed duplicates.
    for (const name of ['message.created', 'message.updated', 'message.removed']) {
      on(name, (data) => {
        applyStreamEvent(queryClient, businessId, name, data);
        // The message about an order was sent, or failed.
        if (data.automationSource === 'order') queryClient.invalidateQueries({ queryKey: ordersKey(businessId) });
      });
    }
    // The team changed a customer (maybe someone else, in another tab).
    on('customer.updated', () => queryClient.invalidateQueries({ queryKey: customersKey(businessId) }));
    // A new order, more details for one, or a decision (maybe by someone else).
    on('order.updated', () => queryClient.invalidateQueries({ queryKey: ordersKey(businessId) }));

    return () => source.close();
  }, [businessId, queryClient]);
}

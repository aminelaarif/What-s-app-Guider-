// Opens one live connection (Server-Sent Events) per open business and feeds
// updates straight into the TanStack Query cache, so every page re-renders by itself.
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { historyKey, qrKey, upsertAccount } from '../whatsapp/useWhatsApp.js';
import { overviewKey } from '../overview/useOverview.js';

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
    on('whatsapp.qr', (qr) => queryClient.setQueryData(qrKey(qr.accountId), qr));
    // A message arrived (or was typed on the business phone): counters changed.
    // The inbox (M6) will also use message.created to show the message itself.
    on('conversation.updated', () => queryClient.invalidateQueries({ queryKey: overviewKey(businessId) }));

    return () => source.close();
  }, [businessId, queryClient]);
}

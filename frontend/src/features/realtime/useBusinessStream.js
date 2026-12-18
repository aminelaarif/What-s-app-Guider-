// Opens one live connection (Server-Sent Events) per open business and feeds
// updates straight into the TanStack Query cache, so every page re-renders by itself.
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { qrKey, upsertAccount } from '../whatsapp/useWhatsApp.js';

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
      upsertAccount(queryClient, businessId, account);
      if (account.status !== 'QR_PENDING') queryClient.setQueryData(qrKey(account.id), null);
    });
    on('whatsapp.qr', (qr) => queryClient.setQueryData(qrKey(qr.accountId), qr));

    return () => source.close();
  }, [businessId, queryClient]);
}

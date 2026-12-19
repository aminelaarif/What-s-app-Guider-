// Which WhatsApp number the dashboard is showing: one number, or all of them
// (null). Each number has its own customers and conversations, and the
// number picker in the top bar switches between them. The choice is kept per
// business in this browser (localStorage), and shared by every page.
import { useCallback, useSyncExternalStore } from 'react';
import { useWhatsAppAccounts } from './useWhatsApp.js';

const listeners = new Set();
const storageKey = (businessId) => `guider.selectedNumber.${businessId}`;

function read(businessId) {
  try {
    return localStorage.getItem(storageKey(businessId));
  } catch {
    return null; // storage blocked (private mode): always "all numbers"
  }
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setSelectedNumber(businessId, accountId) {
  try {
    if (accountId) localStorage.setItem(storageKey(businessId), accountId);
    else localStorage.removeItem(storageKey(businessId));
  } catch {
    // ignore
  }
  listeners.forEach((l) => l());
}

// Returns [selectedAccountId or null, setSelected]. A number that was removed,
// or a business with only one number, means "all numbers".
export function useSelectedNumber(businessId) {
  const stored = useSyncExternalStore(subscribe, () => read(businessId));
  const { data: accounts } = useWhatsAppAccounts(businessId);
  const selected = accounts && accounts.length > 1 && accounts.some((a) => a.id === stored) ? stored : null;
  const setSelected = useCallback((accountId) => setSelectedNumber(businessId, accountId), [businessId]);
  return [selected, setSelected];
}

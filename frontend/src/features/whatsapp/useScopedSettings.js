// Loads the settings a settings page must edit, for settings that are shared
// ("All numbers") or a number's own: opening hours, away, handoff, AI.
//
// With several numbers: what the top-bar number picker says.
// With only one, there is no picker, but the number can still have its own
// settings (from when the business had more numbers). The bot uses those, so
// the page must edit those too, not the shared ones nobody follows.
import { useWhatsAppAccounts } from './useWhatsApp.js';
import { useSelectedNumber } from './useSelectedNumber.js';

// useSettings: useAvailability, useHandoffSettings or useAiSettings.
// Returns { accountId, query }. accountId null = the shared settings.
export function useScopedSettings(businessId, useSettings) {
  const accounts = useWhatsAppAccounts(businessId);
  const [selected] = useSelectedNumber(businessId);
  const only = accounts.data?.length === 1 ? accounts.data[0].id : null;
  const onlyQuery = useSettings(only ? businessId : null, only); // off without an only number

  const accountId = selected ?? (only && onlyQuery.data?.scope.hasOwn ? only : null);
  const query = useSettings(businessId, accountId);

  // Until we know which settings the bot uses, don't show any: saving would
  // change the wrong ones.
  if (!accounts.data) return { accountId: null, query: accounts };
  if (only && !onlyQuery.data) return { accountId: null, query: onlyQuery };
  return { accountId, query };
}

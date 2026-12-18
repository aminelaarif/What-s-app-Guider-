// Turns any error into a message in the current language.
import { ApiError } from './apiClient.js';

export function errorMessage(t, err) {
  if (!err) return null;
  if (err instanceof ApiError) {
    if (err.code === 'NETWORK_ERROR') return t('common.errorNetwork');
    const key = `errors.${err.code}`;
    const translated = t(key, { defaultValue: '' });
    if (translated) return translated;
    if (err.status >= 500) return t('common.errorGeneric');
    return err.message || t('common.errorGeneric');
  }
  return t('common.errorGeneric');
}

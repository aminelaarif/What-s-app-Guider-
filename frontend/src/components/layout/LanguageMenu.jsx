import { useTranslation } from 'react-i18next';
import { Check, Languages } from 'lucide-react';
import { Menu, MenuItem } from '../ui/Menu.jsx';
import { LANGUAGES } from '../../i18n/index.js';
import { useMe, useUpdateMe } from '../../features/auth/useAuth.js';

export function LanguageMenu({ compact = false }) {
  const { t, i18n } = useTranslation();
  const { data: me } = useMe();
  const updateMe = useUpdateMe();

  const choose = (lng) => {
    i18n.changeLanguage(lng);
    // Remember it on the account too, so it follows the user to other devices.
    if (me) updateMe.mutate({ preferredLanguage: lng });
  };

  return (
    <Menu
      trigger={({ toggle, open }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-label={t('languages.label')}
          className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-slate-600 hover:bg-slate-100 hover:text-slate-900"
        >
          <Languages className="size-4" aria-hidden />
          {!compact && <span className="hidden sm:inline">{t(`languages.${i18n.language}`)}</span>}
        </button>
      )}
    >
      {LANGUAGES.map((lng) => (
        <MenuItem key={lng} onClick={() => choose(lng)} active={i18n.language === lng} lang={lng}>
          <span className="flex items-center justify-between">
            {t(`languages.${lng}`)}
            {i18n.language === lng && <Check className="size-3.5 text-emerald-600" aria-hidden />}
          </span>
        </MenuItem>
      ))}
    </Menu>
  );
}

import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { LogOut, Settings } from 'lucide-react';
import { Menu, MenuItem, MenuSeparator } from '../ui/Menu.jsx';
import { useLogout, useMe } from '../../features/auth/useAuth.js';

function initials(name = '') {
  return name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '?';
}

export function UserMenu({ businessId, role }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: me } = useMe();
  const logout = useLogout();

  return (
    <Menu
      trigger={({ toggle, open }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-label={t('topbar.account')}
          className="flex size-8 items-center justify-center rounded-full bg-slate-800 text-xs font-semibold text-white hover:bg-slate-700"
        >
          {initials(me?.user.fullName)}
        </button>
      )}
    >
      <div className="px-2.5 py-2">
        <p className="truncate text-sm font-medium text-slate-900">{me?.user.fullName}</p>
        <p className="truncate text-xs text-slate-500">{me?.user.email}</p>
        {role && <p className="mt-1 text-xs text-slate-500">{t(`roles.${role}`)}</p>}
      </div>
      <MenuSeparator />
      <MenuItem icon={Settings} onClick={() => navigate(`/b/${businessId}/settings`)}>{t('nav.settings')}</MenuItem>
      <MenuItem
        icon={LogOut}
        onClick={() => logout.mutate(undefined, { onSettled: () => navigate('/login', { replace: true }) })}
      >
        {t('auth.logout')}
      </MenuItem>
    </Menu>
  );
}

// Top bar: pick which WhatsApp number to work on (inbox and overview follow).
// Only shown when the business has more than one number.
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Check, ChevronsUpDown, Layers, Settings2, Smartphone } from 'lucide-react';
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '../ui/Menu.jsx';
import { cn } from '../ui/cn.js';
import { useWhatsAppAccounts } from '../../features/whatsapp/useWhatsApp.js';
import { useSelectedNumber } from '../../features/whatsapp/useSelectedNumber.js';

function StatusDot({ status }) {
  return (
    <span
      className={cn('size-2 shrink-0 rounded-full', status === 'CONNECTED' ? 'bg-emerald-500' : 'bg-slate-300')}
      aria-hidden
    />
  );
}

export function NumberSwitcher({ businessId }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: accounts } = useWhatsAppAccounts(businessId);
  const [selected, setSelected] = useSelectedNumber(businessId);
  if (!accounts || accounts.length < 2) return null;
  const current = accounts.find((a) => a.id === selected);

  return (
    <Menu
      align="start"
      trigger={({ toggle, open }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-label={t('topbar.switchNumber')}
          className="flex max-w-36 items-center gap-2 rounded-md border sm:max-w-56 border-slate-200 px-2 py-1.5 text-sm hover:bg-slate-100"
        >
          {current ? <Smartphone className="size-4 shrink-0 text-emerald-700" aria-hidden /> : <Layers className="size-4 shrink-0 text-slate-500" aria-hidden />}
          <span className="truncate font-medium text-slate-900">{current ? current.label : t('topbar.allNumbers')}</span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-slate-400" aria-hidden />
        </button>
      )}
    >
      <MenuLabel>{t('topbar.yourNumbers')}</MenuLabel>
      <MenuItem icon={Layers} active={!current} onClick={() => setSelected(null)}>
        <span className="flex items-center justify-between gap-3">
          {t('topbar.allNumbers')}
          {!current && <Check className="size-3.5 text-emerald-600" aria-hidden />}
        </span>
      </MenuItem>
      {accounts.map((a) => (
        <MenuItem key={a.id} active={a.id === selected} onClick={() => setSelected(a.id)}>
          <span className="flex items-center justify-between gap-3">
            <span className="flex min-w-0 items-center gap-2">
              <StatusDot status={a.status} />
              <span className="truncate">{a.label}</span>
            </span>
            <span className="flex items-center gap-1.5 text-xs text-slate-400" dir="ltr">
              {a.phoneNumber}
              {a.id === selected && <Check className="size-3.5 text-emerald-600" aria-hidden />}
            </span>
          </span>
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem icon={Settings2} onClick={() => navigate(`/b/${businessId}/connections`)}>{t('topbar.manageNumbers')}</MenuItem>
    </Menu>
  );
}

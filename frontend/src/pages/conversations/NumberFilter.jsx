// Inbox: which WhatsApp number's conversations to show. A row of chips
// ("All numbers", then one per number, with its unread count). It is the same
// choice as the number picker in the top bar, so both always agree, and the
// Overview follows it too. Hidden when the business has only one number.
import { useTranslation } from 'react-i18next';
import { Layers } from 'lucide-react';
import { cn } from '../../components/ui/cn.js';
import { useWhatsAppAccounts } from '../../features/whatsapp/useWhatsApp.js';
import { useSelectedNumber } from '../../features/whatsapp/useSelectedNumber.js';
import { useOverview } from '../../features/overview/useOverview.js';

function Chip({ active, onClick, children, unread, title }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      title={title}
      className={cn(
        'flex max-w-44 shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-sm',
        active
          ? 'border-emerald-600 bg-emerald-50 font-medium text-emerald-900'
          : 'border-slate-200 text-slate-600 hover:bg-slate-100',
      )}
    >
      {children}
      {unread > 0 && (
        <span className="flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-emerald-600 px-1 text-[11px] font-semibold text-white">
          <span className="sr-only">{t('inbox.unreadCount', { count: unread })}</span>
          <span aria-hidden>{unread}</span>
        </span>
      )}
    </button>
  );
}

export function NumberFilter({ businessId }) {
  const { t } = useTranslation();
  const { data: accounts } = useWhatsAppAccounts(businessId);
  const [selected, setSelected] = useSelectedNumber(businessId);
  const { data: overview } = useOverview(businessId, { enabled: Boolean(accounts && accounts.length > 1) });
  if (!accounts || accounts.length < 2) return null;

  const unreadFor = (id) => overview?.byNumber?.find((n) => n.accountId === id)?.unreadMessages ?? 0;

  return (
    <div role="group" aria-label={t('inbox.numberFilter')}>
      <p className="mb-1.5 text-xs font-medium text-slate-500">{t('inbox.numberFilter')}</p>
      <div className="flex flex-wrap gap-1.5">
        <Chip active={!selected} onClick={() => setSelected(null)} unread={overview?.unreadMessages ?? 0}>
          <Layers className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{t('topbar.allNumbers')}</span>
        </Chip>
        {accounts.map((a) => (
          <Chip
            key={a.id}
            active={a.id === selected}
            onClick={() => setSelected(a.id)}
            unread={unreadFor(a.id)}
            title={a.phoneNumber ? `${a.label} (${a.phoneNumber})` : a.label}
          >
            <span
              className={cn('size-2 shrink-0 rounded-full', a.status === 'CONNECTED' ? 'bg-emerald-500' : 'bg-slate-300')}
              aria-hidden
            />
            <span className="truncate">{a.label}</span>
          </Chip>
        ))}
      </div>
    </div>
  );
}

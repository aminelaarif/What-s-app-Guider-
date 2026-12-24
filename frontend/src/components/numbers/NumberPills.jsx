// Which WhatsApp number a page is about, as a row of buttons:
//   several numbers: "All numbers" + one button per number, to switch
//   one number:      just its name and phone number
import { useTranslation } from 'react-i18next';
import { Layers, Smartphone } from 'lucide-react';
import { cn } from '../ui/cn.js';
import { useWhatsAppAccounts } from '../../features/whatsapp/useWhatsApp.js';
import { useSelectedNumber } from '../../features/whatsapp/useSelectedNumber.js';

const PILL = 'flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-sm';

export function NumberPills({ businessId, label, counts }) {
  const { t } = useTranslation();
  const { data: accounts = [] } = useWhatsAppAccounts(businessId);
  const [selected, setSelected] = useSelectedNumber(businessId);
  if (!accounts.length) return null;

  const name = (a) => (
    <>
      <span className="truncate">{a.label}</span>
      {a.phoneNumber && <span className="shrink-0 text-xs font-normal text-slate-500" dir="ltr">{a.phoneNumber}</span>}
    </>
  );
  const count = (n) => (n === undefined ? null : <span className="text-xs text-slate-400 tabular-nums">{n}</span>);
  const button = (id, children) => (
    <button
      key={id ?? 'all'}
      type="button"
      aria-pressed={id === selected}
      onClick={() => setSelected(id)}
      className={cn(PILL, id === selected ? 'border-emerald-600 bg-emerald-50 font-medium text-emerald-900' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100')}
    >
      {children}
    </button>
  );

  return (
    <div role="group" aria-label={label} className="min-w-0">
      <p className="mb-1.5 text-xs font-medium text-slate-500">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {accounts.length === 1 ? (
          <span className={cn(PILL, 'border-slate-200 bg-white font-medium text-slate-900')}>
            <Smartphone className="size-3.5 shrink-0 text-emerald-600" aria-hidden />{name(accounts[0])}
          </span>
        ) : (
          <>
            {button(null, <><Layers className="size-3.5 shrink-0" aria-hidden /><span>{t('topbar.allNumbers')}</span>{count(counts?.all)}</>)}
            {accounts.map((a) => button(a.id, (
              <>
                <span className={cn('size-2 shrink-0 rounded-full', a.status === 'CONNECTED' ? 'bg-emerald-500' : 'bg-slate-300')} aria-hidden />
                {name(a)}{count(counts?.[a.id])}
              </>
            )))}
          </>
        )}
      </div>
    </div>
  );
}

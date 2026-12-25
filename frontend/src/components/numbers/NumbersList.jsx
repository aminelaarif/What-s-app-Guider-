// "All numbers" view of an on/off feature: which WhatsApp numbers have it on,
// and which have their own settings. Click one to edit it.
// numbers: [{ accountId, label, phoneNumber, usesShared, enabled }]
import { useTranslation } from 'react-i18next';
import { Smartphone } from 'lucide-react';
import { Badge } from '../ui/Badge.jsx';
import { Card, CardHeader } from '../ui/Card.jsx';
import { useSelectedNumber } from '../../features/whatsapp/useSelectedNumber.js';

export function NumbersList({ businessId, numbers, title, description }) {
  const { t } = useTranslation();
  const [, setSelected] = useSelectedNumber(businessId);
  return (
    <Card>
      <CardHeader title={title} description={description} />
      <ul className="divide-y divide-slate-100">
        {numbers.map((n) => (
          <li key={n.accountId}>
            <button type="button" onClick={() => setSelected(n.accountId)} className="flex w-full flex-wrap items-center gap-3 px-5 py-3 text-start hover:bg-slate-50">
              <Smartphone className="size-4 shrink-0 text-slate-400" aria-hidden />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-slate-900">{n.label}</span>
                {n.phoneNumber && <span className="block text-xs text-slate-500" dir="ltr">{n.phoneNumber}</span>}
              </span>
              <Badge tone={n.usesShared ? 'neutral' : 'info'}>{n.usesShared ? t('availability.sharedBadge') : t('availability.ownBadge')}</Badge>
              <span className={n.enabled ? 'ms-auto text-sm font-medium text-emerald-700' : 'ms-auto text-sm text-slate-500'}>
                {t(n.enabled ? 'ordersPage.on' : 'ordersPage.off')}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

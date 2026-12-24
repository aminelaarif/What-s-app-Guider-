// Pieces shared by the Working hours and Away messages pages (M9).
//
// Each WhatsApp number follows the business's shared settings ("All numbers")
// or has its own. The page edits the scope picked in the top-bar number
// picker: "All numbers" = the shared settings, a number = that number.
// With one number and no picker, see useScopedSettings.js.
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Clock, Smartphone } from 'lucide-react';
import { Card, CardHeader } from '../../components/ui/Card.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { SettingsScope } from '../../components/numbers/SettingsScope.jsx';
import { useWhatsAppAccounts } from '../../features/whatsapp/useWhatsApp.js';
import { useSelectedNumber } from '../../features/whatsapp/useSelectedNumber.js';
import { useAvailabilityNumbers, useCreateOwn, useRemoveOwn } from '../../features/availability/useAvailability.js';

// "Mon 09:00", in the business's timezone and the dashboard language.
export function formatInZone(iso, { timezone, language, withDay = true }) {
  if (!iso) return '';
  return new Intl.DateTimeFormat(language, {
    timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(withDay ? { weekday: 'short' } : {}),
  }).format(new Date(iso));
}

const TONE = { open: 'success', always_open: 'success', closed: 'neutral', holiday: 'warning', away: 'warning' };

// "Open · closes 13:00", "Closed · opens Mon 09:00", "Away · until 18:00".
export function StatusBadge({ status, timezone }) {
  const { t, i18n } = useTranslation();
  const at = (iso) => formatInZone(iso, { timezone, language: i18n.language });
  let detail = null;
  if (status.state === 'open' && status.closesAt) detail = t('availability.closesAt', { time: at(status.closesAt) });
  else if (status.state === 'away') detail = status.awayUntil ? t('availability.awayUntil', { time: at(status.awayUntil) }) : t('availability.awayNoEnd');
  else if ((status.state === 'closed' || status.state === 'holiday') && status.nextOpenAt) detail = t('availability.opensAt', { time: at(status.nextOpenAt) });
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Badge tone={TONE[status.state]}>{t(`availability.state.${status.state}`)}{status.holiday ? ` · ${status.holiday.name}` : ''}</Badge>
      {detail && <span className="text-sm text-slate-500">{detail}</span>}
    </span>
  );
}

// Which settings this page edits, with their live status.
export function ScopeBar({ businessId, accountId, data, canManage }) {
  const { t } = useTranslation();
  const own = useCreateOwn(businessId, accountId);
  const shared = useRemoveOwn(businessId, accountId);
  return (
    <SettingsScope
      businessId={businessId}
      accountId={accountId}
      usesShared={data.scope.usesShared}
      canManage={canManage}
      own={own}
      shared={shared}
      texts={{
        shared: 'availability.sharedHint',
        usesShared: 'availability.numberUsesShared',
        hasOwn: 'availability.numberHasOwn',
        useSharedDescription: 'availability.useSharedDescription',
      }}
    >
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge status={data.status} timezone={data.timezone} />
        <span className="text-xs text-slate-400">
          <Clock className="me-1 inline size-3.5 align-[-2px]" aria-hidden />
          {t('availability.timezone', { timezone: data.timezone })}{' · '}
          <Link to={`/b/${businessId}/settings`} className="underline hover:text-slate-600">{t('availability.changeTimezone')}</Link>
        </span>
      </div>
    </SettingsScope>
  );
}

// "All numbers" view: every number's status at a glance; a click opens its settings.
export function NumbersOverview({ businessId }) {
  const { t } = useTranslation();
  const { data: accounts } = useWhatsAppAccounts(businessId);
  const [selected, setSelected] = useSelectedNumber(businessId);
  const several = accounts && accounts.length > 1;
  const { data } = useAvailabilityNumbers(businessId, several && !selected);
  if (!several || selected || !data) return null;
  return (
    <Card>
      <CardHeader title={t('availability.numbersTitle')} description={t('availability.numbersDescription')} />
      <ul className="divide-y divide-slate-100">
        {data.numbers.map((n) => (
          <li key={n.accountId}>
            <button
              type="button"
              onClick={() => setSelected(n.accountId)}
              className="flex w-full flex-wrap items-center gap-3 px-5 py-3 text-start hover:bg-slate-50"
            >
              <Smartphone className="size-4 shrink-0 text-slate-400" aria-hidden />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-slate-900">{n.label}</span>
                {n.phoneNumber && <span className="block text-xs text-slate-500" dir="ltr">{n.phoneNumber}</span>}
              </span>
              <Badge tone={n.usesShared ? 'neutral' : 'info'}>{n.usesShared ? t('availability.sharedBadge') : t('availability.ownBadge')}</Badge>
              <span className="ms-auto"><StatusBadge status={n.status} timezone={data.timezone} /></span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// A number that follows the shared settings shows them read-only, with this note.
export function SharedNotice({ show }) {
  const { t } = useTranslation();
  if (!show) return null;
  return <Alert tone="info">{t('availability.readOnlyShared')}</Alert>;
}

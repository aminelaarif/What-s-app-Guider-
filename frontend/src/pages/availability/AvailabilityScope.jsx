// Pieces shared by the Working hours and Away messages pages (M9).
//
// Each WhatsApp number follows the business's shared settings ("All numbers")
// or has its own. The page edits the scope picked in the top-bar number
// picker: "All numbers" = the shared settings, a number = that number.
// With one number and no picker, see useScopedSettings.js.
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Clock, DoorOpen, Moon, Plane, Smartphone } from 'lucide-react';
import { Card, CardHeader } from '../../components/ui/Card.jsx';
import { cn } from '../../components/ui/cn.js';
import { Badge } from '../../components/ui/Badge.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { SettingsScope } from '../../components/numbers/SettingsScope.jsx';
import { useWhatsAppAccounts } from '../../features/whatsapp/useWhatsApp.js';
import { useSelectedNumber } from '../../features/whatsapp/useSelectedNumber.js';
import { useAvailabilityNumbers, useCreateOwn, useRemoveOwn } from '../../features/availability/useAvailability.js';

// "Mon 09:00", in the business's timezone and the dashboard language. Further
// than 6 days away the weekday alone would mislead: "Tue 5 Jan 09:00".
export function formatInZone(iso, { timezone, language }) {
  if (!iso) return '';
  const far = Math.abs(new Date(iso) - Date.now()) > 6 * 86_400_000;
  return new Intl.DateTimeFormat(language, {
    timeZone: timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(far ? { day: 'numeric', month: 'short' } : {}),
  }).format(new Date(iso));
}

const TONE = { open: 'success', always_open: 'success', closed: 'neutral', holiday: 'warning', away: 'warning' };

// "closes 13:00", "opens Mon 09:00", "until 18:00"; null when there is no time to show.
function useStatusDetail(status, timezone) {
  const { t, i18n } = useTranslation();
  const at = (iso) => formatInZone(iso, { timezone, language: i18n.language });
  if (status.state === 'open' && status.closesAt) return t('availability.closesAt', { time: at(status.closesAt) });
  if (status.state === 'away') return status.awayUntil ? t('availability.awayUntil', { time: at(status.awayUntil) }) : t('availability.awayNoEnd');
  if ((status.state === 'closed' || status.state === 'holiday') && status.nextOpenAt) return t('availability.opensAt', { time: at(status.nextOpenAt) });
  return null;
}

// "Open · closes 13:00", "Away · closed · opens Mon 09:00", "Away · by you · until 18:00".
export function StatusBadge({ status, timezone }) {
  const { t } = useTranslation();
  const detail = useStatusDetail(status, timezone);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Badge tone={TONE[status.state]}>{t(`availability.state.${status.state}`)}{status.holiday ? ` · ${status.holiday.name}` : ''}</Badge>
      {detail && <span className="text-sm text-slate-500">{detail}</span>}
    </span>
  );
}

// The one status of a number: open, away because it is closed (automatic), or
// away because someone switched "I'm away" on. The current one is highlighted.
const MODES = [
  { key: 'open', icon: DoorOpen, states: ['open', 'always_open'], active: 'border-emerald-600 bg-emerald-50' },
  { key: 'closed', icon: Moon, states: ['closed', 'holiday'], active: 'border-amber-500 bg-amber-50' },
  { key: 'away', icon: Plane, states: ['away'], active: 'border-amber-500 bg-amber-50' },
];

function StatusModes({ status, timezone }) {
  const { t } = useTranslation();
  const detail = useStatusDetail(status, timezone);
  return (
    <ul className="grid gap-2 sm:grid-cols-3" aria-label={t('availability.statusNow')}>
      {MODES.map((m) => {
        const current = m.states.includes(status.state);
        return (
          <li
            key={m.key}
            aria-current={current ? 'true' : undefined}
            className={cn('rounded-md border px-3 py-2', current ? m.active : 'border-slate-200 text-slate-400')}
          >
            <p className={cn('flex items-center gap-1.5 text-sm font-medium', current && 'text-slate-900')}>
              <m.icon className="size-4 shrink-0" aria-hidden />
              {t(`availability.state.${current ? status.state : m.key}`)}{current && status.state === 'holiday' && status.holiday ? ` · ${status.holiday.name}` : ''}
            </p>
            <p className={cn('mt-0.5 text-xs', current ? 'text-slate-600' : 'text-slate-500')}>{(current && detail) || t(`availability.modeHint.${m.key}`)}</p>
          </li>
        );
      })}
    </ul>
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
      <StatusModes status={data.status} timezone={data.timezone} />
      <p className="text-xs text-slate-400">
        <Clock className="me-1 inline size-3.5 align-[-2px]" aria-hidden />
        {t('availability.timezone', { timezone: data.timezone })}{' · '}
        <Link to={`/b/${businessId}/settings`} className="underline hover:text-slate-600">{t('availability.changeTimezone')}</Link>
      </p>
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

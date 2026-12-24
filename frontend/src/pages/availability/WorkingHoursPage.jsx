// Working hours (M9): the week's opening hours (split shifts and past-midnight
// ranges allowed) and holidays, for all numbers or one number.
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { CalendarOff, Clock, Plus, Trash2 } from 'lucide-react';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { Toggle } from '../../components/ui/Toggle.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { useCurrentBusiness } from '../../features/businesses/useBusinesses.js';
import { useScopedSettings } from '../../features/whatsapp/useScopedSettings.js';
import { useAvailability, useSaveHours } from '../../features/availability/useAvailability.js';
import { errorMessage } from '../../lib/errors.js';
import { formatInZone, NumbersOverview, ScopeBar, SharedNotice } from './AvailabilityScope.jsx';

const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first
const MAX_RANGES = 4;
const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

// 2026-12-20 is a Sunday: day 0 + n gives each weekday's name in the dashboard language.
function dayName(day, language) {
  return new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 11, 20 + day)));
}

function toForm(settings) {
  const days = Object.fromEntries(WEEK_ORDER.map((d) => [d, []]));
  for (const r of settings.weekly) days[r.day].push({ opens: r.opens, closes: r.closes });
  return {
    hoursEnabled: settings.hoursEnabled,
    days,
    holidays: settings.holidays.map((h) => ({ ...h, closedAllDay: !h.opens })),
  };
}

function toBody(form) {
  return {
    hoursEnabled: form.hoursEnabled,
    weekly: WEEK_ORDER.flatMap((day) => form.days[day].map((r) => ({ day, opens: r.opens, closes: r.closes }))),
    holidays: form.holidays.map((h) => ({
      name: h.name.trim(),
      startsOn: h.startsOn,
      endsOn: h.endsOn || h.startsOn,
      opens: h.closedAllDay ? null : h.opens,
      closes: h.closedAllDay ? null : h.closes,
    })),
  };
}

export function WorkingHoursPage() {
  const { t, i18n } = useTranslation();
  const { business, businessId, canManage } = useCurrentBusiness();
  const { accountId, query } = useScopedSettings(businessId, useAvailability);
  const save = useSaveHours(businessId, accountId);
  const [form, setForm] = useState(null);
  const [flash, setFlash] = useState(null);

  useEffect(() => { if (query.data) setForm(toForm(query.data.settings)); }, [query.data]);
  useEffect(() => {
    if (!flash) return undefined;
    const id = setTimeout(() => setFlash(null), 4000);
    return () => clearTimeout(id);
  }, [flash]);

  if (query.error) return <Alert tone="error">{errorMessage(t, query.error)}</Alert>;
  if (!business || !query.data || !form) return <div className="flex justify-center p-10"><Spinner /></div>;

  const data = query.data;
  const followsShared = Boolean(accountId) && data.scope.usesShared;
  const disabled = !canManage || followsShared;
  const setDay = (day, ranges) => setForm((f) => ({ ...f, days: { ...f.days, [day]: ranges } }));
  const setHoliday = (i, patch) => setForm((f) => ({ ...f, holidays: f.holidays.map((h, j) => (j === i ? { ...h, ...patch } : h)) }));
  const copyMonday = () => setForm((f) => ({ ...f, days: { ...f.days, ...Object.fromEntries([2, 3, 4, 5].map((d) => [d, f.days[1].map((r) => ({ ...r }))])) } }));
  const submit = (e) => {
    e.preventDefault();
    save.mutate(toBody(form), { onSuccess: () => setFlash(t('common.saved')) });
  };

  return (
    <>
      <PageHeader title={t('nav.workingHours')} description={t('hours.subtitle')} />
      <div className="space-y-6">
        {!business.automationEnabled && (
          <Alert tone="warning">
            {t('welcome.automationOff')}{' '}
            <Link to={`/b/${businessId}/settings`} className="font-medium underline">{t('nav.settings')}</Link>
          </Alert>
        )}
        <ScopeBar businessId={businessId} accountId={accountId} data={data} canManage={canManage} />
        <NumbersOverview businessId={businessId} />

        <form onSubmit={submit} noValidate className="space-y-6">
          {!canManage && <Alert tone="info">{t('common.readOnly')}</Alert>}
          <SharedNotice show={followsShared} />
          {data.status.state === 'away' && (
            <Alert tone="warning">
              {data.status.awayUntil
                ? t('hours.pausedUntil', { time: formatInZone(data.status.awayUntil, { timezone: data.timezone, language: i18n.language }) })
                : t('hours.paused')}{' '}
              <Link to={`/b/${businessId}/away-messages`} className="font-medium underline">{t('nav.awayMessages')}</Link>
            </Alert>
          )}
          {save.error && <Alert tone="error">{errorMessage(t, save.error)}</Alert>}

          <Card>
            <CardHeader
              title={<span className="flex items-center gap-2"><Clock className="size-5 text-emerald-600" aria-hidden />{t('hours.weekTitle')}</span>}
              description={form.hoursEnabled ? t('hours.weekDescription') : t('hours.alwaysOpen')}
              actions={<Toggle checked={form.hoursEnabled} onChange={(v) => setForm((f) => ({ ...f, hoursEnabled: v }))} disabled={disabled} label={t('hours.enableLabel')} />}
            />
            {form.hoursEnabled && (
              <CardBody className="space-y-1">
                {WEEK_ORDER.map((day) => (
                  <DayRow key={day} day={day} ranges={form.days[day]} disabled={disabled} onChange={(ranges) => setDay(day, ranges)} />
                ))}
                {!disabled && form.days[1].length > 0 && (
                  <div className="pt-3">
                    <Button size="sm" variant="ghost" onClick={copyMonday}>{t('hours.copyMonday')}</Button>
                  </div>
                )}
              </CardBody>
            )}
          </Card>

          <Card>
            <CardHeader
              title={<span className="flex items-center gap-2"><CalendarOff className="size-5 text-emerald-600" aria-hidden />{t('hours.holidaysTitle')}</span>}
              description={t('hours.holidaysDescription')}
              actions={!disabled && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setForm((f) => ({ ...f, holidays: [...f.holidays, { name: '', startsOn: '', endsOn: '', opens: '10:00', closes: '14:00', closedAllDay: true }] }))}
                >
                  <Plus className="size-4" aria-hidden />{t('hours.addHoliday')}
                </Button>
              )}
            />
            <CardBody className="space-y-3">
              {form.holidays.length === 0 && <p className="text-sm text-slate-500">{t('hours.noHolidays')}</p>}
              {form.holidays.map((h, i) => (
                <HolidayRow
                  key={i}
                  holiday={h}
                  disabled={disabled}
                  onChange={(patch) => setHoliday(i, patch)}
                  onRemove={() => setForm((f) => ({ ...f, holidays: f.holidays.filter((_, j) => j !== i) }))}
                />
              ))}
              {form.holidays.length > 0 && !form.hoursEnabled && <p className="text-xs text-amber-700">{t('hours.holidaysNeedHours')}</p>}
            </CardBody>
          </Card>

          {!disabled && (
            <div className="flex items-center justify-end gap-3">
              {flash && <span className="me-auto text-sm text-emerald-700" role="status">{flash}</span>}
              <Button type="submit" loading={save.isPending}>{save.isPending ? t('common.saving') : t('common.save')}</Button>
            </div>
          )}
        </form>
      </div>
    </>
  );
}

function TimeRange({ range, onChange, onRemove, disabled, label }) {
  const { t } = useTranslation();
  const overnight = range.opens && range.closes && toMinutes(range.closes) <= toMinutes(range.opens);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input type="time" value={range.opens} disabled={disabled} onChange={(e) => onChange({ opens: e.target.value })} className="w-28! sm:w-32!" aria-label={t('hours.opens', { day: label })} dir="ltr" />
      <span className="text-slate-400">–</span>
      <Input type="time" value={range.closes} disabled={disabled} onChange={(e) => onChange({ closes: e.target.value })} className="w-28! sm:w-32!" aria-label={t('hours.closes', { day: label })} dir="ltr" />
      {overnight && <span className="text-xs text-slate-500">{t('hours.nextDay')}</span>}
      {!disabled && onRemove && (
        <Button size="icon" variant="ghost" onClick={onRemove} aria-label={t('hours.removeRange')}><Trash2 className="size-4" aria-hidden /></Button>
      )}
    </div>
  );
}

function DayRow({ day, ranges, disabled, onChange }) {
  const { t, i18n } = useTranslation();
  const name = dayName(day, i18n.language);
  const update = (i, patch) => onChange(ranges.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const add = () => {
    const last = ranges[ranges.length - 1];
    onChange([...ranges, last ? { opens: last.closes, closes: '22:00' } : { opens: '09:00', closes: '18:00' }]);
  };
  return (
    <div className="grid gap-2 border-b border-slate-100 py-3 last:border-0 sm:grid-cols-[9rem_1fr] sm:items-start">
      <div className="flex items-center gap-3 pt-2">
        <span className="text-sm font-medium text-slate-900 capitalize">{name}</span>
      </div>
      <div className="space-y-2">
        {ranges.length === 0 && <p className="pt-2 text-sm text-slate-500">{t('hours.closedDay')}</p>}
        {ranges.map((r, i) => (
          <TimeRange key={i} range={r} label={name} disabled={disabled} onChange={(patch) => update(i, patch)} onRemove={() => onChange(ranges.filter((_, j) => j !== i))} />
        ))}
        {!disabled && ranges.length < MAX_RANGES && (
          <button type="button" onClick={add} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50">
            <Plus className="size-3.5" aria-hidden />{ranges.length ? t('hours.addRange') : t('hours.openThisDay')}
          </button>
        )}
      </div>
    </div>
  );
}

function HolidayRow({ holiday, disabled, onChange, onRemove }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-md border border-slate-200 p-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_9.5rem_9.5rem_auto] sm:items-end">
        <label className="text-xs font-medium text-slate-600">
          {t('hours.holidayName')}
          <Input value={holiday.name} disabled={disabled} maxLength={80} placeholder={t('hours.holidayNamePlaceholder')} onChange={(e) => onChange({ name: e.target.value })} className="mt-1" />
        </label>
        <label className="text-xs font-medium text-slate-600">
          {t('hours.from')}
          <Input type="date" value={holiday.startsOn} disabled={disabled} onChange={(e) => onChange({ startsOn: e.target.value, endsOn: holiday.endsOn && holiday.endsOn >= e.target.value ? holiday.endsOn : e.target.value })} className="mt-1" dir="ltr" />
        </label>
        <label className="text-xs font-medium text-slate-600">
          {t('hours.to')}
          <Input type="date" value={holiday.endsOn} min={holiday.startsOn || undefined} disabled={disabled} onChange={(e) => onChange({ endsOn: e.target.value })} className="mt-1" dir="ltr" />
        </label>
        {!disabled && <Button size="icon" variant="ghost" onClick={onRemove} aria-label={t('hours.removeHoliday')}><Trash2 className="size-4" aria-hidden /></Button>}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <Toggle checked={holiday.closedAllDay} onChange={(v) => onChange({ closedAllDay: v })} disabled={disabled} label={t('hours.closedAllDay')} />
          {t('hours.closedAllDay')}
        </label>
        {!holiday.closedAllDay && (
          <TimeRange range={{ opens: holiday.opens ?? '', closes: holiday.closes ?? '' }} label={holiday.name} disabled={disabled} onChange={(patch) => onChange(patch)} />
        )}
      </div>
    </div>
  );
}

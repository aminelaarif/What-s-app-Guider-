// Spam protection: how many messages one customer may send before the bot
// goes quiet in their chat, for all numbers or one number:
//   - the limits per minute and per hour, and how long the bot stays quiet
//   - the message the customer gets when that happens (per language)
//   - a limit for the whole number: above it, the bot answers without the AI
// and who spammed: the customers marked as spammers.
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ShieldAlert, Smartphone } from 'lucide-react';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Card, CardBody, CardFooter, CardHeader } from '../../components/ui/Card.jsx';
import { Input, Textarea } from '../../components/ui/Input.jsx';
import { Toggle } from '../../components/ui/Toggle.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { SettingsScope } from '../../components/numbers/SettingsScope.jsx';
import { useCurrentBusiness } from '../../features/businesses/useBusinesses.js';
import { useScopedSettings } from '../../features/whatsapp/useScopedSettings.js';
import { useSelectedNumber } from '../../features/whatsapp/useSelectedNumber.js';
import { useFloodOwn, useFloodSettings, useFloodShared, useSaveFlood, useSpammers } from '../../features/flood/useFlood.js';
import { useMarkSpam } from '../../features/conversations/useConversations.js';
import { useWhatsAppAccounts } from '../../features/whatsapp/useWhatsApp.js';
import { customerName, numberLabel } from '../conversations/format.js';
import { formatDateTime } from '../../lib/relativeTime.js';
import { LANGUAGES } from '../../i18n/index.js';
import { errorMessage } from '../../lib/errors.js';

const RTL = new Set(['ar', 'ar-TN']);
const MAX_LENGTH = 1000;
// The same ranges as the API (flood.routes.js).
const LIMITS = {
  maxPerMinute: { label: 'perMinute', min: 3, max: 100 },
  maxPerHour: { label: 'perHour', min: 10, max: 1000 },
  pauseMinutes: { label: 'pause', min: 1, max: 1440 },
};
const NUMBER_LIMIT = { label: 'numberPerMinute', min: 10, max: 1000 };
const inRange = (value, { min, max }) => Number.isInteger(value) && value >= min && value <= max;

function languagesToShow(business, messages) {
  const shown = LANGUAGES.filter((l) => business.enabledLanguages.includes(l) || messages[l]);
  return [business.defaultLanguage, ...shown.filter((l) => l !== business.defaultLanguage)].filter((l) => shown.includes(l));
}

export function SpamProtectionPage() {
  const { t } = useTranslation();
  const { businessId, business, canManage } = useCurrentBusiness();
  const { accountId, query } = useScopedSettings(businessId, useFloodSettings);

  return (
    <>
      <PageHeader title={t('floodPage.title')} description={t('floodPage.description')} />
      {query.isPending || !business ? (
        <div className="flex justify-center p-10"><Spinner /></div>
      ) : query.error ? (
        <Alert tone="error">{errorMessage(t, query.error)}</Alert>
      ) : (
        <div className="space-y-6">
          <HowItWorks />
          <Scope businessId={businessId} accountId={accountId} data={query.data} canManage={canManage} />
          <Spammers businessId={businessId} accountId={accountId} />
          {query.data.numbers && query.data.numbers.length > 1 && <NumbersList businessId={businessId} numbers={query.data.numbers} />}
          {/* A new form per scope, not per refetch: that would drop "Saved" and unsaved edits. */}
          <SettingsForm key={`${accountId ?? 'shared'}-${query.data.scope.usesShared}`} businessId={businessId} business={business} accountId={accountId} data={query.data} canManage={canManage} />
        </div>
      )}
    </>
  );
}

function HowItWorks() {
  const { t } = useTranslation();
  return (
    <Card>
      <CardBody className="flex gap-3 text-sm text-slate-600">
        <ShieldAlert className="mt-0.5 size-5 shrink-0 text-emerald-600" aria-hidden />
        <div className="space-y-1">
          <p>{t('floodPage.how1')}</p>
          <p>{t('floodPage.how2')}</p>
          <p>{t('floodPage.how3')}</p>
        </div>
      </CardBody>
    </Card>
  );
}

// Whose settings are shown, and the switch between shared and own settings.
function Scope({ businessId, accountId, data, canManage }) {
  const own = useFloodOwn(businessId, accountId);
  const shared = useFloodShared(businessId, accountId);
  return (
    <SettingsScope
      businessId={businessId}
      accountId={accountId}
      usesShared={data.scope.usesShared}
      canManage={canManage}
      own={own}
      shared={shared}
      texts={{
        shared: 'floodPage.sharedHint',
        usesShared: 'floodPage.numberUsesShared',
        hasOwn: 'floodPage.numberHasOwn',
        useSharedDescription: 'floodPage.useSharedDescription',
      }}
    />
  );
}

// Who spammed, on this number or all of them.
function Spammers({ businessId, accountId }) {
  const { t, i18n } = useTranslation();
  const spammers = useSpammers(businessId, accountId);
  const { data: accounts } = useWhatsAppAccounts(businessId);
  const markSpam = useMarkSpam(businessId);
  const error = spammers.error || markSpam.error;
  return (
    <Card>
      <CardHeader title={t('spam.listTitle')} description={t('spam.listDescription')} />
      {error && <p className="bg-red-50 px-5 py-2 text-sm text-red-700">{errorMessage(t, error)}</p>}
      {spammers.isPending && <div className="flex justify-center p-5"><Spinner /></div>}
      {spammers.data?.length === 0 && <p className="px-5 py-5 text-sm text-slate-500">{t('spam.listEmpty')}</p>}
      {spammers.data?.length > 0 && (
        <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto">
          {spammers.data.map((s) => {
            const number = accountId ? null : numberLabel(accounts, s.accountId, t);
            return (
              <li key={s.customerId} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2">
                    <Link to={`/b/${businessId}/conversations/${s.conversationId}`} className="truncate text-sm font-medium text-emerald-700 hover:underline" dir="auto">
                      {customerName(s, t)}
                    </Link>
                    {number && <Badge>{number}</Badge>}
                  </p>
                  <p className="text-xs text-slate-500">
                    {s.phoneNumber && <><span dir="ltr">{s.phoneNumber}</span>{' · '}</>}
                    {s.floodCount > 0
                      ? <>{t('spam.times', { count: s.floodCount })}{' · '}{t('spam.last', { time: formatDateTime(s.lastFloodAt, i18n.language) })}</>
                      : t('spam.byTeam', { time: formatDateTime(s.markedAt, i18n.language) })}
                  </p>
                </div>
                <Button size="sm" variant="secondary" disabled={markSpam.isPending} onClick={() => markSpam.mutate({ conversationId: s.conversationId, spam: false })}>
                  {t('spam.unmark')}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function NumbersList({ businessId, numbers }) {
  const { t } = useTranslation();
  const [, setSelected] = useSelectedNumber(businessId);
  return (
    <Card>
      <CardHeader title={t('floodPage.numbersTitle')} description={t('floodPage.numbersDescription')} />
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
              <span className="ms-auto text-sm text-slate-500">
                {n.settings.enabled ? t('floodPage.summary', { minute: n.settings.maxPerMinute, hour: n.settings.maxPerHour }) : t('floodPage.off')}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function NumberField({ id, field, value, onChange, disabled, error }) {
  const { t } = useTranslation();
  const invalid = Boolean(error) || !inRange(value, field);
  return (
    <div>
      <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor={id}>{t(`floodPage.${field.label}`)}</label>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={field.min}
        max={field.max}
        step={1}
        required
        dir="ltr"
        className="max-w-32"
        disabled={disabled}
        aria-invalid={invalid}
        aria-describedby={`${id}-hint`}
        value={Number.isNaN(value) ? '' : value}
        onChange={(e) => onChange(e.target.valueAsNumber)}
      />
      <p id={`${id}-hint`} className={invalid ? 'mt-1 text-xs text-red-700' : 'mt-1 text-xs text-slate-500'}>
        {error ?? t('floodPage.range', { min: field.min, max: field.max })}
      </p>
    </div>
  );
}

function SettingsForm({ businessId, business, accountId, data, canManage }) {
  const { t } = useTranslation();
  const save = useSaveFlood(businessId, accountId);
  const readOnly = !canManage || (Boolean(accountId) && data.scope.usesShared);
  const [form, setForm] = useState(data.settings);
  const [saved, setSaved] = useState(false);
  const languages = languagesToShow(business, data.settings.messages);
  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));
  useEffect(() => { if (saved) { const id = setTimeout(() => setSaved(false), 3000); return () => clearTimeout(id); } return undefined; }, [saved]);

  const hourTooLow = inRange(form.maxPerHour, LIMITS.maxPerHour) && form.maxPerHour < form.maxPerMinute;
  const valid = Object.entries(LIMITS).every(([key, field]) => inRange(form[key], field))
    && inRange(form.numberMaxPerMinute, NUMBER_LIMIT) && !hourTooLow;

  const submit = (e) => {
    e.preventDefault();
    if (!valid) return;
    const messages = Object.fromEntries(Object.entries(form.messages).map(([l, v]) => [l, v.trim()]).filter(([, v]) => v));
    save.mutate({ ...form, messages }, { onSuccess: () => setSaved(true) });
  };

  return (
    <form onSubmit={submit} className="space-y-6" noValidate>
      {readOnly && canManage && <Alert tone="info">{t('floodPage.readOnlyShared')}</Alert>}
      <Card>
        <CardHeader title={t('floodPage.limitsTitle')} description={t('floodPage.limitsDescription')} />
        <CardBody className="space-y-4">
          <label className="flex items-center gap-3 text-sm text-slate-700">
            <Toggle checked={form.enabled} onChange={set('enabled')} disabled={readOnly} label={t('floodPage.enabled')} />
            {t('floodPage.enabled')}
          </label>
          {form.enabled && (
            <div className="grid gap-4 sm:grid-cols-3">
              {Object.entries(LIMITS).map(([key, field]) => (
                <NumberField
                  key={key}
                  id={`flood-${key}`}
                  field={field}
                  value={form[key]}
                  onChange={set(key)}
                  disabled={readOnly}
                  error={key === 'maxPerHour' && hourTooLow ? t('floodPage.hourTooLow') : null}
                />
              ))}
            </div>
          )}
        </CardBody>
      </Card>

      {form.enabled && (
        <Card>
          <CardHeader title={t('floodPage.noticeTitle')} description={t('floodPage.noticeDescription')} />
          <CardBody className="space-y-4">
            <label className="flex items-center gap-3 text-sm text-slate-700">
              <Toggle checked={form.sendNotice} onChange={set('sendNotice')} disabled={readOnly} label={t('floodPage.sendNotice')} />
              {t('floodPage.sendNotice')}
            </label>
            {form.sendNotice && languages.map((lng) => (
              <div key={lng}>
                <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor={`flood-text-${lng}`}>
                  <span lang={lng}>{t(`languages.${lng}`)}</span>
                  {lng === business.defaultLanguage && <span className="ms-2 text-xs font-normal text-slate-400">{t('floodPage.defaultLanguage')}</span>}
                </label>
                <Textarea
                  id={`flood-text-${lng}`}
                  rows={2}
                  maxLength={MAX_LENGTH}
                  dir={RTL.has(lng) ? 'rtl' : 'ltr'}
                  lang={lng}
                  disabled={readOnly}
                  value={form.messages[lng] ?? ''}
                  placeholder={data.defaults[lng]}
                  onChange={(e) => set('messages')({ ...form.messages, [lng]: e.target.value })}
                />
                {!form.messages[lng]?.trim() && <p className="mt-1 text-xs text-slate-500">{t('floodPage.usesDefault')}</p>}
              </div>
            ))}
          </CardBody>
        </Card>
      )}

      <Card>
        {form.enabled && (
          <>
            <CardHeader title={t('floodPage.numberTitle')} description={t('floodPage.numberDescription')} />
            <CardBody>
              <NumberField id="flood-number" field={NUMBER_LIMIT} value={form.numberMaxPerMinute} onChange={set('numberMaxPerMinute')} disabled={readOnly} />
            </CardBody>
          </>
        )}
        {!readOnly && (
          <CardFooter>
            {saved && <span className="text-sm text-emerald-700">{t('common.saved')}</span>}
            {save.error && <span className="text-sm text-red-700">{errorMessage(t, save.error)}</span>}
            <Button type="submit" disabled={!valid} loading={save.isPending}>{save.isPending ? t('common.saving') : t('common.save')}</Button>
          </CardFooter>
        )}
      </Card>
    </form>
  );
}

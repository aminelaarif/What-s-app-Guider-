// Away messages (M9): what a customer gets when they write outside opening
// hours, or while the manual "I'm away" switch is on. Sent at most once per
// conversation in the chosen interval. For all numbers or one number.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { MessageCircleQuestion, Moon, Plane, Sparkles, Timer } from 'lucide-react';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { Input, Select, Textarea } from '../../components/ui/Input.jsx';
import { Toggle } from '../../components/ui/Toggle.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { useCurrentBusiness } from '../../features/businesses/useBusinesses.js';
import { useScopedSettings } from '../../features/whatsapp/useScopedSettings.js';
import { useAvailability, useSaveAway } from '../../features/availability/useAvailability.js';
import { LANGUAGES } from '../../i18n/index.js';
import { errorMessage } from '../../lib/errors.js';
import { fillTemplate } from '../../lib/template.js';
import { formatInZone, NumbersOverview, ScopeBar, SharedNotice } from './AvailabilityScope.jsx';

const KINDS = ['out_of_hours', 'manual_away'];
const MAX_LENGTH = 1000;
const RTL = new Set(['ar', 'ar-TN']);
const INTERVALS = [60, 120, 240, 480, 720, 1440];
const PLACEHOLDERS = {
  out_of_hours: ['customer_name', 'business_name', 'opens_at'],
  manual_away: ['customer_name', 'business_name', 'away_until'],
};
// Starting points. Kept here, not in the translation files, because i18next
// would try to fill the {{…}} placeholders itself.
const EXAMPLES = {
  out_of_hours: {
    'ar-TN': 'عسلامة {{customer_name}} 👋 {{business_name}} مسكّر توّا. نرجعولك {{opens_at}}.',
    ar: 'مرحبًا {{customer_name}} 👋 {{business_name}} مغلق الآن. سنرد عليك {{opens_at}}.',
    fr: 'Bonjour {{customer_name}} 👋 {{business_name}} est fermé pour le moment. Nous vous répondrons {{opens_at}}.',
    en: 'Hi {{customer_name}} 👋 {{business_name}} is closed right now. We’ll get back to you {{opens_at}}.',
  },
  manual_away: {
    'ar-TN': 'عسلامة {{customer_name}} 👋 احنا موش موجودين توّا. نرجعولك {{away_until}}.',
    ar: 'مرحبًا {{customer_name}} 👋 نحن غير متاحين الآن. سنعود {{away_until}}.',
    fr: 'Bonjour {{customer_name}} 👋 Nous sommes absents pour le moment, de retour {{away_until}}.',
    en: 'Hi {{customer_name}} 👋 We’re away at the moment and will be back {{away_until}}.',
  },
};

// Languages shown: the business's enabled ones (default first), plus any with a saved text.
function languagesToShow(business, messages) {
  const saved = messages.map((m) => m.language);
  const shown = LANGUAGES.filter((l) => business.enabledLanguages.includes(l) || saved.includes(l));
  return [business.defaultLanguage, ...shown.filter((l) => l !== business.defaultLanguage)].filter((l) => shown.includes(l));
}

// ISO ↔ <input type="datetime-local"> (the browser's local time).
const toLocalInput = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const fromLocalInput = (value) => (value ? new Date(value).toISOString() : null);

// How "I'm away" ends: 'next' = at the next opening in the hours, 'date' = at a
// chosen time, 'manual' = when it is switched off.
function awayEnd(until, nextOpening) {
  if (!until) return 'manual';
  return until === nextOpening ? 'next' : 'date';
}

function toForm(business, { settings, status }) {
  const texts = {};
  for (const kind of KINDS) {
    texts[kind] = {};
    for (const lng of languagesToShow(business, settings.awayMessages)) {
      const m = settings.awayMessages.find((x) => x.kind === kind && x.language === lng);
      texts[kind][lng] = { body: m?.body ?? '', isEnabled: m?.isEnabled ?? true };
    }
  }
  return {
    // The live status, not the saved switch: an absence whose end has passed is over.
    manualOn: status.state === 'away',
    manualEnd: status.state === 'away' ? awayEnd(status.awayUntil, status.scheduleNextOpenAt) : status.scheduleNextOpenAt ? 'next' : 'manual',
    manualUntil: toLocalInput(status.awayUntil),
    interval: settings.awayIntervalMinutes,
    repliesWhenClosed: settings.repliesWhenClosed ?? true,
    texts,
  };
}

export function AwayMessagesPage() {
  const { t, i18n } = useTranslation();
  const { business, businessId, canManage } = useCurrentBusiness();
  const { accountId, query } = useScopedSettings(businessId, useAvailability);
  const save = useSaveAway(businessId, accountId);
  const [form, setForm] = useState(null);
  const [flash, setFlash] = useState(null);

  useEffect(() => { if (business && query.data) setForm(toForm(business, query.data)); }, [business, query.data]);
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
  const updateText = (kind, lng, patch) => setForm((f) => ({ ...f, texts: { ...f.texts, [kind]: { ...f.texts[kind], [lng]: { ...f.texts[kind][lng], ...patch } } } }));
  const nextOpening = data.status.scheduleNextOpenAt;
  const until = form.manualEnd === 'next' ? nextOpening : form.manualEnd === 'date' ? fromLocalInput(form.manualUntil) : null;
  const missingDate = form.manualOn && form.manualEnd === 'date' && !until;
  const submit = (e) => {
    e.preventDefault();
    if (missingDate) return;
    const messages = KINDS.flatMap((kind) => Object.entries(form.texts[kind])
      .filter(([, v]) => v.body.trim())
      .map(([language, v]) => ({ kind, language, body: v.body.trim(), isEnabled: v.isEnabled })));
    save.mutate(
      { manualAway: { on: form.manualOn, until: form.manualOn ? until : null }, awayIntervalMinutes: Number(form.interval), repliesWhenClosed: form.repliesWhenClosed, messages },
      { onSuccess: () => setFlash(t('common.saved')) },
    );
  };
  // Same rule as the backend (awayTextsFor): with only one of the two messages written, it is used for both.
  const written = (kind) => Object.entries(form.texts[kind]).some(([lng, v]) => business.enabledLanguages.includes(lng) && v.body.trim());
  const usesOther = (kind) => !written(kind) && written(KINDS.find((k) => k !== kind));

  return (
    <>
      <PageHeader title={t('nav.awayMessages')} description={t('away.subtitle')} />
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
          {save.error && <Alert tone="error">{errorMessage(t, save.error)}</Alert>}

          <Card>
            <CardHeader
              title={<span className="flex items-center gap-2"><Plane className="size-5 text-emerald-600" aria-hidden />{t('away.manualTitle')}</span>}
              description={t('away.manualDescription')}
              actions={<Toggle checked={form.manualOn} onChange={(v) => setForm((f) => ({ ...f, manualOn: v }))} disabled={disabled} label={t('away.manualTitle')} />}
            />
            {form.manualOn && (
              <CardBody className="flex flex-wrap items-end gap-3">
                <label className="text-xs font-medium text-slate-600">
                  {t('away.end.label')}
                  <Select value={form.manualEnd} disabled={disabled} onChange={(e) => setForm((f) => ({ ...f, manualEnd: e.target.value }))} className="mt-1 w-72! max-w-full">
                    {nextOpening && <option value="next">{t('away.end.next', { time: formatInZone(nextOpening, { timezone: data.timezone, language: i18n.language }) })}</option>}
                    <option value="date">{t('away.end.date')}</option>
                    <option value="manual">{t('away.end.manual')}</option>
                  </Select>
                </label>
                {form.manualEnd === 'date' && (
                  <label className="text-xs font-medium text-slate-600">
                    {t('away.until')}
                    <Input type="datetime-local" value={form.manualUntil} disabled={disabled} onChange={(e) => setForm((f) => ({ ...f, manualUntil: e.target.value }))} className="mt-1 w-60!" dir="ltr" />
                  </label>
                )}
                <p className="pb-2 text-sm text-slate-500">{form.manualEnd === 'manual' ? t('away.untilEmpty') : missingDate ? t('away.end.pickDate') : t('away.untilHint')}</p>
              </CardBody>
            )}
          </Card>

          <Card>
            <CardHeader
              title={<span className="flex items-center gap-2"><Timer className="size-5 text-emerald-600" aria-hidden />{t('away.intervalTitle')}</span>}
              description={t('away.intervalDescription')}
              actions={
                <Select value={form.interval} disabled={disabled} onChange={(e) => setForm((f) => ({ ...f, interval: Number(e.target.value) }))} className="w-40!" aria-label={t('away.intervalTitle')}>
                  {[...new Set([...INTERVALS, form.interval])].sort((a, b) => a - b).map((m) => (
                    <option key={m} value={m}>{m % 60 === 0 ? t('away.hours', { count: m / 60 }) : t('away.minutes', { count: m })}</option>
                  ))}
                </Select>
              }
            />
          </Card>

          {/* M10: FAQs and keyword rules while closed or away */}
          <Card>
            <CardHeader
              title={<span className="flex items-center gap-2"><MessageCircleQuestion className="size-5 text-emerald-600" aria-hidden />{t('away.repliesTitle')}</span>}
              description={!form.repliesWhenClosed ? t('away.repliesOff') : data.assistantNote ? t('away.repliesOnAi') : t('away.repliesOn')}
              actions={<Toggle checked={form.repliesWhenClosed} onChange={(v) => setForm((f) => ({ ...f, repliesWhenClosed: v }))} disabled={disabled} label={t('away.repliesTitle')} />}
            />
          </Card>

          {KINDS.map((kind) => (
            <section key={kind} className="space-y-3">
              <div className="flex items-center gap-2">
                <Moon className="size-5 text-emerald-600" aria-hidden />
                <div>
                  <h2 className="text-base font-semibold text-slate-900">{t(`away.kind.${kind}.title`)}</h2>
                  <p className="text-sm text-slate-500">{t(`away.kind.${kind}.description`)}</p>
                </div>
              </div>
              {kind === 'out_of_hours' && !data.settings.hoursEnabled && !(written(kind) && !written('manual_away')) && (
                <Alert tone="info">
                  {t('away.noHoursYet')}{' '}
                  <Link to={`/b/${businessId}/working-hours`} className="font-medium underline">{t('nav.workingHours')}</Link>
                </Alert>
              )}
              {usesOther(kind) && <Alert tone="info">{t(`away.usesOther.${kind}`)}</Alert>}
              {!written('out_of_hours') && !written('manual_away') && <Alert tone="warning">{t('away.noText')}</Alert>}
              {Object.entries(form.texts[kind]).map(([lng, value]) => (
                <AwayTextCard
                  key={lng}
                  kind={kind}
                  language={lng}
                  value={value}
                  business={business}
                  examples={data.examples[lng]}
                  note={form.repliesWhenClosed ? data.assistantNote?.[lng] : null}
                  disabled={disabled}
                  onChange={(patch) => updateText(kind, lng, patch)}
                />
              ))}
            </section>
          ))}

          {!disabled && (
            <div className="flex items-center justify-end gap-3">
              {flash && <span className="me-auto text-sm text-emerald-700" role="status">{flash}</span>}
              <Button type="submit" disabled={missingDate} loading={save.isPending}>{save.isPending ? t('common.saving') : t('common.save')}</Button>
            </div>
          )}
        </form>
      </div>
    </>
  );
}

function AwayTextCard({ kind, language, value, business, examples, note, disabled, onChange }) {
  const { t } = useTranslation();
  const textarea = useRef(null);
  const empty = !value.body.trim();
  const preview = useMemo(
    () => fillTemplate(value.body, {
      customer_name: t('welcome.exampleName', { lng: language }),
      business_name: business.name,
      opens_at: examples?.opens_at ?? '',
      away_until: examples?.away_until ?? '',
    }),
    [value.body, business.name, language, examples, t],
  );
  const insert = (key) => {
    const el = textarea.current;
    const token = `{{${key}}}`;
    const start = el?.selectionStart ?? value.body.length;
    const end = el?.selectionEnd ?? value.body.length;
    onChange({ body: value.body.slice(0, start) + token + value.body.slice(end) });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span lang={language}>{t(`languages.${language}`)}</span>
            {language === business.defaultLanguage && <Badge tone="info">{t('welcome.defaultBadge')}</Badge>}
            {!business.enabledLanguages.includes(language) && <Badge tone="warning">{t('welcome.notEnabledBadge')}</Badge>}
          </span>
        }
        description={empty ? t('away.emptyHint') : value.isEnabled ? t('away.activeHint') : t('welcome.pausedHint')}
        actions={<Toggle checked={value.isEnabled} onChange={(v) => onChange({ isEnabled: v })} disabled={disabled} label={t('welcome.toggleLabel', { language: t(`languages.${language}`) })} />}
      />
      <CardBody className="grid gap-5 lg:grid-cols-2">
        <div>
          <label htmlFor={`away-${kind}-${language}`} className="sr-only">{t('welcome.textLabel')}</label>
          <Textarea
            id={`away-${kind}-${language}`}
            ref={textarea}
            rows={4}
            dir={RTL.has(language) ? 'rtl' : 'ltr'}
            lang={language}
            maxLength={MAX_LENGTH}
            value={value.body}
            disabled={disabled}
            placeholder={EXAMPLES[kind][language]}
            onChange={(e) => onChange({ body: e.target.value })}
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {PLACEHOLDERS[kind].map((key) => (
              <button
                key={key}
                type="button"
                disabled={disabled}
                onClick={() => insert(key)}
                className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                + {t(`away.placeholders.${key}`)}
              </button>
            ))}
            {empty && !disabled && (
              <button
                type="button"
                onClick={() => onChange({ body: EXAMPLES[kind][language] })}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50"
              >
                <Sparkles className="size-3.5" aria-hidden />{t('welcome.useExample')}
              </button>
            )}
            <span className="ms-auto text-xs tabular-nums text-slate-400">{value.body.length}/{MAX_LENGTH}</span>
          </div>
        </div>
        <div className="rounded-md bg-[#efeae2] p-4">
          <p className="mb-2 text-xs font-medium text-slate-500">{t('welcome.previewTitle')}</p>
          {empty ? (
            <p className="text-sm text-slate-500 italic">{t('welcome.previewEmpty')}</p>
          ) : (
            <div className="ms-auto max-w-[85%] rounded-lg bg-[#d9fdd3] px-3 py-2 shadow-sm">
              <p className="text-sm break-words whitespace-pre-wrap text-slate-900" dir="auto" lang={language}>{preview}{note ? `\n\n${note}` : ''}</p>
            </div>
          )}
          {!empty && note && <p className="mt-2 text-xs text-slate-500">{t('away.noteHint')}</p>}
        </div>
      </CardBody>
    </Card>
  );
}

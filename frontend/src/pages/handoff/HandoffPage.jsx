// Human handoff (M12): what happens when the bot hands a chat to a person.
//
// A chat goes to a person when someone presses "Take over", replies in the
// inbox, or when the customer writes a keyword of a "hand over" rule. This
// page sets, for all numbers or one number:
//   - the message the customer gets at that moment (per language)
//   - when the bot answers again if nobody from the team replies
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Copy, Headset, Layers, Smartphone, Undo2 } from 'lucide-react';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Card, CardBody, CardFooter, CardHeader } from '../../components/ui/Card.jsx';
import { Select, Textarea } from '../../components/ui/Input.jsx';
import { Toggle } from '../../components/ui/Toggle.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.jsx';
import { useCurrentBusiness } from '../../features/businesses/useBusinesses.js';
import { useWhatsAppAccounts } from '../../features/whatsapp/useWhatsApp.js';
import { useScopedSettings } from '../../features/whatsapp/useScopedSettings.js';
import { useSelectedNumber } from '../../features/whatsapp/useSelectedNumber.js';
import { useHandoffOwn, useHandoffSettings, useHandoffShared, useSaveHandoff } from '../../features/handoff/useHandoff.js';
import { LANGUAGES } from '../../i18n/index.js';
import { errorMessage } from '../../lib/errors.js';

const RTL = new Set(['ar', 'ar-TN']);
const MAX_LENGTH = 1000;
const RESUME_CHOICES = [null, 1, 2, 4, 8, 12, 24, 48];

function languagesToShow(business, messages) {
  const shown = LANGUAGES.filter((l) => business.enabledLanguages.includes(l) || messages[l]);
  return [business.defaultLanguage, ...shown.filter((l) => l !== business.defaultLanguage)].filter((l) => shown.includes(l));
}

export function HandoffPage() {
  const { t } = useTranslation();
  const { businessId, business, canManage } = useCurrentBusiness();
  const { accountId, query } = useScopedSettings(businessId, useHandoffSettings);

  return (
    <>
      <PageHeader title={t('handoffPage.title')} description={t('handoffPage.description')} />
      {query.isPending || !business ? (
        <div className="flex justify-center p-10"><Spinner /></div>
      ) : query.error ? (
        <Alert tone="error">{errorMessage(t, query.error)}</Alert>
      ) : (
        <div className="space-y-6">
          <HowItWorks businessId={businessId} />
          <Scope businessId={businessId} accountId={accountId} data={query.data} canManage={canManage} />
          {query.data.numbers && query.data.numbers.length > 1 && <NumbersList businessId={businessId} numbers={query.data.numbers} />}
          <SettingsForm key={`${accountId ?? 'shared'}-${query.dataUpdatedAt}`} businessId={businessId} business={business} accountId={accountId} data={query.data} canManage={canManage} />
        </div>
      )}
    </>
  );
}

function HowItWorks({ businessId }) {
  const { t } = useTranslation();
  return (
    <Card>
      <CardBody className="flex gap-3 text-sm text-slate-600">
        <Headset className="mt-0.5 size-5 shrink-0 text-emerald-600" aria-hidden />
        <div className="space-y-1">
          <p>{t('handoffPage.how1')}</p>
          <p>
            {t('handoffPage.how2')}{' '}
            <Link to={`/b/${businessId}/keyword-rules`} className="font-medium text-emerald-700 underline">{t('handoffPage.how2Link')}</Link>
          </p>
          <p>{t('handoffPage.how3')}</p>
        </div>
      </CardBody>
    </Card>
  );
}

// Which number's settings are shown, and the switch between shared and own settings.
function Scope({ businessId, accountId, data, canManage }) {
  const { t } = useTranslation();
  const { data: accounts } = useWhatsAppAccounts(businessId);
  const [, setSelected] = useSelectedNumber(businessId);
  const own = useHandoffOwn(businessId, accountId);
  const shared = useHandoffShared(businessId, accountId);
  const [confirm, setConfirm] = useState(false);
  const several = accounts && accounts.length > 1;
  const account = accounts?.find((a) => a.id === accountId);
  if (!several && !account) return null;

  return (
    <Card>
      <CardBody className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {account ? <Smartphone className="size-5 shrink-0 text-emerald-600" aria-hidden /> : <Layers className="size-5 shrink-0 text-slate-500" aria-hidden />}
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-900">
              {account ? t('availability.editingNumber', { label: account.label }) : t('availability.editingShared')}
            </p>
            <p className="text-sm text-slate-500">
              {account ? (data.scope.usesShared ? t('handoffPage.numberUsesShared') : t('handoffPage.numberHasOwn')) : t('handoffPage.sharedHint')}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {several && (
            <Select value={accountId ?? ''} onChange={(e) => setSelected(e.target.value || null)} className="w-48!" aria-label={t('availability.scopeLabel')}>
              <option value="">{t('topbar.allNumbers')}</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </Select>
          )}
          {account && canManage && (data.scope.usesShared ? (
            <Button size="sm" variant="secondary" loading={own.isPending} onClick={() => own.mutate()}>
              <Copy className="size-4" aria-hidden />{t('availability.useOwn')}
            </Button>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>
              <Undo2 className="size-4" aria-hidden />{t('availability.useShared')}
            </Button>
          ))}
        </div>
        {(own.error || shared.error) && <Alert tone="error" className="w-full">{errorMessage(t, own.error || shared.error)}</Alert>}
      </CardBody>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={() => shared.mutate(undefined, { onSuccess: () => setConfirm(false) })}
        loading={shared.isPending}
        title={t('availability.useSharedTitle')}
        description={t('handoffPage.useSharedDescription', { label: account?.label ?? '' })}
        confirmLabel={t('availability.useShared')}
      />
    </Card>
  );
}

function NumbersList({ businessId, numbers }) {
  const { t } = useTranslation();
  const [, setSelected] = useSelectedNumber(businessId);
  return (
    <Card>
      <CardHeader title={t('handoffPage.numbersTitle')} description={t('handoffPage.numbersDescription')} />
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
                {n.autoResumeHours ? t('handoffPage.resumeAfter', { count: n.autoResumeHours }) : t('handoffPage.resumeNever')}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function SettingsForm({ businessId, business, accountId, data, canManage }) {
  const { t } = useTranslation();
  const save = useSaveHandoff(businessId, accountId);
  const readOnly = !canManage || (Boolean(accountId) && data.scope.usesShared);
  const [sendMessage, setSendMessage] = useState(data.settings.sendMessage);
  const [messages, setMessages] = useState(data.settings.messages);
  const [resume, setResume] = useState(data.settings.autoResumeHours);
  const [saved, setSaved] = useState(false);
  const languages = languagesToShow(business, data.settings.messages);
  useEffect(() => { if (saved) { const id = setTimeout(() => setSaved(false), 3000); return () => clearTimeout(id); } return undefined; }, [saved]);

  const submit = (e) => {
    e.preventDefault();
    const clean = Object.fromEntries(Object.entries(messages).map(([l, v]) => [l, v.trim()]).filter(([, v]) => v));
    save.mutate({ sendMessage, messages: clean, autoResumeHours: resume }, { onSuccess: () => setSaved(true) });
  };

  return (
    <form onSubmit={submit} className="space-y-6">
      {readOnly && canManage && <Alert tone="info">{t('handoffPage.readOnlyShared')}</Alert>}
      <Card>
        <CardHeader title={t('handoffPage.messageTitle')} description={t('handoffPage.messageDescription')} />
        <CardBody className="space-y-4">
          <label className="flex items-center gap-3 text-sm text-slate-700">
            <Toggle checked={sendMessage} onChange={setSendMessage} disabled={readOnly} label={t('handoffPage.sendMessage')} />
            {t('handoffPage.sendMessage')}
          </label>
          {sendMessage && languages.map((lng) => (
            <div key={lng}>
              <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor={`handoff-${lng}`}>
                <span lang={lng}>{t(`languages.${lng}`)}</span>
                {lng === business.defaultLanguage && <span className="ms-2 text-xs font-normal text-slate-400">{t('handoffPage.defaultLanguage')}</span>}
              </label>
              <Textarea
                id={`handoff-${lng}`}
                rows={2}
                maxLength={MAX_LENGTH}
                dir={RTL.has(lng) ? 'rtl' : 'ltr'}
                lang={lng}
                disabled={readOnly}
                value={messages[lng] ?? ''}
                placeholder={data.defaults[lng]}
                onChange={(e) => setMessages((m) => ({ ...m, [lng]: e.target.value }))}
              />
              {!messages[lng]?.trim() && <p className="mt-1 text-xs text-slate-500">{t('handoffPage.usesDefault')}</p>}
            </div>
          ))}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t('handoffPage.resumeTitle')} description={t('handoffPage.resumeDescription')} />
        <CardBody>
          <Select value={resume ?? ''} disabled={readOnly} onChange={(e) => setResume(e.target.value ? Number(e.target.value) : null)} className="max-w-xs" aria-label={t('handoffPage.resumeTitle')}>
            {RESUME_CHOICES.map((h) => (
              <option key={h ?? 'never'} value={h ?? ''}>{h ? t('handoffPage.resumeAfter', { count: h }) : t('handoffPage.resumeNever')}</option>
            ))}
          </Select>
        </CardBody>
        {!readOnly && (
          <CardFooter>
            {saved && <span className="text-sm text-emerald-700">{t('common.saved')}</span>}
            {save.error && <span className="text-sm text-red-700">{errorMessage(t, save.error)}</span>}
            <Button type="submit" loading={save.isPending}>{save.isPending ? t('common.saving') : t('common.save')}</Button>
          </CardFooter>
        )}
      </Card>
    </form>
  );
}

// Orders → Settings, for all numbers or one number: on/off, the bot's five
// messages in each language, and the words that start an order without the AI.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Smartphone } from 'lucide-react';
import { Card, CardBody, CardFooter, CardHeader } from '../../components/ui/Card.jsx';
import { Textarea } from '../../components/ui/Input.jsx';
import { Toggle } from '../../components/ui/Toggle.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { SettingsScope } from '../../components/numbers/SettingsScope.jsx';
import { useScopedSettings } from '../../features/whatsapp/useScopedSettings.js';
import { useSelectedNumber } from '../../features/whatsapp/useSelectedNumber.js';
import { useOrderSettings, useOrderSettingsOwn, useOrderSettingsShared, useSaveOrderSettings } from '../../features/orders/useOrders.js';
import { errorMessage } from '../../lib/errors.js';
import { KeywordsInput, languagesFor, RTL } from '../replies/parts.jsx';

const MAX_LENGTH = 1000;
const PLACEHOLDERS = {
  ask: ['customer_name', 'business_name'],
  ask_address: ['customer_name', 'business_name'],
  received: ['customer_name', 'business_name', 'order_number'],
  confirmed: ['customer_name', 'business_name', 'order_number'],
  rejected: ['customer_name', 'business_name', 'order_number', 'reason'],
};
const KINDS = Object.keys(PLACEHOLDERS);

export function OrderSettings({ businessId, business, canManage }) {
  const { t } = useTranslation();
  const { accountId, query } = useScopedSettings(businessId, useOrderSettings);
  if (query.isPending) return <div className="flex justify-center p-10"><Spinner /></div>;
  if (query.error) return <Alert tone="error">{errorMessage(t, query.error)}</Alert>;
  const { data } = query;
  return (
    <div className="space-y-6">
      <Scope businessId={businessId} accountId={accountId} data={data} canManage={canManage} />
      {data.numbers?.length > 1 && <NumbersList businessId={businessId} numbers={data.numbers} />}
      {/* A new form per scope, not per refetch: that would drop "Saved" and unsaved edits. */}
      <SettingsForm key={`${accountId ?? 'shared'}-${data.scope.usesShared}`} businessId={businessId} business={business} accountId={accountId} data={data} canManage={canManage} />
    </div>
  );
}

function Scope({ businessId, accountId, data, canManage }) {
  const own = useOrderSettingsOwn(businessId, accountId);
  const shared = useOrderSettingsShared(businessId, accountId);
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

function NumbersList({ businessId, numbers }) {
  const { t } = useTranslation();
  const [, setSelected] = useSelectedNumber(businessId);
  return (
    <Card>
      <CardHeader title={t('ordersPage.numbersTitle')} description={t('ordersPage.numbersDescription')} />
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

function SettingsForm({ businessId, business, accountId, data, canManage }) {
  const { t } = useTranslation();
  const save = useSaveOrderSettings(businessId, accountId);
  const readOnly = !canManage || (Boolean(accountId) && data.scope.usesShared);
  const [form, setForm] = useState(data.settings);
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (saved) { const id = setTimeout(() => setSaved(false), 3000); return () => clearTimeout(id); } return undefined; }, [saved]);

  const setText = (kind, language, text) => setForm((f) => ({ ...f, messages: { ...f.messages, [kind]: { ...f.messages[kind], [language]: text } } }));
  const submit = (e) => {
    e.preventDefault();
    save.mutate(form, { onSuccess: () => setSaved(true) });
  };

  return (
    <form onSubmit={submit} className="space-y-6" noValidate>
      {!canManage && <Alert tone="info">{t('common.readOnly')}</Alert>}
      {readOnly && canManage && <Alert tone="info">{t('floodPage.readOnlyShared')}</Alert>}
      <Card>
        <CardHeader title={t('ordersPage.enableTitle')} description={t('ordersPage.enableDescription')} />
        <CardBody>
          <label className="flex items-center gap-3 text-sm text-slate-700">
            <Toggle checked={form.enabled} onChange={(enabled) => setForm((f) => ({ ...f, enabled }))} disabled={readOnly} label={t('ordersPage.enabled')} />
            {t('ordersPage.enabled')}
          </label>
          {!form.enabled && <p className="mt-3 text-sm text-slate-500">{t('ordersPage.offHandoff')}</p>}
        </CardBody>
      </Card>

      {form.enabled && KINDS.map((kind) => (
        <MessageCard key={kind} kind={kind} business={business} value={form.messages[kind]} saved={data.settings.messages[kind]} defaults={defaultsFor(kind, form, data, business)} readOnly={readOnly} onChange={setText} />
      ))}

      <Card>
        {form.enabled && (
          <>
            <CardHeader title={t('ordersPage.wordsTitle')} description={t('ordersPage.wordsDescription')} />
            <CardBody>
              <label htmlFor="order-words" className="sr-only">{t('ordersPage.wordsTitle')}</label>
              <KeywordsInput id="order-words" value={form.keywords} onChange={(keywords) => setForm((f) => ({ ...f, keywords }))} disabled={readOnly} />
            </CardBody>
          </>
        )}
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

// What is sent when a text is empty (shown in grey). "Only the address is
// missing" uses the business's own first question before the platform's text.
function defaultsFor(kind, form, data, business) {
  const defaults = data.defaults[kind];
  if (kind !== 'ask_address') return defaults;
  const own = (lng) => form.messages.ask[lng]?.trim();
  return Object.fromEntries(Object.keys(defaults).map((lng) => [lng, own(lng) || own(business.defaultLanguage) || defaults[lng]]));
}

function MessageCard({ kind, business, value, saved, defaults, readOnly, onChange }) {
  const { t } = useTranslation();
  return (
    <Card>
      <CardHeader title={t(`ordersPage.messages.${kind}.title`)} description={t(`ordersPage.messages.${kind}.description`)} />
      <CardBody className="space-y-4">
        {languagesFor(business, Object.keys(saved)).map((lng) => (
          <div key={lng}>
            <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor={`order-${kind}-${lng}`}>
              <span lang={lng}>{t(`languages.${lng}`)}</span>
              {lng === business.defaultLanguage && <span className="ms-2 text-xs font-normal text-slate-400">{t('floodPage.defaultLanguage')}</span>}
            </label>
            <Textarea
              id={`order-${kind}-${lng}`}
              rows={2}
              maxLength={MAX_LENGTH}
              dir={RTL.has(lng) ? 'rtl' : 'ltr'}
              lang={lng}
              disabled={readOnly}
              value={value[lng] ?? ''}
              placeholder={defaults[lng]}
              onChange={(e) => onChange(kind, lng, e.target.value)}
            />
          </div>
        ))}
        <p className="text-xs text-slate-500">
          {t('ordersPage.placeholders')}{' '}
          {PLACEHOLDERS[kind].map((p) => <code key={p} dir="ltr" className="me-1.5 rounded bg-slate-100 px-1 py-0.5">{`{{${p}}}`}</code>)}
        </p>
      </CardBody>
    </Card>
  );
}

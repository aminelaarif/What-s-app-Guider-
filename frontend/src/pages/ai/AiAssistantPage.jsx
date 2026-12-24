// AI assistant: how n8n reads customer messages with Google Gemini.
//
// For every text message, n8n's Gemini node reads what the customer wants
// (intent), which language they write in, and writes the reply itself from
// the number's FAQs, keyword rules, business description and opening hours
// (all sent in the webhook). A keyword rule's own text is sent word for word.
// When Gemini is off, slow or out of free quota, n8n falls back to keywords.
//
// Settings are per WhatsApp number, like the other automation pages: the
// shared settings ("All numbers") apply to every number without its own.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Layers, ShieldAlert, Smartphone, Sparkles, Undo2 } from 'lucide-react';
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
import { useAiOwn, useAiSettings, useAiShared, useSaveAiSettings } from '../../features/ai/useAi.js';
import { errorMessage } from '../../lib/errors.js';
import { TestMatchCard } from '../replies/TestMatchCard.jsx';
import { AiHealthCard } from './AiHealthCard.jsx';

const MAX_TEXT = 2000;
const CONFIDENCE_CHOICES = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95];

export function AiAssistantPage() {
  const { t } = useTranslation();
  const { businessId, business, canManage, isPending: roleLoading } = useCurrentBusiness();
  const { accountId, query } = useScopedSettings(businessId, useAiSettings);

  if (!roleLoading && !canManage) {
    return (
      <>
        <PageHeader title={t('aiPage.title')} description={t('aiPage.description')} />
        <Alert tone="info">{t('aiPage.managersOnly')}</Alert>
      </>
    );
  }

  return (
    <>
      <PageHeader title={t('aiPage.title')} description={t('aiPage.description')} />
      {query.isPending || !business ? (
        <div className="flex justify-center p-10"><Spinner /></div>
      ) : query.error ? (
        <Alert tone="error">{errorMessage(t, query.error)}</Alert>
      ) : (
        <div className="space-y-6">
          <HowItWorks />
          <Scope businessId={businessId} accountId={accountId} data={query.data} canManage={canManage} />
          {query.data.numbers && query.data.numbers.length > 1 && <NumbersList businessId={businessId} numbers={query.data.numbers} />}
          <SettingsForm key={`${accountId ?? 'shared'}-${query.dataUpdatedAt}`} businessId={businessId} accountId={accountId} data={query.data} canManage={canManage} />
          <AiHealthCard businessId={businessId} accountId={accountId} aiEnabled={query.data.settings.enabled} />
          <TestMatchCard businessId={businessId} business={business} />
        </div>
      )}
    </>
  );
}

function HowItWorks() {
  const { t } = useTranslation();
  return (
    <Card>
      <CardBody className="space-y-3 text-sm text-slate-600">
        <div className="flex gap-3">
          <Sparkles className="mt-0.5 size-5 shrink-0 text-violet-600" aria-hidden />
          <div className="space-y-1">
            <p>{t('aiPage.how1')}</p>
            <p>{t('aiPage.how2')}</p>
            <p>{t('aiPage.how3')}</p>
          </div>
        </div>
        <div className="flex gap-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-900">
          <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
          <p>{t('aiPage.privacy')}</p>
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
  const own = useAiOwn(businessId, accountId);
  const shared = useAiShared(businessId, accountId);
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
              {account ? (data.scope.usesShared ? t('aiPage.numberUsesShared') : t('aiPage.numberHasOwn')) : t('aiPage.sharedHint')}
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
        description={t('aiPage.useSharedDescription', { label: account?.label ?? '' })}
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
      <CardHeader title={t('aiPage.numbersTitle')} description={t('aiPage.numbersDescription')} />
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
              <span className="ms-auto text-sm text-slate-500">{n.enabled ? t('aiPage.aiOn') : t('aiPage.aiOff')}</span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function SettingsForm({ businessId, accountId, data, canManage }) {
  const { t } = useTranslation();
  const save = useSaveAiSettings(businessId, accountId);
  const readOnly = !canManage || (Boolean(accountId) && data.scope.usesShared);
  const [form, setForm] = useState(data.settings);
  const [saved, setSaved] = useState(false);
  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));
  useEffect(() => { if (saved) { const id = setTimeout(() => setSaved(false), 3000); return () => clearTimeout(id); } return undefined; }, [saved]);

  const toggleField = (field) => setForm((f) => ({
    ...f,
    extractFields: f.extractFields.includes(field) ? f.extractFields.filter((x) => x !== field) : [...f.extractFields, field],
  }));

  const submit = (e) => {
    e.preventDefault();
    save.mutate({
      enabled: form.enabled,
      businessDescription: form.businessDescription.trim(),
      instructions: form.instructions.trim(),
      minConfidence: form.minConfidence,
      handoffWhenUnsure: form.handoffWhenUnsure,
      extractFields: form.extractFields,
    }, { onSuccess: () => setSaved(true) });
  };

  return (
    <form onSubmit={submit} className="space-y-6">
      {readOnly && canManage && <Alert tone="info">{t('aiPage.readOnlyShared')}</Alert>}
      <Card>
        <CardHeader title={t('aiPage.settingsTitle')} description={t('aiPage.settingsDescription')} />
        <CardBody className="space-y-5">
          <label className="flex items-center gap-3 text-sm text-slate-700">
            <Toggle checked={form.enabled} onChange={set('enabled')} disabled={readOnly} label={t('aiPage.enabled')} />
            <span>
              <span className="block font-medium">{t('aiPage.enabled')}</span>
              <span className="block text-slate-500">{form.enabled ? t('aiPage.enabledHint') : t('aiPage.disabledHint')}</span>
            </span>
          </label>

          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="ai-description">{t('aiPage.businessDescription')}</label>
            <Textarea
              id="ai-description" rows={3} maxLength={MAX_TEXT} dir="auto" disabled={readOnly}
              value={form.businessDescription} placeholder={t('aiPage.businessDescriptionPlaceholder')}
              onChange={(e) => set('businessDescription')(e.target.value)}
            />
            <p className="mt-1 text-xs text-slate-500">{t('aiPage.businessDescriptionHint')}</p>
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="ai-instructions">{t('aiPage.instructions')}</label>
            <Textarea
              id="ai-instructions" rows={3} maxLength={MAX_TEXT} dir="auto" disabled={readOnly}
              value={form.instructions} placeholder={t('aiPage.instructionsPlaceholder')}
              onChange={(e) => set('instructions')(e.target.value)}
            />
            <p className="mt-1 text-xs text-slate-500">{t('aiPage.instructionsHint')}</p>
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="ai-confidence">{t('aiPage.minConfidence')}</label>
            <Select id="ai-confidence" value={form.minConfidence} disabled={readOnly} onChange={(e) => set('minConfidence')(Number(e.target.value))} className="max-w-xs">
              {[...new Set([...CONFIDENCE_CHOICES, form.minConfidence])].sort((a, b) => a - b).map((v) => (
                <option key={v} value={v}>{t('aiPage.confidenceOption', { value: Math.round(v * 100) })}</option>
              ))}
            </Select>
            <p className="mt-1 text-xs text-slate-500">{t('aiPage.minConfidenceHint')}</p>
          </div>

          <label className="flex items-center gap-3 text-sm text-slate-700">
            <Toggle checked={form.handoffWhenUnsure} onChange={set('handoffWhenUnsure')} disabled={readOnly} label={t('aiPage.handoffWhenUnsure')} />
            <span>
              <span className="block font-medium">{t('aiPage.handoffWhenUnsure')}</span>
              <span className="block text-slate-500">{t('aiPage.handoffWhenUnsureHint')}</span>
            </span>
          </label>

          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-slate-700">{t('aiPage.extractFields')}</legend>
            <p className="mb-2 text-xs text-slate-500">{t('aiPage.extractFieldsHint')}</p>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {data.extractFields.map((field) => (
                <label key={field} className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox" disabled={readOnly} checked={form.extractFields.includes(field)} onChange={() => toggleField(field)}
                    className="size-4 rounded border-slate-300 accent-emerald-600"
                  />
                  {t(`ai.fields.${field}`)}
                </label>
              ))}
            </div>
          </fieldset>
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

// Chat menus (M11): "1️⃣ Prices  2️⃣ Book  3️⃣ Talk to someone", for all
// numbers or one number. On the left the settings, on the right the menu as
// the customer gets it.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Card, CardBody, CardFooter, CardHeader } from '../../components/ui/Card.jsx';
import { Textarea } from '../../components/ui/Input.jsx';
import { Toggle } from '../../components/ui/Toggle.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { cn } from '../../components/ui/cn.js';
import { SettingsScope } from '../../components/numbers/SettingsScope.jsx';
import { NumbersList } from '../../components/numbers/NumbersList.jsx';
import { useCurrentBusiness } from '../../features/businesses/useBusinesses.js';
import { useScopedSettings } from '../../features/whatsapp/useScopedSettings.js';
import { useChatMenu, useChatMenuOwn, useChatMenuShared, useSaveChatMenu } from '../../features/menus/useChatMenu.js';
import { useOrderSettings } from '../../features/orders/useOrders.js';
import { useReplyItems } from '../../features/replies/useReplies.js';
import { errorMessage } from '../../lib/errors.js';
import { KeywordsInput, languagesFor, RTL } from '../replies/parts.jsx';
import { MenuPreview } from './MenuPreview.jsx';
import { OptionsEditor } from './OptionsEditor.jsx';
import { missingIn, usedLanguages } from './menuTree.js';

export function ChatMenusPage() {
  const { t } = useTranslation();
  const { businessId, business, canManage } = useCurrentBusiness();
  const { accountId, query } = useScopedSettings(businessId, useChatMenu);
  return (
    <>
      <PageHeader title={t('nav.menus')} description={t('menuPage.description')} />
      {query.error ? <Alert tone="error">{errorMessage(t, query.error)}</Alert>
        : query.isPending || !business ? <div className="flex justify-center p-10"><Spinner /></div>
          : <MenuSettings businessId={businessId} business={business} accountId={accountId} data={query.data} canManage={canManage} />}
    </>
  );
}

function MenuSettings({ businessId, business, accountId, data, canManage }) {
  const { t } = useTranslation();
  const own = useChatMenuOwn(businessId, accountId);
  const shared = useChatMenuShared(businessId, accountId);
  return (
    <div className="space-y-6">
      <SettingsScope
        businessId={businessId}
        accountId={accountId}
        usesShared={data.scope.usesShared}
        canManage={canManage}
        own={own}
        shared={shared}
        texts={{
          shared: 'menuPage.sharedHint',
          usesShared: 'menuPage.numberUsesShared',
          hasOwn: 'menuPage.numberHasOwn',
          useSharedDescription: 'menuPage.useSharedDescription',
        }}
      />
      {data.numbers?.length > 1 && <NumbersList businessId={businessId} numbers={data.numbers} title={t('menuPage.numbersTitle')} description={t('menuPage.numbersDescription')} />}
      {/* A new form per scope, not per refetch: that would drop "Saved" and unsaved edits. */}
      <MenuForm key={`${accountId ?? 'shared'}-${data.scope.usesShared}`} businessId={businessId} business={business} accountId={accountId} data={data} canManage={canManage} />
    </div>
  );
}

// FAQs that answer on this number (all numbers' and its own), switched on.
function useFaqs(businessId, business, accountId) {
  const { data = [] } = useReplyItems(businessId, 'faqs');
  const inLanguage = (faq, language) => [language, business.defaultLanguage].map((l) => faq.translations.find((x) => x.language === l)).find(Boolean) ?? faq.translations[0];
  return data
    .filter((f) => f.isEnabled && (!f.accountId || f.accountId === accountId))
    .map((f) => ({
      id: f.id,
      label: inLanguage(f, business.defaultLanguage)?.question ?? '—',
      answer: (language) => inLanguage(f, language)?.answer ?? '',
    }));
}

function MenuForm({ businessId, business, accountId, data, canManage }) {
  const { t } = useTranslation();
  const save = useSaveChatMenu(businessId, accountId);
  const orders = useOrderSettings(businessId, accountId);
  const faqs = useFaqs(businessId, business, accountId);
  const readOnly = !canManage || (Boolean(accountId) && data.scope.usesShared);
  const [form, setForm] = useState(data.settings);
  const [language, setLanguage] = useState(business.defaultLanguage);
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (saved) { const id = setTimeout(() => setSaved(false), 3000); return () => clearTimeout(id); } return undefined; }, [saved]);

  const change = (patch) => { setForm((f) => ({ ...f, ...patch })); if (save.error) save.reset(); };
  const submit = (e) => {
    e.preventDefault();
    save.mutate(form, { onSuccess: () => setSaved(true) });
  };
  const ctx = {
    language,
    defaultLanguage: business.defaultLanguage,
    faqs,
    ordersOn: orders.data?.settings.enabled ?? true,
    readOnly,
    errors: save.error?.fieldErrors?.() ?? {},
  };
  const languages = languagesFor(business, usedLanguages(data.settings));
  const when = [['showOnGreeting', false], ['showWhenLost', false], ['handoffWhenLost', !form.showWhenLost]];

  return (
    <form onSubmit={submit} className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]" noValidate>
      <div className="space-y-6">
        {!canManage && <Alert tone="info">{t('common.readOnly')}</Alert>}
        {readOnly && canManage && <Alert tone="info">{t('floodPage.readOnlyShared')}</Alert>}
        <Card>
          <CardBody>
            <label className="flex items-center gap-3 text-sm font-medium text-slate-900">
              <Toggle checked={form.enabled} onChange={(enabled) => change({ enabled })} disabled={readOnly} label={t('menuPage.enabled')} />
              {t('menuPage.enabled')}
            </label>
            <p className="mt-2 text-sm text-slate-500">{t('menuPage.enabledHint')}</p>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title={t('menuPage.optionsTitle')} description={t('menuPage.optionsDescription')} />
          <CardBody className="space-y-5">
            {languages.length > 1 && <LanguageTabs form={form} business={business} languages={languages} value={language} onChange={setLanguage} />}
            <div>
              <label htmlFor="menu-header" className="mb-1.5 block text-sm font-medium text-slate-700">{t('menuPage.header')}</label>
              <Textarea
                id="menu-header"
                rows={2}
                maxLength={500}
                lang={language}
                dir={RTL.has(language) ? 'rtl' : 'ltr'}
                disabled={readOnly}
                value={form.header[language] ?? ''}
                placeholder={form.header[business.defaultLanguage]?.trim() || data.defaults.header[language]}
                onChange={(e) => change({ header: { ...form.header, [language]: e.target.value } })}
              />
              <p className="mt-1.5 text-xs text-slate-500">
                {t('ordersPage.placeholders')}{' '}
                {['customer_name', 'business_name'].map((p) => <code key={p} dir="ltr" className="me-1.5 rounded bg-slate-100 px-1 py-0.5">{`{{${p}}}`}</code>)}
              </p>
            </div>
            <OptionsEditor items={form.items} onChange={(items) => change({ items })} ctx={ctx} />
          </CardBody>
        </Card>

        <Card>
          <CardHeader title={t('menuPage.whenTitle')} description={t('menuPage.whenDescription')} />
          <CardBody className="space-y-5">
            <div>
              <label htmlFor="menu-words" className="mb-1.5 block text-sm font-medium text-slate-700">{t('menuPage.words')}</label>
              <KeywordsInput id="menu-words" value={form.keywords} onChange={(keywords) => change({ keywords })} disabled={readOnly} />
            </div>
            {when.map(([key, off]) => (
              <div key={key} className="flex items-start gap-3">
                <Toggle id={`menu-${key}`} checked={form[key] && !off} onChange={(on) => change({ [key]: on })} disabled={readOnly || off} label={t(`menuPage.when.${key}.title`)} />
                <label htmlFor={`menu-${key}`} className="text-sm">
                  <span className="block font-medium text-slate-800">{t(`menuPage.when.${key}.title`)}</span>
                  <span className="block text-slate-500">{t(`menuPage.when.${key}.description`)}</span>
                </label>
              </div>
            ))}
          </CardBody>
          {!readOnly && (
            <CardFooter>
              {saved && <span className="text-sm text-emerald-700">{t('common.saved')}</span>}
              {save.error && <span className="text-sm text-red-700">{errorMessage(t, save.error)}</span>}
              <Button type="submit" loading={save.isPending}>{save.isPending ? t('common.saving') : t('common.save')}</Button>
            </CardFooter>
          )}
        </Card>
      </div>

      <div className="lg:sticky lg:top-20">
        <MenuPreview menu={form} defaults={data.defaults} language={language} defaultLanguage={business.defaultLanguage} business={business} faqs={faqs} />
      </div>
    </form>
  );
}

function LanguageTabs({ form, business, languages, value, onChange }) {
  const { t } = useTranslation();
  const missing = missingIn(form, value);
  return (
    <div>
      <div role="group" aria-label={t('menuPage.languageLabel')} className="flex flex-wrap gap-1.5">
        {languages.map((l) => (
          <button
            key={l}
            type="button"
            aria-pressed={l === value}
            onClick={() => onChange(l)}
            className={cn('flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm', l === value ? 'border-emerald-600 bg-emerald-50 font-medium text-emerald-900' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100')}
          >
            <span lang={l}>{t(`languages.${l}`)}</span>
            {missingIn(form, l) > 0 && <span className="size-1.5 rounded-full bg-amber-500" title={t('menuPage.missingDot')} />}
          </button>
        ))}
      </div>
      {missing > 0 && <p className="mt-2 text-xs text-amber-800">{t('menuPage.missing', { count: missing, language: t(`languages.${business.defaultLanguage}`) })}</p>}
    </div>
  );
}

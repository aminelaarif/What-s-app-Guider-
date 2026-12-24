// Welcome messages (M8). The business writes one welcome per language. A new
// customer gets it once, on the first message they send to each WhatsApp
// number, in their language (see "How it works" on the page).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Hand, Languages, ListOrdered, Sparkles } from 'lucide-react';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Card, CardBody, CardFooter, CardHeader } from '../../components/ui/Card.jsx';
import { Textarea } from '../../components/ui/Input.jsx';
import { Toggle } from '../../components/ui/Toggle.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { useWhatsAppAccounts } from '../../features/whatsapp/useWhatsApp.js';
import { NumberPills } from '../../components/numbers/NumberPills.jsx';
import { useCurrentBusiness } from '../../features/businesses/useBusinesses.js';
import { fillPlaceholders, useSaveWelcomeMessages, useWelcomeMessages } from '../../features/welcome/useWelcomeMessages.js';
import { LANGUAGES } from '../../i18n/index.js';
import { errorMessage } from '../../lib/errors.js';

const MAX_LENGTH = 1000;
const PLACEHOLDERS = ['customer_name', 'business_name'];
const RTL = new Set(['ar', 'ar-TN']);
// Starting points a business can adapt. Kept here, not in the translation
// files, because i18next would try to fill the {{…}} placeholders itself.
const EXAMPLES = {
  'ar-TN': 'عسلامة {{customer_name}} 👋 مرحبا بيك في {{business_name}}! كيفاش نجموا نعاونوك؟',
  ar: 'مرحبًا {{customer_name}} 👋 أهلًا بك في {{business_name}}! كيف يمكننا مساعدتك؟',
  fr: 'Bonjour {{customer_name}} 👋 Bienvenue chez {{business_name}} ! Comment pouvons-nous vous aider ?',
  en: 'Hi {{customer_name}} 👋 Welcome to {{business_name}}! How can we help you?',
};

// Languages shown: the business's enabled ones, plus any that still have a
// saved text (so turning a language off in Settings never hides a message).
function languagesToShow(business, items) {
  const saved = items.map((i) => i.language);
  const shown = LANGUAGES.filter((l) => business.enabledLanguages.includes(l) || saved.includes(l));
  return [business.defaultLanguage, ...shown.filter((l) => l !== business.defaultLanguage)].filter((l) => shown.includes(l));
}

function toForm(business, items) {
  const form = {};
  for (const lng of languagesToShow(business, items)) {
    const item = items.find((i) => i.language === lng);
    form[lng] = { body: item?.body ?? '', isEnabled: item?.isEnabled ?? true };
  }
  return form;
}

export function WelcomeMessagesPage() {
  const { t } = useTranslation();
  const { business, businessId, canManage } = useCurrentBusiness();
  const { data: accounts = [] } = useWhatsAppAccounts(businessId);
  const query = useWelcomeMessages(businessId);
  const save = useSaveWelcomeMessages(businessId);
  const [form, setForm] = useState(null);
  const [askLanguage, setAskLanguage] = useState(true);
  const [flash, setFlash] = useState(null);

  useEffect(() => {
    if (business && query.data) {
      setForm(toForm(business, query.data.items));
      setAskLanguage(query.data.askLanguage);
    }
  }, [business, query.data]);
  useEffect(() => {
    if (!flash) return undefined;
    const id = setTimeout(() => setFlash(null), 4000);
    return () => clearTimeout(id);
  }, [flash]);

  if (!business || query.isPending || !form) return <div className="flex justify-center p-10"><Spinner /></div>;
  if (query.error) return <Alert tone="error">{errorMessage(t, query.error)}</Alert>;

  const update = (lng, patch) => setForm((f) => ({ ...f, [lng]: { ...f[lng], ...patch } }));
  const submit = (e) => {
    e.preventDefault();
    // A language with no text is simply not saved (and so never sent).
    const items = Object.entries(form)
      .filter(([, v]) => v.body.trim())
      .map(([language, v]) => ({ language, body: v.body.trim(), isEnabled: v.isEnabled }));
    save.mutate({ items, askLanguage }, { onSuccess: () => setFlash(t('welcome.saved')) });
  };
  const anyActive = Object.values(form).some((v) => v.isEnabled && v.body.trim());
  const activeCount = Object.values(form).filter((v) => v.isEnabled && v.body.trim()).length;

  return (
    <>
      <PageHeader title={t('nav.welcomeMessages')} description={t('welcome.subtitle')} />
      <div className="space-y-6">
        {!business.automationEnabled && (
          <Alert tone="warning">
            {t('welcome.automationOff')}{' '}
            <Link to={`/b/${businessId}/settings`} className="font-medium underline">{t('nav.settings')}</Link>
          </Alert>
        )}
        {accounts.length > 1
          ? <Alert tone="info">{t('welcome.allNumbersNote')}</Alert>
          : <NumberPills businessId={businessId} label={t('availability.scopeLabel')} />}
        <HowItWorks business={business} />

        <form onSubmit={submit} noValidate className="space-y-6">
          {!canManage && <Alert tone="info">{t('common.readOnly')}</Alert>}
          {save.error && <Alert tone="error">{errorMessage(t, save.error)}</Alert>}
          {!anyActive && <Alert tone="info">{t('welcome.noneActive')}</Alert>}

          <LanguageListCard
            checked={askLanguage}
            onChange={setAskLanguage}
            disabled={!canManage}
            enoughLanguages={activeCount >= 2}
            preview={query.data.languageMenuPreview}
          />

          {Object.entries(form).map(([lng, value]) => (
            <LanguageCard
              key={lng}
              language={lng}
              value={value}
              business={business}
              disabled={!canManage}
              onChange={(patch) => update(lng, patch)}
            />
          ))}

          {canManage && (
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

function HowItWorks({ business }) {
  const { t } = useTranslation();
  return (
    <Card>
      <CardBody className="grid gap-4 sm:grid-cols-2">
        <div className="flex gap-3">
          <Hand className="mt-0.5 size-5 shrink-0 text-emerald-600" aria-hidden />
          <div>
            <p className="text-sm font-medium text-slate-900">{t('welcome.howOnceTitle')}</p>
            <p className="mt-0.5 text-sm text-slate-500">{t('welcome.howOnce')}</p>
          </div>
        </div>
        <div className="flex gap-3">
          <Languages className="mt-0.5 size-5 shrink-0 text-emerald-600" aria-hidden />
          <div>
            <p className="text-sm font-medium text-slate-900">{t('welcome.howLanguageTitle')}</p>
            <p className="mt-0.5 text-sm text-slate-500">
              {t('welcome.howLanguage', { language: t(`languages.${business.defaultLanguage}`) })}
            </p>
          </div>
        </div>
      </CardBody>
    </Card>
  );
}

// Step 1 for a new customer (optional): a numbered list of languages.
// The preview comes from the backend, so it's exactly the text that is sent.
function LanguageListCard({ checked, onChange, disabled, enoughLanguages, preview }) {
  const { t } = useTranslation();
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <ListOrdered className="size-5 text-emerald-600" aria-hidden />
            {t('welcome.askTitle')}
          </span>
        }
        description={t('welcome.askDescription')}
        actions={<Toggle checked={checked} onChange={onChange} disabled={disabled} label={t('welcome.askTitle')} />}
      />
      {checked && (
        <CardBody>
          {!enoughLanguages ? (
            <p className="text-sm text-slate-500">{t('welcome.askNeedsTwo')}</p>
          ) : (
            <div className="grid gap-5 lg:grid-cols-2">
              <ol className="list-decimal space-y-1 ps-5 text-sm text-slate-600">
                <li>{t('welcome.askStep1')}</li>
                <li>{t('welcome.askStep2')}</li>
                <li>{t('welcome.askStep3')}</li>
              </ol>
              <div className="rounded-md bg-[#efeae2] p-4">
                <p className="mb-2 text-xs font-medium text-slate-500">{t('welcome.previewTitle')}</p>
                {preview ? (
                  <div className="ms-auto max-w-[85%] rounded-lg bg-[#d9fdd3] px-3 py-2 shadow-sm">
                    <p className="text-sm break-words whitespace-pre-wrap text-slate-900" dir="auto">{preview}</p>
                  </div>
                ) : (
                  <p className="text-sm text-slate-500 italic">{t('welcome.askPreviewAfterSave')}</p>
                )}
              </div>
            </div>
          )}
        </CardBody>
      )}
    </Card>
  );
}

function LanguageCard({ language, value, business, disabled, onChange }) {
  const { t } = useTranslation();
  const textarea = useRef(null);
  const rtl = RTL.has(language);
  const isDefault = language === business.defaultLanguage;
  const notEnabled = !business.enabledLanguages.includes(language);
  const empty = !value.body.trim();
  // The preview uses the language's own words for the example customer.
  const preview = useMemo(
    () => fillPlaceholders(value.body, { customerName: t('welcome.exampleName', { lng: language }), businessName: business.name }),
    [value.body, business.name, language, t],
  );

  // Inserts {{placeholder}} where the cursor is.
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
            {isDefault && <Badge tone="info">{t('welcome.defaultBadge')}</Badge>}
            {notEnabled && <Badge tone="warning">{t('welcome.notEnabledBadge')}</Badge>}
          </span>
        }
        description={empty ? t('welcome.emptyHint') : value.isEnabled ? t('welcome.activeHint') : t('welcome.pausedHint')}
        actions={
          <Toggle
            checked={value.isEnabled}
            onChange={(v) => onChange({ isEnabled: v })}
            disabled={disabled}
            label={t('welcome.toggleLabel', { language: t(`languages.${language}`) })}
          />
        }
      />
      <CardBody className="grid gap-5 lg:grid-cols-2">
        <div>
          <label htmlFor={`welcome-${language}`} className="sr-only">{t('welcome.textLabel')}</label>
          <Textarea
            id={`welcome-${language}`}
            ref={textarea}
            rows={5}
            dir={rtl ? 'rtl' : 'ltr'}
            lang={language}
            maxLength={MAX_LENGTH}
            value={value.body}
            disabled={disabled}
            placeholder={EXAMPLES[language]}
            onChange={(e) => onChange({ body: e.target.value })}
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {PLACEHOLDERS.map((key) => (
              <button
                key={key}
                type="button"
                disabled={disabled}
                onClick={() => insert(key)}
                className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                + {t(`welcome.placeholders.${key}`)}
              </button>
            ))}
            {empty && !disabled && (
              <button
                type="button"
                onClick={() => onChange({ body: EXAMPLES[language] })}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50"
              >
                <Sparkles className="size-3.5" aria-hidden />
                {t('welcome.useExample')}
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
              <p className="text-sm break-words whitespace-pre-wrap text-slate-900" dir="auto" lang={language}>{preview}</p>
            </div>
          )}
        </div>
      </CardBody>
    </Card>
  );
}

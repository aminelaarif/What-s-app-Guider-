// Business profile (owner/admin can edit, agents see it read-only) and the
// user's own account: name and password.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Card, CardBody, CardFooter, CardHeader } from '../../components/ui/Card.jsx';
import { FormField } from '../../components/ui/FormField.jsx';
import { Input, Select } from '../../components/ui/Input.jsx';
import { Toggle } from '../../components/ui/Toggle.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { useCurrentBusiness, useUpdateBusiness } from '../../features/businesses/useBusinesses.js';
import { useChangePassword, useMe, useUpdateMe } from '../../features/auth/useAuth.js';
import { LANGUAGES } from '../../i18n/index.js';
import { timezoneOptions } from '../../lib/timezones.js';
import { errorMessage } from '../../lib/errors.js';

const INDUSTRIES = ['padel', 'restaurant', 'gym', 'hotel', 'salon', 'realEstate', 'other'];

// Shows a success message for a few seconds after a save.
function useFlash() {
  const [message, setMessage] = useState(null);
  useEffect(() => {
    if (!message) return undefined;
    const id = setTimeout(() => setMessage(null), 4000);
    return () => clearTimeout(id);
  }, [message]);
  return [message, setMessage];
}

export function SettingsPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t('settings.title')} description={t('settings.subtitle')} />
      <div className="space-y-6">
        <BusinessProfileCard />
        <AccountCard />
        <PasswordCard />
      </div>
    </>
  );
}

function toForm(b) {
  return {
    name: b.name ?? '',
    industry: b.industry ?? '',
    timezone: b.timezone,
    defaultLanguage: b.defaultLanguage,
    enabledLanguages: b.enabledLanguages,
    phone: b.phone ?? '',
    email: b.email ?? '',
    address: b.address ?? '',
    locationUrl: b.locationUrl ?? '',
    automationEnabled: b.automationEnabled,
  };
}

function BusinessProfileCard() {
  const { t } = useTranslation();
  const { business, businessId, canManage } = useCurrentBusiness();
  const update = useUpdateBusiness(businessId);
  const [form, setForm] = useState(() => toForm(business));
  const [flash, setFlash] = useFlash();

  // When switching business, load that business's values into the form.
  useEffect(() => setForm(toForm(business)), [business]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const toggleLanguage = (lng) =>
    setForm((f) => {
      const has = f.enabledLanguages.includes(lng);
      if (has && lng === f.defaultLanguage) return f; // the default language must stay enabled
      return { ...f, enabledLanguages: has ? f.enabledLanguages.filter((l) => l !== lng) : [...f.enabledLanguages, lng] };
    });
  const setDefault = (e) => {
    const lng = e.target.value;
    setForm((f) => ({
      ...f,
      defaultLanguage: lng,
      enabledLanguages: f.enabledLanguages.includes(lng) ? f.enabledLanguages : [...f.enabledLanguages, lng],
    }));
  };

  const submit = (e) => {
    e.preventDefault();
    const empty = (v) => (v.trim() === '' ? null : v.trim());
    update.mutate(
      {
        name: form.name.trim(),
        industry: empty(form.industry),
        timezone: form.timezone,
        defaultLanguage: form.defaultLanguage,
        enabledLanguages: LANGUAGES.filter((l) => form.enabledLanguages.includes(l)),
        phone: empty(form.phone),
        email: empty(form.email),
        address: empty(form.address),
        locationUrl: empty(form.locationUrl),
        automationEnabled: form.automationEnabled,
      },
      { onSuccess: () => setFlash(t('settings.savedMessage')) },
    );
  };

  const fieldErrors = update.error?.fieldErrors?.() ?? {};
  const disabled = !canManage;

  return (
    <Card>
      <form onSubmit={submit} noValidate>
        <CardHeader title={t('settings.businessTitle')} description={t('settings.businessDescription')} />
        <CardBody className="space-y-5">
          {disabled && <Alert tone="info">{t('common.readOnly')}</Alert>}
          {update.error && <Alert tone="error">{errorMessage(t, update.error)}</Alert>}

          <div className="grid gap-5 sm:grid-cols-2">
            <FormField label={t('settings.name')} error={fieldErrors.name}>
              <Input value={form.name} onChange={set('name')} disabled={disabled} required />
            </FormField>
            <FormField label={t('settings.industry')} optional={t('common.optional')}>
              <Select value={form.industry} onChange={set('industry')} disabled={disabled}>
                <option value="">—</option>
                {INDUSTRIES.map((i) => <option key={i} value={i}>{t(`industries.${i}`)}</option>)}
              </Select>
            </FormField>
            <FormField label={t('settings.timezone')} hint={t('settings.timezoneHint')} error={fieldErrors.timezone}>
              <Select value={form.timezone} onChange={set('timezone')} disabled={disabled} dir="ltr">
                {timezoneOptions().map((tz) => <option key={tz} value={tz}>{tz}</option>)}
              </Select>
            </FormField>
            <FormField label={t('settings.defaultLanguage')}>
              <Select value={form.defaultLanguage} onChange={setDefault} disabled={disabled}>
                {LANGUAGES.map((l) => <option key={l} value={l}>{t(`languages.${l}`)}</option>)}
              </Select>
            </FormField>
          </div>

          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-slate-700">{t('settings.enabledLanguages')}</legend>
            <div className="flex flex-wrap gap-2">
              {LANGUAGES.map((l) => {
                const checked = form.enabledLanguages.includes(l);
                return (
                  <label
                    key={l}
                    className={`inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm ${
                      checked ? 'border-emerald-600 bg-emerald-50 text-emerald-800' : 'border-slate-300 bg-white text-slate-700'
                    } ${disabled ? 'cursor-not-allowed opacity-70' : ''}`}
                  >
                    <input
                      type="checkbox"
                      className="accent-emerald-600"
                      checked={checked}
                      disabled={disabled || l === form.defaultLanguage}
                      onChange={() => toggleLanguage(l)}
                    />
                    <span lang={l}>{t(`languages.${l}`)}</span>
                  </label>
                );
              })}
            </div>
            <p className="mt-1.5 text-xs text-slate-500">{t('settings.enabledLanguagesHint')}</p>
          </fieldset>

          <div className="grid gap-5 sm:grid-cols-2">
            <FormField label={t('settings.phone')} optional={t('common.optional')} error={fieldErrors.phone}>
              <Input type="tel" dir="ltr" value={form.phone} onChange={set('phone')} disabled={disabled} placeholder="+216 71 000 000" />
            </FormField>
            <FormField label={t('settings.email')} optional={t('common.optional')} error={fieldErrors.email}>
              <Input type="email" dir="ltr" value={form.email} onChange={set('email')} disabled={disabled} />
            </FormField>
            <FormField label={t('settings.address')} optional={t('common.optional')} error={fieldErrors.address}>
              <Input value={form.address} onChange={set('address')} disabled={disabled} />
            </FormField>
            <FormField label={t('settings.locationUrl')} optional={t('common.optional')} hint={t('settings.locationUrlHint')} error={fieldErrors.locationUrl}>
              <Input type="url" dir="ltr" value={form.locationUrl} onChange={set('locationUrl')} disabled={disabled} placeholder="https://maps.google.com/…" />
            </FormField>
          </div>

          <div className="flex items-start justify-between gap-4 rounded-md border border-slate-200 p-4">
            <div>
              <p className="text-sm font-medium text-slate-900">{t('settings.automation')}</p>
              <p className="mt-0.5 text-sm text-slate-500">{t('settings.automationHint')}</p>
            </div>
            <Toggle
              checked={form.automationEnabled}
              onChange={(v) => setForm((f) => ({ ...f, automationEnabled: v }))}
              disabled={disabled}
              label={t('settings.automation')}
            />
          </div>
        </CardBody>
        {canManage && (
          <CardFooter>
            {flash && <span className="me-auto text-sm text-emerald-700" role="status">{flash}</span>}
            <Button type="submit" loading={update.isPending}>{update.isPending ? t('common.saving') : t('common.save')}</Button>
          </CardFooter>
        )}
      </form>
    </Card>
  );
}

function AccountCard() {
  const { t } = useTranslation();
  const { data: me } = useMe();
  const updateMe = useUpdateMe();
  const [fullName, setFullName] = useState(me?.user.fullName ?? '');
  const [flash, setFlash] = useFlash();
  const fieldErrors = updateMe.error?.fieldErrors?.() ?? {};

  const submit = (e) => {
    e.preventDefault();
    updateMe.mutate({ fullName: fullName.trim() }, { onSuccess: () => setFlash(t('settings.profileSaved')) });
  };

  return (
    <Card>
      <form onSubmit={submit} noValidate>
        <CardHeader title={t('settings.accountTitle')} description={t('settings.accountDescription')} />
        <CardBody className="grid gap-5 sm:grid-cols-2">
          <FormField label={t('auth.fullName')} error={fieldErrors.fullName}>
            <Input value={fullName} onChange={(e) => setFullName(e.target.value)} required />
          </FormField>
          <FormField label={t('auth.email')}>
            <Input value={me?.user.email ?? ''} disabled dir="ltr" />
          </FormField>
        </CardBody>
        <CardFooter>
          {flash && <span className="me-auto text-sm text-emerald-700" role="status">{flash}</span>}
          <Button type="submit" loading={updateMe.isPending}>{updateMe.isPending ? t('common.saving') : t('common.save')}</Button>
        </CardFooter>
      </form>
    </Card>
  );
}

function PasswordCard() {
  const { t } = useTranslation();
  const change = useChangePassword();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '' });
  const [flash, setFlash] = useFlash();
  const fieldErrors = change.error?.fieldErrors?.() ?? {};

  const submit = (e) => {
    e.preventDefault();
    change.mutate(form, {
      onSuccess: () => {
        setForm({ currentPassword: '', newPassword: '' });
        setFlash(t('settings.passwordChanged'));
      },
    });
  };
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <Card>
      <form onSubmit={submit} noValidate>
        <CardHeader title={t('settings.passwordTitle')} description={t('settings.passwordDescription')} />
        <CardBody className="grid gap-5 sm:grid-cols-2">
          <FormField label={t('settings.currentPassword')} error={fieldErrors.currentPassword}>
            <Input type="password" autoComplete="current-password" value={form.currentPassword} onChange={set('currentPassword')} required />
          </FormField>
          <FormField label={t('settings.newPassword')} hint={t('auth.passwordHint')} error={fieldErrors.newPassword}>
            <Input type="password" autoComplete="new-password" value={form.newPassword} onChange={set('newPassword')} required />
          </FormField>
        </CardBody>
        <CardFooter>
          {flash && <span className="me-auto text-sm text-emerald-700" role="status">{flash}</span>}
          {change.error && !Object.keys(fieldErrors).length && (
            <span className="me-auto text-sm text-red-600">{errorMessage(t, change.error)}</span>
          )}
          <Button type="submit" variant="secondary" loading={change.isPending}>{t('settings.changePassword')}</Button>
        </CardFooter>
      </form>
    </Card>
  );
}

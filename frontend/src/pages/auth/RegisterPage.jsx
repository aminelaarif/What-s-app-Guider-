import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useRegister } from '../../features/auth/useAuth.js';
import { FormField } from '../../components/ui/FormField.jsx';
import { Input, Select } from '../../components/ui/Input.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Card, CardBody } from '../../components/ui/Card.jsx';
import { LANGUAGES } from '../../i18n/index.js';
import { browserTimezone, timezoneOptions } from '../../lib/timezones.js';
import { errorMessage } from '../../lib/errors.js';

export function RegisterPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const register = useRegister();
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    password: '',
    businessName: '',
    businessDefaultLanguage: 'ar-TN',
    businessTimezone: browserTimezone(),
  });

  const submit = (e) => {
    e.preventDefault();
    register.mutate(
      { ...form, preferredLanguage: i18n.language },
      { onSuccess: (data) => navigate(`/b/${data.business.id}/overview`, { replace: true }) },
    );
  };
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const fieldErrors = register.error?.fieldErrors?.() ?? {};

  return (
    <Card>
      <CardBody className="p-6 sm:p-8">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">{t('auth.registerTitle')}</h1>
        <p className="mt-1 text-sm text-slate-500">{t('auth.registerSubtitle')}</p>

        <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
          <Alert tone="error">{register.error && errorMessage(t, register.error)}</Alert>
          <FormField label={t('auth.fullName')} error={fieldErrors.fullName}>
            <Input autoComplete="name" value={form.fullName} onChange={set('fullName')} required autoFocus />
          </FormField>
          <FormField label={t('auth.email')} error={fieldErrors.email}>
            <Input type="email" autoComplete="email" dir="ltr" value={form.email} onChange={set('email')} required />
          </FormField>
          <FormField label={t('auth.password')} hint={t('auth.passwordHint')} error={fieldErrors.password}>
            <Input type="password" autoComplete="new-password" value={form.password} onChange={set('password')} required minLength={10} />
          </FormField>

          <div className="border-t border-slate-200 pt-4" />

          <FormField label={t('auth.businessName')} error={fieldErrors.businessName}>
            <Input autoComplete="organization" value={form.businessName} onChange={set('businessName')} required />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
            <FormField label={t('auth.businessLanguage')}>
              <Select value={form.businessDefaultLanguage} onChange={set('businessDefaultLanguage')}>
                {LANGUAGES.map((l) => <option key={l} value={l}>{t(`languages.${l}`)}</option>)}
              </Select>
            </FormField>
            <FormField label={t('auth.businessTimezone')} error={fieldErrors.businessTimezone}>
              <Select value={form.businessTimezone} onChange={set('businessTimezone')} dir="ltr">
                {timezoneOptions().map((tz) => <option key={tz} value={tz}>{tz}</option>)}
              </Select>
            </FormField>
          </div>

          <Button type="submit" className="w-full" loading={register.isPending}>
            {register.isPending ? t('auth.registering') : t('auth.registerSubmit')}
          </Button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-500">
          {t('auth.haveAccount')}{' '}
          <Link to="/login" className="font-medium text-emerald-700 hover:underline">{t('auth.loginSubmit')}</Link>
        </p>
      </CardBody>
    </Card>
  );
}

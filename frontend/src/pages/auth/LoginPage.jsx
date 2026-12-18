import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useLogin } from '../../features/auth/useAuth.js';
import { FormField } from '../../components/ui/FormField.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Card, CardBody } from '../../components/ui/Card.jsx';
import { errorMessage } from '../../lib/errors.js';

export function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const login = useLogin();
  const [form, setForm] = useState({ email: '', password: '' });

  const submit = (e) => {
    e.preventDefault();
    login.mutate(form, {
      // Go back to the page the user originally asked for, if any.
      onSuccess: () => navigate(location.state?.from ?? '/', { replace: true }),
    });
  };
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <Card>
      <CardBody className="p-6 sm:p-8">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">{t('auth.loginTitle')}</h1>
        <p className="mt-1 text-sm text-slate-500">{t('auth.loginSubtitle')}</p>

        <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
          <Alert tone="error">{login.error && errorMessage(t, login.error)}</Alert>
          <FormField label={t('auth.email')}>
            <Input type="email" autoComplete="email" dir="ltr" value={form.email} onChange={set('email')} required autoFocus />
          </FormField>
          <FormField label={t('auth.password')}>
            <Input type="password" autoComplete="current-password" value={form.password} onChange={set('password')} required />
          </FormField>
          <Button type="submit" className="w-full" loading={login.isPending}>
            {login.isPending ? t('auth.loggingIn') : t('auth.loginSubmit')}
          </Button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-500">
          {t('auth.noAccount')}{' '}
          <Link to="/register" className="font-medium text-emerald-700 hover:underline">{t('auth.createAccount')}</Link>
        </p>
      </CardBody>
    </Card>
  );
}

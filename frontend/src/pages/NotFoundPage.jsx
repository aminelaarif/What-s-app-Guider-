import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Building2, Compass } from 'lucide-react';
import { EmptyState } from '../components/ui/EmptyState.jsx';

function Centered({ children }) {
  return <div className="flex min-h-dvh items-center justify-center bg-slate-50 p-6">{children}</div>;
}

const homeLink = 'inline-flex h-10 items-center rounded-md bg-emerald-600 px-4 text-sm font-medium text-white hover:bg-emerald-700';

export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <Centered>
      <EmptyState icon={Compass} title={t('notFound.title')} description={t('notFound.description')}>
        <Link to="/" className={homeLink}>{t('notFound.home')}</Link>
      </EmptyState>
    </Centered>
  );
}

export function BusinessNotFound() {
  const { t } = useTranslation();
  return (
    <Centered>
      <EmptyState icon={Building2} title={t('notFound.businessTitle')} description={t('notFound.businessDescription')}>
        <Link to="/" className={homeLink}>{t('notFound.home')}</Link>
      </EmptyState>
    </Centered>
  );
}

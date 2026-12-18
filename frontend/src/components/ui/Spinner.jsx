import { LoaderCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export function Spinner({ className = 'size-5' }) {
  const { t } = useTranslation();
  return <LoaderCircle className={`animate-spin text-slate-400 ${className}`} aria-label={t('common.loading')} />;
}

export function FullPageSpinner() {
  return (
    <div className="flex min-h-dvh items-center justify-center">
      <Spinner className="size-6" />
    </div>
  );
}

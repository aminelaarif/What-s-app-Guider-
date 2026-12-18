import { useTranslation } from 'react-i18next';
import { CloudOff } from 'lucide-react';
import { Button } from './Button.jsx';
import { EmptyState } from './EmptyState.jsx';

export function FullPageError({ onRetry }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-dvh items-center justify-center p-6">
      <EmptyState icon={CloudOff} title={t('common.errorGeneric')} description={t('common.errorNetwork')}>
        <Button variant="secondary" onClick={() => onRetry()}>{t('common.retry')}</Button>
      </EmptyState>
    </div>
  );
}

// Shown for sections that later milestones fill in.
import { useTranslation } from 'react-i18next';
import { PageHeader } from '../components/ui/PageHeader.jsx';
import { EmptyState } from '../components/ui/EmptyState.jsx';
import { Badge } from '../components/ui/Badge.jsx';

export function PlaceholderPage({ item }) {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t(`nav.${item.key}`)} description={t(`placeholder.${item.key}`)} />
      <EmptyState icon={item.icon} title={t(`nav.${item.key}`)} description={t(`placeholder.${item.key}`)}>
        <Badge tone="info">{t('common.comingIn', { milestone: item.milestone })}</Badge>
      </EmptyState>
    </>
  );
}

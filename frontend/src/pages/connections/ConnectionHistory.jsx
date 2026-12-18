// Connection history: every status change with a readable reason.
import { useTranslation } from 'react-i18next';
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { useConnectionHistory } from '../../features/whatsapp/useWhatsApp.js';
import { formatDateTime } from '../../lib/relativeTime.js';
import { ConnectionStatusBadge } from './ConnectionStatusBadge.jsx';

export function ConnectionHistory({ businessId, accountId }) {
  const { t, i18n } = useTranslation();
  const { data, isPending, fetchNextPage, hasNextPage, isFetchingNextPage } = useConnectionHistory(businessId, accountId);
  const items = data?.pages.flatMap((p) => p.items) ?? [];

  const describe = (e) => {
    if (e.event === 'qr') return e.qrNumber ? t('connections.qrShown', { count: e.qrNumber }) : t('connections.qrShownPlain');
    const parts = [];
    if (e.reason) parts.push(t(`connections.reasons.${e.reason}`, { defaultValue: e.reason }));
    if (e.toStatus === 'RECONNECTING' && e.attempt) parts.push(t('connections.reconnectAttempt', { attempt: e.attempt, max: e.maxAttempts }));
    return parts.join(' · ');
  };

  return (
    <Card>
      <CardHeader title={t('connections.historyTitle')} description={t('connections.historyDescription')} />
      <CardBody className="p-0">
        {isPending ? (
          <div className="flex justify-center py-8"><Spinner /></div>
        ) : items.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-500">{t('connections.historyEmpty')}</p>
        ) : (
          <ol className="divide-y divide-slate-100">
            {items.map((e) => (
              <li key={e.id} className="flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-center sm:gap-4">
                <time className="w-44 shrink-0 text-xs text-slate-500" dateTime={e.createdAt}>
                  {formatDateTime(e.createdAt, i18n.language)}
                </time>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <ConnectionStatusBadge status={e.toStatus} />
                  <span className="text-sm text-slate-600">{describe(e)}</span>
                </div>
              </li>
            ))}
          </ol>
        )}
        {hasNextPage && (
          <div className="border-t border-slate-100 px-5 py-3">
            <Button variant="ghost" size="sm" onClick={() => fetchNextPage()} loading={isFetchingNextPage}>
              {t('connections.loadMore')}
            </Button>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

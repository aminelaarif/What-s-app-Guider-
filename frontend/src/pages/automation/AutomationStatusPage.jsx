// Automation status (first version, M7): is the automation engine (n8n)
// reachable, how many customer messages it handled in the last 24 hours,
// and the latest errors. Retry buttons and alerts come in M13.
// The AI card: how many messages Gemini read, and how many fell back to keywords.
import { Link, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle2, CircleSlash, Clock, PauseCircle, RefreshCw, Send, XCircle } from 'lucide-react';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { useCurrentBusiness } from '../../features/businesses/useBusinesses.js';
import { useAutomationStatus } from '../../features/automation/useAutomationStatus.js';
import { useSelectedNumber } from '../../features/whatsapp/useSelectedNumber.js';
import { errorMessage } from '../../lib/errors.js';
import { AiHealthCard } from '../ai/AiHealthCard.jsx';

function dateTime(value, lng) {
  if (!value) return null;
  return new Intl.DateTimeFormat(lng, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function Count({ icon: Icon, label, value, tone = 'slate' }) {
  const { i18n } = useTranslation();
  const colors = { slate: 'text-slate-500', emerald: 'text-emerald-600', amber: 'text-amber-600', red: 'text-red-600' };
  return (
    <div className="flex items-center gap-3 rounded-md border border-slate-200 px-4 py-3">
      <Icon className={`size-5 shrink-0 ${colors[tone]}`} aria-hidden />
      <div className="min-w-0">
        <p className="text-2xl font-semibold tabular-nums text-slate-900">{new Intl.NumberFormat(i18n.language).format(value)}</p>
        <p className="text-sm text-slate-500">{label}</p>
      </div>
    </div>
  );
}

// Known error codes get a readable explanation; others show n8n's own message.
function errorText(t, e) {
  return t(`automation.errorCodes.${e.errorCode}`, { defaultValue: '' }) || e.message;
}

export function AutomationStatusPage() {
  const { t, i18n } = useTranslation();
  const { businessId } = useParams();
  const { canManage, isPending: roleLoading } = useCurrentBusiness();
  const status = useAutomationStatus(businessId, { enabled: canManage });
  const [accountId] = useSelectedNumber(businessId);
  const data = status.data;

  if (!roleLoading && !canManage) {
    return (
      <>
        <PageHeader title={t('nav.automationStatus')} description={t('automation.subtitle')} />
        <Alert tone="info">{t('automation.agentsCannotSee')}</Alert>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={t('nav.automationStatus')}
        description={t('automation.subtitle')}
        actions={
          <Button variant="secondary" onClick={() => status.refetch()} disabled={status.isFetching}>
            <RefreshCw className={`size-4 ${status.isFetching ? 'animate-spin' : ''}`} aria-hidden />
            {t('automation.refresh')}
          </Button>
        }
      />
      {status.error && <Alert tone="error">{errorMessage(t, status.error)}</Alert>}
      {!data && !status.error && <Spinner />}

      {data && (
        <div className="space-y-6">
          {!data.automationEnabled && (
            <Alert tone="warning">
              {t('automation.pausedForBusiness')}{' '}
              <Link className="font-medium underline" to={`/b/${businessId}/settings`}>{t('automation.openSettings')}</Link>
            </Alert>
          )}
          {!data.deliveryEnabled && <Alert tone="warning">{t('automation.deliveryOff')}</Alert>}

          <Card>
            <CardBody className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                {data.n8n.reachable
                  ? <CheckCircle2 className="size-6 shrink-0 text-emerald-600" aria-hidden />
                  : <XCircle className="size-6 shrink-0 text-red-600" aria-hidden />}
                <div>
                  <p className="font-medium text-slate-900" data-testid="engine-status">
                    {data.n8n.reachable ? t('automation.engineUp') : t('automation.engineDown')}
                  </p>
                  <p className="mt-0.5 text-sm text-slate-500">
                    {data.n8n.reachable ? t('automation.engineUpHint') : t('automation.engineDownHint')}
                  </p>
                </div>
              </div>
              <p className="text-sm text-slate-500">
                {data.n8n.lastDeliveredAt
                  ? t('automation.lastDelivered', { time: dateTime(data.n8n.lastDeliveredAt, i18n.language) })
                  : t('automation.neverDelivered')}
              </p>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t('automation.last24h')} description={t('automation.last24hHint')} />
            <CardBody className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Count icon={Send} tone="emerald" label={t('automation.delivered')} value={data.last24h.delivered} />
              <Count icon={Clock} tone="amber" label={t('automation.waiting')} value={data.last24h.waiting} />
              <Count icon={AlertTriangle} tone="red" label={t('automation.dead')} value={data.last24h.dead} />
              <Count icon={PauseCircle} label={t('automation.skipped')} value={data.last24h.skipped} />
            </CardBody>
          </Card>

          <AiHealthCard businessId={businessId} accountId={accountId} showLink />

          <Card>
            <CardHeader title={t('automation.errorsTitle')} description={t('automation.errorsHint')} />
            {data.errors.length === 0 ? (
              <CardBody className="flex items-center gap-3 text-sm text-slate-500">
                <CircleSlash className="size-5 text-slate-400" aria-hidden />
                {t('automation.noErrors')}
              </CardBody>
            ) : (
              <ul className="divide-y divide-slate-200">
                {data.errors.map((e) => (
                  <li key={e.id} className="px-5 py-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={e.severity === 'warning' ? 'warning' : 'danger'}>{t(`automation.severity.${e.severity}`)}</Badge>
                      <span className="font-mono text-xs text-slate-500" dir="ltr">{e.errorCode}</span>
                      <span className="ms-auto text-xs text-slate-400">{dateTime(e.createdAt, i18n.language)}</span>
                    </div>
                    <p className="mt-2 text-sm text-slate-800">{errorText(t, e)}</p>
                    <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                      <span>{t(`automation.source.${e.source}`)}</span>
                      {e.workflowName && <span dir="ltr">{e.workflowName}{e.nodeName ? ` · ${e.nodeName}` : ''}</span>}
                      {e.conversationId && (
                        <Link className="font-medium text-emerald-700 hover:underline" to={`/b/${businessId}/conversations/${e.conversationId}`}>
                          {t('automation.openConversation', { name: e.customerName || t('automation.customer') })}
                        </Link>
                      )}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}

// Overview: a few live numbers about the business's WhatsApp activity.
// The full dashboard (charts, automation activity) comes in a later milestone.
import { useNavigate, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Inbox, MessagesSquare, Smartphone, Users } from 'lucide-react';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Card, CardBody } from '../../components/ui/Card.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { useOverview } from '../../features/overview/useOverview.js';
import { useWhatsAppAccounts } from '../../features/whatsapp/useWhatsApp.js';
import { useSelectedNumber } from '../../features/whatsapp/useSelectedNumber.js';
import { errorMessage } from '../../lib/errors.js';

function Stat({ icon: Icon, label, hint, value, highlight }) {
  const { i18n } = useTranslation();
  return (
    <Card>
      <CardBody className="flex items-start gap-4">
        <div className={`flex size-10 shrink-0 items-center justify-center rounded-full ${highlight ? 'bg-amber-50' : 'bg-emerald-50'}`}>
          <Icon className={`size-5 ${highlight ? 'text-amber-700' : 'text-emerald-700'}`} aria-hidden />
        </div>
        <div>
          <p className="text-sm text-slate-500">{label}</p>
          <p className="mt-1 text-3xl font-semibold tabular-nums text-slate-900" data-testid={`stat-${label}`}>
            {value === undefined ? <Spinner /> : new Intl.NumberFormat(i18n.language).format(value)}
          </p>
          <p className="mt-1 text-xs text-slate-400">{hint}</p>
        </div>
      </CardBody>
    </Card>
  );
}

export function OverviewPage() {
  const { t } = useTranslation();
  const { businessId } = useParams();
  const navigate = useNavigate();
  const [accountId] = useSelectedNumber(businessId);
  const overview = useOverview(businessId, { accountId });
  const accounts = useWhatsAppAccounts(businessId);
  const data = overview.data;
  const number = accounts.data?.find((a) => a.id === accountId);
  const connected = number ? number.status === 'CONNECTED' : accounts.data?.some((a) => a.status === 'CONNECTED');
  const several = (accounts.data?.length ?? 0) > 1;

  return (
    <>
      <PageHeader
        title={t('nav.overview')}
        description={several ? (number ? t('overview.forNumber', { label: number.label }) : t('overview.allNumbers')) : t('overview.subtitle')}
      />
      {overview.error && <Alert tone="error">{errorMessage(t, overview.error)}</Alert>}

      {accounts.data && !connected && (
        <Card className="mb-6">
          <CardBody className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <Smartphone className="size-5 shrink-0 text-slate-400" aria-hidden />
              <div>
                <p className="font-medium text-slate-900">{t('overview.connectTitle')}</p>
                <p className="mt-0.5 text-sm text-slate-500">{t('overview.connectDescription')}</p>
              </div>
            </div>
            <Button onClick={() => navigate(`/b/${businessId}/connections`)}>{t('overview.connectCta')}</Button>
          </CardBody>
        </Card>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat icon={Users} label={t('overview.customers')} hint={t('overview.customersHint')} value={data?.customers} />
        <Stat
          icon={MessagesSquare}
          label={t('overview.openConversations')}
          hint={t('overview.openConversationsHint')}
          value={data?.openConversations}
        />
        <Stat
          icon={Inbox}
          label={t('overview.unreadMessages')}
          hint={t('overview.unreadMessagesHint')}
          value={data?.unreadMessages}
          highlight={data?.unreadMessages > 0}
        />
      </div>
      <p className="mt-6 text-sm text-slate-500">{t('overview.inboxSoon')}</p>
    </>
  );
}

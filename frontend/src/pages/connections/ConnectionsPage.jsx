// WhatsApp Connections: connect a number by QR code, see its live status, disconnect.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlaskConical, Plug, ShieldAlert, Smartphone } from 'lucide-react';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Card, CardBody } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.jsx';
import { useCurrentBusiness } from '../../features/businesses/useBusinesses.js';
import {
  useConnect, useCreateAndConnect, useLogoutWhatsApp, useRefreshQr, useSimulateMessage, useWhatsAppAccounts,
} from '../../features/whatsapp/useWhatsApp.js';
import { errorMessage } from '../../lib/errors.js';
import { ConnectionStatusBadge } from './ConnectionStatusBadge.jsx';
import { QrPanel } from './QrPanel.jsx';
import { ConnectionHistory } from './ConnectionHistory.jsx';
import { formatDateTime, formatRelative, useNow } from '../../lib/relativeTime.js';

export function ConnectionsPage() {
  const { t } = useTranslation();
  const { businessId, canManage } = useCurrentBusiness();
  const { data: accounts, isPending, error } = useWhatsAppAccounts(businessId);
  const createAndConnect = useCreateAndConnect(businessId);

  return (
    <>
      <PageHeader title={t('connections.title')} description={t('connections.subtitle')} />
      <div className="space-y-6">
        {!canManage && <Alert tone="info">{t('connections.agentHint')}</Alert>}
        {error && <Alert tone="error">{errorMessage(t, error)}</Alert>}

        {isPending ? (
          <div className="flex justify-center py-16"><Spinner /></div>
        ) : accounts?.length ? (
          accounts.map((a) => (
            <div key={a.id} className="space-y-6">
              <AccountCard account={a} businessId={businessId} canManage={canManage} />
              <ConnectionHistory businessId={businessId} accountId={a.id} />
            </div>
          ))
        ) : (
          <EmptyState icon={Smartphone} title={t('connections.emptyTitle')} description={t('connections.emptyDescription')}>
            {canManage && (
              <div className="flex flex-col items-center gap-3">
                <Button onClick={() => createAndConnect.mutate()} loading={createAndConnect.isPending}>
                  <Plug className="size-4" aria-hidden />
                  {t('connections.connectWhatsapp')}
                </Button>
                {createAndConnect.error && <Alert tone="error">{errorMessage(t, createAndConnect.error)}</Alert>}
              </div>
            )}
          </EmptyState>
        )}

        <RiskNotice />
      </div>
    </>
  );
}


function AccountCard({ account, businessId, canManage }) {
  const { t, i18n } = useTranslation();
  const connect = useConnect(businessId);
  const refreshQr = useRefreshQr(businessId);
  const logout = useLogoutWhatsApp(businessId);
  const [confirming, setConfirming] = useState(false);
  useNow(30_000); // keeps "last active" fresh
  const { status } = account;
  const actionError = connect.error || refreshQr.error || logout.error;

  const isActive = ['INITIALIZING', 'QR_PENDING', 'AUTHENTICATING', 'CONNECTED', 'RECONNECTING'].includes(status);
  const errorText = account.lastError
    ? t(`connections.errors.${account.lastError.code}`, { defaultValue: account.lastError.message || account.lastError.code })
    : null;

  return (
    <Card>
      <div className="flex flex-col gap-4 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-full bg-emerald-50">
            <Smartphone className="size-5 text-emerald-700" aria-hidden />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <p className="font-medium text-slate-900">{account.label}</p>
              <ConnectionStatusBadge status={status} />
            </div>
            <p className="mt-0.5 text-sm text-slate-500" dir="ltr">
              {account.phoneNumber ?? t('connections.notYet')}
            </p>
          </div>
        </div>

        {canManage && (
          <div className="flex gap-2">
            {status === 'QR_EXPIRED' && (
              <Button onClick={() => refreshQr.mutate(account.id)} loading={refreshQr.isPending}>{t('connections.newQr')}</Button>
            )}
            {!isActive && status !== 'QR_EXPIRED' && (
              <Button onClick={() => connect.mutate(account.id)} loading={connect.isPending}>
                {account.lastConnectedAt ? t('connections.reconnect') : t('connections.connect')}
              </Button>
            )}
            {(isActive || status === 'QR_EXPIRED') && (
              <Button variant="secondary" onClick={() => setConfirming(true)}>{t('connections.disconnect')}</Button>
            )}
          </div>
        )}
      </div>

      <CardBody className="space-y-5">
        {actionError && <Alert tone="error">{errorMessage(t, actionError)}</Alert>}
        {errorText && ['FAILED', 'AUTH_FAILED'].includes(status) && <Alert tone="error">{errorText}</Alert>}
        {status === 'LOGGED_OUT' && <Alert tone="info">{t('connections.loggedOutHint')}</Alert>}

        {status === 'RECONNECTING' && (
          <Progress
            text={`${t('connections.status.RECONNECTING')}${
              account.reconnectAttempts ? ` · ${t('connections.attempt', { attempt: account.reconnectAttempts })}` : ''
            }`}
          />
        )}
        {status === 'INITIALIZING' && <Progress text={t('connections.starting')} />}
        {status === 'AUTHENTICATING' && <Progress text={t('connections.authenticating')} />}
        {status === 'QR_PENDING' && canManage && <QrPanel businessId={businessId} account={account} />}
        {status === 'QR_EXPIRED' && (
          <div>
            <p className="font-medium text-slate-900">{t('connections.expiredTitle')}</p>
            <p className="mt-1 text-sm text-slate-500">{t('connections.expiredDescription')}</p>
          </div>
        )}

        <dl className="grid gap-4 text-sm sm:grid-cols-4">
          <Detail label={t('connections.whatsappName')} value={account.displayName} />
          <Detail
            label={t('connections.lastActive')}
            value={status === 'CONNECTED' ? formatRelative(account.lastSeenAt ?? account.lastConnectedAt, i18n.language) : null}
          />
          <Detail label={t('connections.connectedSince')} value={status === 'CONNECTED' ? formatDateTime(account.lastConnectedAt, i18n.language) : null} />
          <Detail label={t('connections.lastActivity')} value={formatDateTime(account.lastDisconnectedAt ?? account.lastConnectedAt, i18n.language)} />
        </dl>
        {status === 'CONNECTED' && account.isTestMode && canManage && (
          <TestMessages businessId={businessId} accountId={account.id} />
        )}
      </CardBody>

      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={t('connections.disconnectTitle')}
        description={t('connections.disconnectDescription')}
        confirmLabel={logout.isPending ? t('connections.disconnecting') : t('connections.disconnect')}
        loading={logout.isPending}
        onConfirm={() => logout.mutate(account.id, { onSettled: () => setConfirming(false) })}
      />
    </Card>
  );
}

function Progress({ text }) {
  return (
    <div className="flex items-center gap-3 rounded-md bg-slate-50 px-4 py-3 text-sm text-slate-600">
      <Spinner className="size-4" />
      {text}
    </div>
  );
}

function Detail({ label, value }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-slate-900">{value ?? '—'}</dd>
    </div>
  );
}

function RiskNotice() {
  const { t } = useTranslation();
  return (
    <div className="flex gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
      <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden />
      <div className="text-sm">
        <p className="font-medium text-amber-900">{t('connections.riskTitle')}</p>
        <p className="mt-0.5 text-amber-800">{t('connections.riskText')}</p>
      </div>
    </div>
  );
}

// Test mode (WA_PROVIDER=fake): send yourself pretend customer messages.
function TestMessages({ businessId, accountId }) {
  const { t } = useTranslation();
  const simulate = useSimulateMessage(businessId);
  const [count, setCount] = useState(0);
  return (
    <div className="flex flex-col gap-3 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="flex items-center gap-1.5 text-sm text-amber-800">
        <FlaskConical className="size-4 shrink-0" aria-hidden />
        {simulate.isSuccess ? t('connections.messageSimulated') : t('connections.testModeConnected')}
      </p>
      <Button
        size="sm"
        variant="secondary"
        loading={simulate.isPending}
        onClick={() => simulate.mutate({ accountId, index: count }, { onSuccess: () => setCount((n) => n + 1) })}
      >
        {t('connections.simulateMessage')}
      </Button>
    </div>
  );
}

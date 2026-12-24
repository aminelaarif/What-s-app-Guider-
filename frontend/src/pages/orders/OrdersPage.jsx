// Orders customers placed in WhatsApp. Two tabs:
//   Orders     the list (one number or all), confirm or reject, which tells the customer
//   Settings   on/off, order words and the bot's messages (OrderSettings.jsx)
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Check, MapPin, MessagesSquare, RotateCw, ShoppingBag, X } from 'lucide-react';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Card, CardBody } from '../../components/ui/Card.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { cn } from '../../components/ui/cn.js';
import { NumberPills } from '../../components/numbers/NumberPills.jsx';
import { useCurrentBusiness } from '../../features/businesses/useBusinesses.js';
import { useOrderCounts, useOrders, useOrderSettings, useResendNotice } from '../../features/orders/useOrders.js';
import { useSelectedNumber } from '../../features/whatsapp/useSelectedNumber.js';
import { useWhatsAppAccounts } from '../../features/whatsapp/useWhatsApp.js';
import { formatDateTime } from '../../lib/relativeTime.js';
import { errorMessage } from '../../lib/errors.js';
import { customerName, numberLabel } from '../conversations/format.js';
import { DecideDialog } from './DecideDialog.jsx';
import { OrderSettings } from './OrderSettings.jsx';

const STATUSES = ['new', 'confirmed', 'rejected', 'all'];
const TONES = { new: 'warning', confirmed: 'success', rejected: 'danger' };

export function OrdersPage() {
  const { t } = useTranslation();
  const { businessId, business, canManage } = useCurrentBusiness();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'settings' ? 'settings' : 'orders';

  return (
    <>
      <PageHeader title={t('ordersPage.title')} description={t('ordersPage.description')} />
      <div role="tablist" className="mb-6 flex gap-4 border-b border-slate-200">
        {['orders', 'settings'].map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setParams(key === 'settings' ? { tab: 'settings' } : {})}
            className={cn('-mb-px border-b-2 px-1 pb-2.5 text-sm font-medium', tab === key ? 'border-emerald-600 text-emerald-800' : 'border-transparent text-slate-500 hover:text-slate-800')}
          >
            {t(`ordersPage.tabs.${key}`)}
          </button>
        ))}
      </div>
      {!business ? <div className="flex justify-center p-10"><Spinner /></div>
        : tab === 'settings' ? <OrderSettings businessId={businessId} business={business} canManage={canManage} />
          : <OrderList businessId={businessId} canManage={canManage} onOpenSettings={() => setParams({ tab: 'settings' })} />}
    </>
  );
}

// Off everywhere the page is looking at: this number, or every number.
function useTakesOrders(businessId, accountId) {
  const { data } = useOrderSettings(businessId, null);
  if (!data) return null;
  const numbers = data.numbers.filter((n) => !accountId || n.accountId === accountId);
  return numbers.length ? numbers.some((n) => n.enabled) : data.settings.enabled;
}

function OrderList({ businessId, canManage, onOpenSettings }) {
  const { t } = useTranslation();
  const [accountId] = useSelectedNumber(businessId);
  const [status, setStatus] = useState('new');
  const [deciding, setDeciding] = useState(null); // { order, status }
  const { data: counts } = useOrderCounts(businessId);
  const takesOrders = useTakesOrders(businessId, accountId);
  const query = useOrders(businessId, { accountId, status });

  const shown = counts ? (accountId ? counts.byNumber[accountId] ?? { new: 0, confirmed: 0, rejected: 0 } : counts.all) : null;
  const total = shown ? shown.new + shown.confirmed + shown.rejected : null;
  const perNumber = counts && { all: counts.all.new, ...Object.fromEntries(Object.entries(counts.byNumber).map(([id, c]) => [id, c.new])) };
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const turnOn = canManage && <Button variant="secondary" onClick={onOpenSettings}>{t('ordersPage.openSettings')}</Button>;

  return (
    <div className="space-y-5">
      <NumberPills businessId={businessId} label={t('ordersPage.numberLabel')} counts={perNumber} />
      {takesOrders === false && total === 0 ? (
        <EmptyState icon={ShoppingBag} title={t('ordersPage.offTitle')} description={t('ordersPage.offDescription')}>{turnOn}</EmptyState>
      ) : (
        <>
          {takesOrders === false && <Alert tone="info">{t('ordersPage.offNote')}</Alert>}
          <div role="group" aria-label={t('ordersPage.statusLabel')} className="flex flex-wrap gap-1.5">
            {STATUSES.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={status === s}
                onClick={() => setStatus(s)}
                className={cn('rounded-full border px-3 py-1 text-sm', status === s ? 'border-emerald-600 bg-emerald-50 font-medium text-emerald-900' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100')}
              >
                {t(`ordersPage.filters.${s}`)}
                {shown && <span className="ms-1.5 text-xs text-slate-400 tabular-nums">{s === 'all' ? total : shown[s]}</span>}
              </button>
            ))}
          </div>
          {query.error ? <Alert tone="error">{errorMessage(t, query.error)}</Alert>
            : query.isPending ? <div className="flex justify-center p-10"><Spinner /></div>
              : items.length === 0 ? <EmptyState icon={ShoppingBag} title={t(`ordersPage.empty.${status}`)} description={status === 'new' ? t('ordersPage.emptyHint') : null} />
                : (
                  <ul className="space-y-4">
                    {items.map((o) => <li key={o.id}><OrderCard businessId={businessId} order={o} onDecide={(s) => setDeciding({ order: o, status: s })} /></li>)}
                  </ul>
                )}
          {query.hasNextPage && (
            <div className="flex justify-center">
              <Button variant="secondary" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>{t('ordersPage.loadMore')}</Button>
            </div>
          )}
        </>
      )}
      {deciding && <DecideDialog businessId={businessId} order={deciding.order} status={deciding.status} onClose={() => setDeciding(null)} />}
    </div>
  );
}

function Detail({ label, children }) {
  return (
    <div>
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm break-words whitespace-pre-wrap text-slate-900" dir="auto">{children}</dd>
    </div>
  );
}

function OrderCard({ businessId, order: o, onDecide }) {
  const { t, i18n } = useTranslation();
  const { data: accounts } = useWhatsAppAccounts(businessId);
  const number = numberLabel(accounts, o.accountId, t);
  const missing = <span className="text-slate-400">{t('ordersPage.notGiven')}</span>;
  const map = o.location && `https://www.google.com/maps?q=${o.location.latitude},${o.location.longitude}`;

  return (
    <Card>
      <CardBody className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold text-slate-900">{t('ordersPage.number', { number: o.number })}</h2>
          <Badge tone={TONES[o.status]}>{t(`ordersPage.status.${o.status}`)}</Badge>
          {number && <Badge>{number}</Badge>}
          <time dateTime={o.createdAt} className="ms-auto text-xs text-slate-500">{formatDateTime(o.createdAt, i18n.language)}</time>
        </div>

        <dl className="grid gap-4 sm:grid-cols-3">
          <Detail label={t('ordersPage.customer')}>
            {o.customerName || customerName(o.customer, t)}
            {o.customer.phoneNumber && <span className="block text-xs text-slate-500"><bdi dir="ltr">{o.customer.phoneNumber}</bdi></span>}
          </Detail>
          <Detail label={t('ordersPage.items')}>{o.items || missing}</Detail>
          <Detail label={t('ordersPage.address')}>
            {o.address || (map ? null : missing)}
            {map && (
              <a href={map} target="_blank" rel="noreferrer" className={cn('flex items-center gap-1 text-emerald-700 hover:underline', o.address && 'mt-1')}>
                <MapPin className="size-3.5 shrink-0" aria-hidden />{t('ordersPage.openMap')}
              </a>
            )}
          </Detail>
        </dl>

        {o.customerMessages.length > 0 && (
          <details className="rounded-md bg-slate-50 px-3 py-2 text-sm">
            <summary className="cursor-pointer font-medium text-slate-600">{t('ordersPage.theirMessages', { count: o.customerMessages.length })}</summary>
            <ul className="mt-2 space-y-1.5">
              {o.customerMessages.map((m, i) => (
                <li key={i} className="break-words whitespace-pre-wrap text-slate-800" dir="auto">{m.text || t(`inbox.types.${m.type}`, { defaultValue: m.type })}</li>
              ))}
            </ul>
          </details>
        )}

        {o.status !== 'new' && <Decision businessId={businessId} order={o} />}

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
          {o.status === 'new' && (
            <>
              <Button size="sm" onClick={() => onDecide('confirmed')}><Check className="size-4" aria-hidden />{t('ordersPage.confirm')}</Button>
              <Button size="sm" variant="secondary" onClick={() => onDecide('rejected')}><X className="size-4" aria-hidden />{t('ordersPage.reject')}</Button>
            </>
          )}
          <Link to={`/b/${businessId}/conversations/${o.conversationId}`} className="ms-auto inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700 hover:underline">
            <MessagesSquare className="size-4" aria-hidden />{t('ordersPage.openChat')}
          </Link>
        </div>
      </CardBody>
    </Card>
  );
}

// Who decided, why, and whether the customer's message went out.
function Decision({ businessId, order: o }) {
  const { t, i18n } = useTranslation();
  const resend = useResendNotice(businessId);
  const failed = o.notice?.status === 'failed';
  const waiting = o.notice?.status === 'queued' || o.notice?.status === 'sending';
  return (
    <div className="space-y-2 text-sm text-slate-600">
      <p>
        {t(`ordersPage.decided.${o.status}`, { name: o.decidedByName ?? t('ordersPage.someone'), time: formatDateTime(o.decidedAt, i18n.language) })}
        {' · '}
        <span className={failed ? 'font-medium text-red-700' : undefined}>{t(`ordersPage.notice.${failed ? 'failed' : waiting ? 'sending' : 'sent'}`)}</span>
      </p>
      {o.rejectReason && <p>{t('ordersPage.reason')}{': '}<span className="text-slate-900" dir="auto">{o.rejectReason}</span></p>}
      {failed && (
        <Button size="sm" variant="secondary" loading={resend.isPending} onClick={() => resend.mutate({ conversationId: o.notice.conversationId, messageId: o.notice.messageId })}>
          <RotateCw className="size-4" aria-hidden />{t('ordersPage.resend')}
        </Button>
      )}
      {resend.error && <Alert tone="error">{errorMessage(t, resend.error)}</Alert>}
    </div>
  );
}

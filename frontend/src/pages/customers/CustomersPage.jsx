// Customers (M13): everyone who wrote to a WhatsApp number (or to any of
// them), with search, tags, and who is blocked or marked as a spammer.
import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Search, Users } from 'lucide-react';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Card } from '../../components/ui/Card.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { cn } from '../../components/ui/cn.js';
import { NumberPills } from '../../components/numbers/NumberPills.jsx';
import { useCurrentBusiness } from '../../features/businesses/useBusinesses.js';
import { useCustomers, useCustomersSummary } from '../../features/customers/useCustomers.js';
import { useSelectedNumber } from '../../features/whatsapp/useSelectedNumber.js';
import { useWhatsAppAccounts } from '../../features/whatsapp/useWhatsApp.js';
import { errorMessage } from '../../lib/errors.js';
import { useDebounced } from '../../lib/useDebounced.js';
import { Avatar } from '../conversations/ConversationList.jsx';
import { customerName, numberLabel, shortTime } from '../conversations/format.js';

const FILTERS = ['all', 'blocked', 'spam'];
const NONE = { all: 0, blocked: 0, spam: 0 };
const TAGS_SHOWN = 12;

export function CustomersPage() {
  const { t } = useTranslation();
  const { businessId } = useCurrentBusiness();
  const [accountId] = useSelectedNumber(businessId);
  const { data: accounts } = useWhatsAppAccounts(businessId);
  const [filter, setFilter] = useState('all');
  const [tag, setTag] = useState(null);
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 300);
  const query = useCustomers(businessId, { accountId, filter, tag, q });
  const { data: summary } = useCustomersSummary(businessId, accountId);

  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const counts = summary && (accountId ? summary.counts.byNumber[accountId] ?? NONE : summary.counts.all);
  const perNumber = summary && { all: summary.counts.all.all, ...Object.fromEntries((accounts ?? []).map((a) => [a.id, summary.counts.byNumber[a.id]?.all ?? 0])) };
  // The chosen tag stays visible, also when this number has nobody with it.
  const tags = (summary?.tags ?? []).slice(0, TAGS_SHOWN);
  if (tag && !tags.some((x) => x.tag === tag)) tags.push({ tag, count: summary?.tags.find((x) => x.tag === tag)?.count ?? 0 });
  const searching = Boolean(q || tag || filter !== 'all');

  return (
    <>
      <PageHeader title={t('nav.customers')} description={t('customersPage.description')} />
      <div className="space-y-5">
        <NumberPills businessId={businessId} label={t('ordersPage.numberLabel')} counts={perNumber} />
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-60 flex-1">
            <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-slate-400" aria-hidden />
            <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('customersPage.search')} aria-label={t('customersPage.search')} className="ps-9" />
          </div>
          <div role="group" aria-label={t('customersPage.filterLabel')} className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <Pill key={f} active={filter === f} onClick={() => setFilter(f)} count={counts?.[f]}>{t(`customersPage.filters.${f}`)}</Pill>
            ))}
          </div>
        </div>
        {tags.length > 0 && (
          <div role="group" aria-label={t('customersPage.tags')} className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-slate-500">{t('customersPage.tags')}</span>
            {tags.map((x) => (
              <Pill key={x.tag} active={tag === x.tag} onClick={() => setTag(tag === x.tag ? null : x.tag)} count={x.count}><span dir="auto">{x.tag}</span></Pill>
            ))}
          </div>
        )}

        {query.error ? <Alert tone="error">{errorMessage(t, query.error)}</Alert>
          : query.isPending ? <div className="flex justify-center p-10"><Spinner /></div>
            : items.length === 0 ? <EmptyState icon={Users} title={t(searching ? 'customersPage.noResults' : 'customersPage.empty')} description={searching ? null : t('customersPage.emptyHint')} />
              : (
                <Card>
                  <ul className={cn('divide-y divide-slate-100', query.isPlaceholderData && 'opacity-60')}>
                    {items.map((c) => <li key={c.id}><Row businessId={businessId} customer={c} number={accountId ? null : numberLabel(accounts, c.accountId, t)} /></li>)}
                  </ul>
                </Card>
              )}
        {query.hasNextPage && (
          <div className="flex justify-center">
            <Button variant="secondary" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>{t('ordersPage.loadMore')}</Button>
          </div>
        )}
      </div>
    </>
  );
}

function Pill({ active, onClick, count, children }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn('rounded-full border px-3 py-1 text-sm', active ? 'border-emerald-600 bg-emerald-50 font-medium text-emerald-900' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100')}
    >
      {children}
      {count !== undefined && <span className="ms-1.5 text-xs text-slate-400 tabular-nums">{count}</span>}
    </button>
  );
}

function Row({ businessId, customer: c, number }) {
  const { t, i18n } = useTranslation();
  const name = customerName(c, t);
  return (
    <Link to={`/b/${businessId}/customers/${c.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50 sm:px-5">
      <Avatar name={name} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-slate-900"><bdi>{name}</bdi></p>
        <p className="truncate text-xs text-slate-500">
          {c.phoneNumber && c.name && <bdi dir="ltr">{c.phoneNumber}</bdi>}
          {c.notes && <>{c.phoneNumber && c.name && ' · '}<bdi>{c.notes}</bdi></>}
        </p>
        <p className="mt-1 flex flex-wrap gap-1 empty:hidden">
          {c.isBlocked && <Badge tone="danger">{t('customersPage.blocked')}</Badge>}
          {c.spam && <Badge tone="warning">{t('spam.tag')}</Badge>}
          {number && <Badge>{number}</Badge>}
          {c.tags.map((x) => <Badge key={x} tone="info"><bdi>{x}</bdi></Badge>)}
        </p>
      </div>
      <span className="shrink-0 text-xs text-slate-400">{shortTime(c.lastContactAt, i18n.language)}</span>
    </Link>
  );
}

// Left pane: filters, search and the list of conversations.
import { useState } from 'react';
import { NavLink } from 'react-router';
import { useTranslation } from 'react-i18next';
import { BotOff, OctagonAlert, Search, Inbox, UserRound } from 'lucide-react';
import { useConversationList } from '../../features/conversations/useConversations.js';
import { Button } from '../../components/ui/Button.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { cn } from '../../components/ui/cn.js';
import { errorMessage } from '../../lib/errors.js';
import { useNow } from '../../lib/relativeTime.js';
import { useDebounced } from '../../lib/useDebounced.js';
import { customerName, initials, numberLabel, previewText, shortTime } from './format.js';
import { useWhatsAppAccounts } from '../../features/whatsapp/useWhatsApp.js';
import { useSelectedNumber } from '../../features/whatsapp/useSelectedNumber.js';
import { isBotPaused } from './HandlingBar.jsx';
import { NumberFilter } from './NumberFilter.jsx';

const TABS = ['open', 'pending', 'resolved', 'all'];
// M12: who answers. needs = a person must answer and nobody has it yet.
const WHO = {
  all: {},
  needs: { mode: 'human', assigned: 'none' },
  mine: { assigned: 'me' },
  spammers: { spam: true },
};

export function Avatar({ name, className }) {
  return (
    <div className={cn('flex size-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-sm font-semibold text-emerald-800', className)} aria-hidden>
      {initials(name)}
    </div>
  );
}

export function ConversationList({ businessId, selectedId }) {
  const { t, i18n } = useTranslation();
  const now = useNow(60_000); // keeps "14:05" / "Mon" labels fresh
  const [status, setStatus] = useState('open');
  const [unread, setUnread] = useState(false);
  const [who, setWho] = useState('all');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 300);
  const [accountId] = useSelectedNumber(businessId);
  const list = useConversationList(businessId, { accountId, status, unread, q, ...WHO[who] });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const counts = list.data?.pages[0]?.counts;
  const { data: accounts } = useWhatsAppAccounts(businessId);
  const selectedAccount = accounts?.find((a) => a.id === accountId);

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-3 border-b border-slate-200 p-3">
        <NumberFilter businessId={businessId} />
        <div className="relative">
          <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-slate-400" aria-hidden />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('inbox.searchPlaceholder')}
            aria-label={t('inbox.searchPlaceholder')}
            className="w-full rounded-md border border-slate-300 bg-white py-2 ps-9 pe-3 text-sm placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-1" role="tablist">
          {TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={status === tab}
              onClick={() => setStatus(tab)}
              className={cn(
                'rounded-md px-2.5 py-1 text-sm',
                status === tab ? 'bg-slate-900 font-medium text-white' : 'text-slate-600 hover:bg-slate-100',
              )}
            >
              {t(`inbox.tabs.${tab}`)}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('handoff.filterLabel')}>
          {Object.keys(WHO).map((key) => {
            const count = key === 'needs' ? counts?.needsPerson : key === 'mine' ? counts?.mine : key === 'spammers' ? counts?.spammers : null;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={who === key}
                onClick={() => setWho(key)}
                className={cn(
                  'flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs',
                  who === key ? 'border-emerald-600 bg-emerald-50 font-medium text-emerald-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50',
                )}
              >
                {t(`handoff.filter.${key}`)}
                {count > 0 && (
                  <span className={cn('rounded-full px-1.5 text-[11px] font-semibold', key === 'needs' ? 'bg-amber-500 text-white' : 'bg-slate-200 text-slate-700')}>{count}</span>
                )}
              </button>
            );
          })}
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={unread} onChange={(e) => setUnread(e.target.checked)} className="size-4 rounded border-slate-300 accent-emerald-600" />
          {t('inbox.unreadOnly')}
        </label>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {list.isPending && <div className="flex justify-center p-8"><Spinner /></div>}
        {list.error && <p className="p-4 text-sm text-red-700">{errorMessage(t, list.error)}</p>}
        {!list.isPending && !list.error && items.length === 0 && (
          <div className="flex flex-col items-center gap-2 p-8 text-center text-sm text-slate-500">
            <Inbox className="size-8 text-slate-300" aria-hidden />
            {q ? t('inbox.noResults') : who !== 'all' ? t(`handoff.empty.${who}`) : selectedAccount
              ? t(`inbox.emptyForNumber.${status}`, { label: selectedAccount.label })
              : t(`inbox.empty.${status}`)}
          </div>
        )}
        <ul>
          {items.map((c) => {
            const name = customerName(c.customer, t);
            return (
              <li key={c.id}>
                <NavLink
                  to={`/b/${businessId}/conversations/${c.id}`}
                  className={cn(
                    'flex gap-3 border-b border-slate-100 px-3 py-3 hover:bg-slate-50',
                    c.id === selectedId && 'bg-emerald-50/60 hover:bg-emerald-50',
                  )}
                >
                  <Avatar name={name} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className={cn('truncate text-sm text-slate-900', c.unreadCount > 0 && 'font-semibold')} dir="auto">{name}</p>
                      <span className={cn('shrink-0 text-xs', c.unreadCount > 0 ? 'font-medium text-emerald-700' : 'text-slate-400')}>
                        {shortTime(c.lastMessageAt, i18n.language)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <p className="truncate text-sm text-slate-500" dir="auto">{previewText(c.lastMessagePreview, t)}</p>
                      {c.unreadCount > 0 && (
                        <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 px-1.5 text-xs font-semibold text-white">
                          <span className="sr-only">{t('inbox.unreadCount', { count: c.unreadCount })}</span>
                          <span aria-hidden>{c.unreadCount}</span>
                        </span>
                      )}
                    </div>
                    <ConversationTags
                      number={accountId ? null : numberLabel(accounts, c.whatsappAccountId, t)}
                      status={status === 'all' && c.status !== 'open' ? t(`inbox.status.${c.status}`) : null}
                      person={c.handlingMode === 'human' ? (c.assigneeName ?? t('handoff.needsPersonTag')) : null}
                      waiting={c.handlingMode === 'human' && !c.assignedMemberId}
                      paused={c.status !== 'resolved' && isBotPaused(c, now)}
                      spam={Boolean(c.customer.spam)}
                      blocked={c.customer.isBlocked}
                      ai={c.ai}
                    />
                  </div>
                </NavLink>
              </li>
            );
          })}
        </ul>
        {list.hasNextPage && (
          <div className="p-3">
            <Button variant="secondary" size="sm" className="w-full" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
              {t('inbox.loadMore')}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

// Small grey line under the preview: which number it came in on, and the status in "All".
// M12: person = who handles it when the bot doesn't ("Needs a person" when nobody does yet).
// spam = the customer is marked as a spammer. blocked = the bot doesn't answer them.
// paused = spam protection stopped the bot in this chat.
// ai = what n8n understood from the last customer message (intent, urgent).
const QUIET_INTENTS = new Set(['other', 'greeting', 'thanks_bye']);
function ConversationTags({ number, status, person, waiting, paused, spam, blocked, ai }) {
  const { t } = useTranslation();
  const intent = ai && !QUIET_INTENTS.has(ai.intent) ? ai.intent : null;
  const urgent = Boolean(ai?.urgent);
  if (!number && !status && !person && !paused && !spam && !blocked && !intent && !urgent) return null;
  return (
    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
      {urgent && (
        <span className="flex items-center gap-1 rounded bg-red-50 px-1.5 py-0.5 font-medium text-red-700">
          <span className="size-1.5 rounded-full bg-red-500" aria-hidden />
          {t('ai.urgent')}
        </span>
      )}
      {intent && (
        <span className="truncate rounded bg-violet-50 px-1.5 py-0.5 text-violet-700" title={t('ai.intentTitle')}>
          {t(`ai.intent.${intent}`)}
        </span>
      )}
      {blocked && <span className="shrink-0 rounded bg-red-100 px-1.5 py-0.5 font-medium text-red-800">{t('customersPage.blocked')}</span>}
      {spam && (
        <span className="flex shrink-0 items-center gap-1 rounded bg-red-100 px-1.5 py-0.5 font-medium text-red-800">
          <OctagonAlert className="size-3 shrink-0" aria-hidden />
          {t('spam.tag')}
        </span>
      )}
      {paused && (
        <span className="flex shrink-0 items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">
          <BotOff className="size-3 shrink-0" aria-hidden />
          {t('handoff.pausedTag')}
        </span>
      )}
      {person && (
        <span className={cn('flex min-w-0 items-center gap-1 rounded px-1.5 py-0.5', waiting ? 'bg-amber-100 text-amber-800' : 'bg-sky-50 text-sky-700')}>
          <UserRound className="size-3 shrink-0" aria-hidden />
          <span className="truncate">{person}</span>
        </span>
      )}
      {number && (
        <span className="truncate rounded bg-slate-100 px-1.5 py-0.5 text-slate-600" title={t('inbox.receivedOn', { label: number })}>
          {number}
        </span>
      )}
      {status && <span>{status}</span>}
    </p>
  );
}

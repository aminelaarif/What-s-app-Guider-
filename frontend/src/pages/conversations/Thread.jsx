// Right pane: one conversation. Header, messages (grouped by day), reply box.
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ChevronDown, OctagonAlert } from 'lucide-react';
import {
  useConversation, useMarkRead, useMarkSpam, useRetryMessage, useSetStatus, useThread,
} from '../../features/conversations/useConversations.js';
import { useWhatsAppAccounts } from '../../features/whatsapp/useWhatsApp.js';
import { useSelectedNumber } from '../../features/whatsapp/useSelectedNumber.js';
import { Menu, MenuItem } from '../../components/ui/Menu.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { errorMessage } from '../../lib/errors.js';
import { formatDateTime } from '../../lib/relativeTime.js';
import { MessageBubble } from './MessageBubble.jsx';
import { Composer } from './Composer.jsx';
import { HandlingBar } from './HandlingBar.jsx';
import { AnalysisBar } from './AnalysisBar.jsx';
import { Avatar } from './ConversationList.jsx';
import { customerName, dayLabel, numberLabel } from './format.js';

const STATUS_TONES = { open: 'success', pending: 'warning', resolved: 'neutral' };

export function Thread({ businessId, conversationId }) {
  const { t, i18n } = useTranslation();
  const conversation = useConversation(businessId, conversationId);
  const thread = useThread(businessId, conversationId);
  const accounts = useWhatsAppAccounts(businessId);
  const [selectedNumber] = useSelectedNumber(businessId);
  const markRead = useMarkRead(businessId);
  const setStatus = useSetStatus(businessId);
  const markSpam = useMarkSpam(businessId);
  const retry = useRetryMessage(businessId, conversationId);
  const scroller = useRef(null);
  const stickToBottom = useRef(true);
  const heightBeforeOlder = useRef(null);

  const conv = conversation.data;
  // Oldest first for display.
  const messages = useMemo(() => (thread.data?.pages.flatMap((p) => p.items) ?? []).slice().reverse(), [thread.data]);
  const newestId = messages.at(-1)?.id;
  const connected = accounts.data?.some((a) => a.id === conv?.whatsappAccountId && a.status === 'CONNECTED');

  // Opening the conversation marks it as read, and so does a new message while it's open.
  useEffect(() => {
    if (conv?.unreadCount > 0 && !markRead.isPending) markRead.mutate(conversationId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, conv?.unreadCount]);

  // Scroll: start at the bottom, follow new messages if you're already near the bottom,
  // and keep your place when older messages are added above.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (heightBeforeOlder.current != null) {
      el.scrollTop += el.scrollHeight - heightBeforeOlder.current;
      heightBeforeOlder.current = null;
    } else if (stickToBottom.current || messages.at(-1)?.pending) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, newestId]);
  useEffect(() => { stickToBottom.current = true; }, [conversationId]);

  const loadOlder = () => {
    heightBeforeOlder.current = scroller.current?.scrollHeight ?? null;
    thread.fetchNextPage();
  };

  if (conversation.error?.status === 404) {
    return <p className="p-8 text-center text-sm text-slate-500">{t('inbox.notFound')}</p>;
  }
  if (conversation.isPending) return <div className="flex h-full items-center justify-center"><Spinner /></div>;
  if (conversation.error) return <p className="p-8 text-sm text-red-700">{errorMessage(t, conversation.error)}</p>;

  const name = customerName(conv.customer, t);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-slate-200 bg-white px-3 py-2.5">
        <Link to={`/b/${businessId}/conversations`} className="rounded p-1 text-slate-600 hover:bg-slate-100 md:hidden">
          <ArrowLeft className="size-5 rtl:-scale-x-100" aria-hidden />
          <span className="sr-only">{t('inbox.back')}</span>
        </Link>
        <Avatar name={name} className="size-9" />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2">
            <Link to={`/b/${businessId}/customers/${conv.customer.id}`} title={t('customersPage.open')} className="truncate font-medium text-slate-900 hover:underline" dir="auto">{name}</Link>
            {conv.customer.isBlocked && <Badge tone="danger" className="shrink-0">{t('customersPage.blocked')}</Badge>}
            {conv.customer.spam && (
              <Badge tone="danger" className="shrink-0">
                <OctagonAlert className="size-3" aria-hidden />
                {t('spam.tag')}{conv.customer.spam.floodCount > 1 && <span dir="ltr">×{conv.customer.spam.floodCount}</span>}
              </Badge>
            )}
          </p>
          <p className="truncate text-xs text-slate-500">
            <span dir="ltr">{conv.customer.phoneNumber ?? t('inbox.hiddenNumber')}</span>
            {' · '}
            {t('inbox.customerSince', { date: formatDateTime(conv.customer.firstContactAt, i18n.language) })}
            {conv.customer.language && (
              <>{' · '}{t('inbox.repliesIn', { language: t(`languages.${conv.customer.language}`) })}</>
            )}
            {!selectedNumber && numberLabel(accounts.data, conv.whatsappAccountId, t) && (
              <>{' · '}{t('inbox.receivedOn', { label: numberLabel(accounts.data, conv.whatsappAccountId, t) })}</>
            )}
          </p>
        </div>
        <Menu
          trigger={({ toggle }) => (
            <button type="button" onClick={toggle} className="flex items-center gap-1 rounded-md px-2 py-1 hover:bg-slate-100" aria-label={t('inbox.changeStatus')}>
              <Badge tone={STATUS_TONES[conv.status]}>{t(`inbox.status.${conv.status}`)}</Badge>
              <ChevronDown className="size-4 text-slate-500" aria-hidden />
            </button>
          )}
        >
          {['open', 'pending', 'resolved'].map((s) => (
            <MenuItem key={s} active={conv.status === s} onClick={() => conv.status !== s && setStatus.mutate({ conversationId, status: s })}>
              {t(`inbox.statusAction.${s}`)}
            </MenuItem>
          ))}
          <MenuItem className="mt-1 rounded-none border-t border-slate-100" onClick={() => markSpam.mutate({ conversationId, spam: !conv.customer.spam })}>
            {conv.customer.spam ? t('spam.unmark') : t('spam.mark')}
          </MenuItem>
        </Menu>
      </div>
      {markSpam.error && <p className="bg-red-50 px-4 py-2 text-sm text-red-700">{errorMessage(t, markSpam.error)}</p>}
      {setStatus.error && <p className="bg-red-50 px-4 py-2 text-sm text-red-700">{errorMessage(t, setStatus.error)}</p>}
      <HandlingBar businessId={businessId} conv={conv} />
      <AnalysisBar businessId={businessId} conversationId={conversationId} />

      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-slate-100 px-3 py-4 sm:px-6"
      >
        {thread.hasNextPage && (
          <div className="flex justify-center">
            <Button size="sm" variant="secondary" loading={thread.isFetchingNextPage} onClick={loadOlder}>
              {t('inbox.loadOlder')}
            </Button>
          </div>
        )}
        {thread.isPending && <div className="flex justify-center p-8"><Spinner /></div>}
        {messages.map((m, i) => {
          const newDay = i === 0 || new Date(m.timestamp).toDateString() !== new Date(messages[i - 1].timestamp).toDateString();
          return (
            <Fragment key={m.id}>
              {newDay && (
                <div className="flex justify-center py-1">
                  <span className="rounded-full bg-white/80 px-3 py-0.5 text-xs text-slate-500 shadow-sm">{dayLabel(m.timestamp, i18n.language, t)}</span>
                </div>
              )}
              <MessageBubble businessId={businessId} message={m} onRetry={(id) => retry.mutate(id)} retrying={retry.isPending} />
            </Fragment>
          );
        })}
      </div>
      {retry.error && <p className="bg-red-50 px-4 py-2 text-sm text-red-700">{errorMessage(t, retry.error)}</p>}
      <Composer businessId={businessId} conversationId={conversationId} connected={connected} botAnswering={conv.handlingMode === 'bot'} />
    </div>
  );
}

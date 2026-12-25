// Under the thread header (M12): who answers this chat, the bot or a person,
// who it is assigned to, and its handling history.
//
//   Bot answering      → "Take over" (the bot stops; you get the chat)
//   Bot paused (spam)   → "Let the bot answer" (ends the pause)
//   A person handles it → "Hand back to the bot" (automation answers again)
// Replying in the composer also stops the bot (the server does it).
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bot, BotOff, ChevronDown, History, UserRound, UserRoundCheck, UserRoundX } from 'lucide-react';
import { useAssign, useConversationHistory, useResumeBot, useTakeOver, useUnpauseBot } from '../../features/conversations/useConversations.js';
import { useCurrentBusiness } from '../../features/businesses/useBusinesses.js';
import { useMembers } from '../../features/team/useTeam.js';
import { Button } from '../../components/ui/Button.jsx';
import { Menu, MenuItem } from '../../components/ui/Menu.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { cn } from '../../components/ui/cn.js';
import { errorMessage } from '../../lib/errors.js';
import { formatDateTime, useNow } from '../../lib/relativeTime.js';

const KNOWN_REASONS = ['agent_replied', 'taken_over', 'auto_resume', 'member_removed'];

// "agent_replied" → "A team member replied", "keyword:Talk to someone" → "Rule “Talk to someone”".
export function reasonText(reason, t) {
  if (!reason) return null;
  if (reason.startsWith('keyword:')) return t('handoff.reason.keyword', { name: reason.slice(8) });
  if (reason === 'ai:unsure') return t('handoff.reason.aiUnsure');
  if (reason === 'ai:customer_asked') return t('handoff.reason.aiAsked');
  if (reason === 'ai:wants_to_order') return t('handoff.reason.aiWantsToOrder'); // Orders is off on this number
  if (reason.startsWith('menu:')) return t('handoff.reason.menu', { name: reason.slice(5) }); // an option of the chat menu
  if (reason === 'menu_lost') return t('handoff.reason.menuLost');
  if (KNOWN_REASONS.includes(reason)) return t(`handoff.reason.${reason}`);
  return reason;
}

// Spam protection: the customer sent too many messages and the bot is quiet for now.
export const isBotPaused = (conv, now = Date.now()) => Boolean(conv.botPausedUntil) && new Date(conv.botPausedUntil).getTime() > now;

export function HandlingBar({ businessId, conv }) {
  const { t, i18n } = useTranslation();
  const { canManage } = useCurrentBusiness();
  const members = useMembers(businessId);
  const takeOver = useTakeOver(businessId);
  const resume = useResumeBot(businessId);
  const unpause = useUnpauseBot(businessId);
  const assign = useAssign(businessId);
  const now = useNow(15_000); // the pause ends by itself: no event tells us
  const [showHistory, setShowHistory] = useState(false);
  const me = members.data?.find((m) => m.isYou);
  const human = conv.handlingMode === 'human';
  const resolved = conv.status === 'resolved';
  const paused = !human && !resolved && isBotPaused(conv, now);
  const error = takeOver.error || unpause.error || resume.error || assign.error;
  const reason = reasonText(conv.handoffReason, t);
  const mine = me && conv.assignedMemberId === me.id;

  // Owners and admins pick anyone; agents take it or let go of their own.
  const choices = canManage
    ? (members.data ?? []).filter((m) => m.isActive)
    : me ? [me] : [];

  return (
    <div className="border-b border-slate-200">
      <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-sm', human || paused ? 'bg-amber-50' : 'bg-slate-50')}>
        <span className="flex min-w-0 items-center gap-2">
          {human ? <UserRound className="size-4 shrink-0 text-amber-700" aria-hidden /> : paused ? <BotOff className="size-4 shrink-0 text-amber-700" aria-hidden /> : <Bot className="size-4 shrink-0 text-emerald-700" aria-hidden />}
          <span className="min-w-0">
            <span className={cn('font-medium', human || paused ? 'text-amber-900' : 'text-slate-800')}>
              {human ? t('handoff.humanMode') : paused ? t('handoff.botPaused') : t('handoff.botMode')}
            </span>
            {human && reason && <span className="text-amber-800"> · {reason}</span>}
            {paused && (
              <span className="block text-xs text-amber-700 sm:inline">
                <span className="hidden sm:inline"> · </span>{t('handoff.botPausedUntil', { time: formatDateTime(conv.botPausedUntil, i18n.language) })}
              </span>
            )}
            {human && conv.botResumeAt && (
              <span className="block text-xs text-amber-700 sm:inline">
                <span className="hidden sm:inline"> · </span>{t('handoff.resumesAt', { time: formatDateTime(conv.botResumeAt, i18n.language) })}
              </span>
            )}
          </span>
        </span>

        <span className="ms-auto flex flex-wrap items-center gap-2">
          <Menu
            trigger={({ toggle }) => (
              <button
                type="button"
                onClick={toggle}
                disabled={!choices.length}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-slate-700 hover:bg-white disabled:opacity-60"
                aria-label={t('handoff.assignLabel')}
              >
                {conv.assignedMemberId ? <UserRoundCheck className="size-4 text-slate-500" aria-hidden /> : <UserRoundX className="size-4 text-slate-400" aria-hidden />}
                <span className="max-w-40 truncate">{conv.assignedMemberId ? (mine ? t('handoff.assignedToYou') : conv.assigneeName) : t('handoff.unassigned')}</span>
                <ChevronDown className="size-4 text-slate-400" aria-hidden />
              </button>
            )}
          >
            {choices.map((m) => (
              <MenuItem key={m.id} active={conv.assignedMemberId === m.id} onClick={() => assign.mutate({ conversationId: conv.id, memberId: m.id })}>
                {m.isYou ? t('handoff.assignToMe') : m.name}
                <span className="ms-auto text-xs text-slate-400">{t(`roles.${m.role}`)}</span>
              </MenuItem>
            ))}
            {conv.assignedMemberId && (canManage || mine) && (
              <MenuItem onClick={() => assign.mutate({ conversationId: conv.id, memberId: null })}>{t('handoff.unassign')}</MenuItem>
            )}
          </Menu>

          {paused && (
            <Button size="sm" variant="secondary" loading={unpause.isPending} onClick={() => unpause.mutate({ conversationId: conv.id })}>
              <Bot className="size-4" aria-hidden />{t('handoff.unpause')}
            </Button>
          )}
          {human ? (
            <Button size="sm" variant="secondary" loading={resume.isPending} onClick={() => resume.mutate({ conversationId: conv.id })}>
              <Bot className="size-4" aria-hidden />{t('handoff.resume')}
            </Button>
          ) : (
            <Button size="sm" variant="secondary" disabled={resolved} loading={takeOver.isPending} onClick={() => takeOver.mutate({ conversationId: conv.id })}>
              <UserRound className="size-4" aria-hidden />{t('handoff.takeOver')}
            </Button>
          )}
          <Button size="icon" variant="ghost" onClick={() => setShowHistory((v) => !v)} aria-expanded={showHistory} aria-label={t('handoff.history')} title={t('handoff.history')}>
            <History className="size-4" aria-hidden />
          </Button>
        </span>
      </div>
      {error && <p className="bg-red-50 px-4 py-2 text-sm text-red-700">{errorMessage(t, error)}</p>}
      {showHistory && <HistoryList businessId={businessId} conversationId={conv.id} />}
    </div>
  );
}

function HistoryList({ businessId, conversationId }) {
  const { t, i18n } = useTranslation();
  const history = useConversationHistory(businessId, conversationId, true);
  if (history.isPending) return <div className="flex justify-center p-3"><Spinner /></div>;
  if (history.error) return <p className="px-4 py-2 text-sm text-red-700">{errorMessage(t, history.error)}</p>;
  if (!history.data.length) return <p className="px-4 py-2 text-sm text-slate-500">{t('handoff.historyEmpty')}</p>;
  return (
    <ol className="max-h-48 space-y-1 overflow-y-auto bg-white px-4 py-2 text-xs text-slate-600">
      {history.data.map((h) => (
        <li key={h.id} className="flex gap-2">
          <span className="shrink-0 text-slate-400">{formatDateTime(h.createdAt, i18n.language)}</span>
          <span>{historyText(h, t)}</span>
        </li>
      ))}
    </ol>
  );
}

function historyText(h, t) {
  const who = h.actorType === 'automation' ? t('handoff.actor.automation') : h.actorType === 'system' ? t('handoff.actor.system') : h.actorName ?? t('handoff.actor.someone');
  const reason = reasonText(h.note, t);
  switch (h.action) {
    case 'handoff_to_human': return t('handoff.event.handoff', { who }) + (reason ? ` (${reason})` : '');
    case 'returned_to_bot': return t('handoff.event.returned', { who }) + (reason ? ` (${reason})` : '');
    case 'assigned': return t('handoff.event.assigned', { who, member: h.memberName ?? '?' });
    case 'unassigned': return t('handoff.event.unassigned', { who }) + (reason ? ` (${reason})` : '');
    case 'status_changed': return t('handoff.event.status', { who, status: t(`inbox.status.${h.to}`) });
    case 'bot_paused': return t('handoff.event.botPaused');
    case 'bot_unpaused': return t('handoff.event.botUnpaused', { who });
    case 'marked_spam': return t('spam.eventMarked', { who });
    case 'unmarked_spam': return t('spam.eventUnmarked', { who });
    default: return h.action;
  }
}

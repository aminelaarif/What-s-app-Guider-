// The reply box. Enter sends, Shift+Enter adds a new line.
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { SendHorizontal } from 'lucide-react';
import { useSendReply } from '../../features/conversations/useConversations.js';
import { errorMessage } from '../../lib/errors.js';
import { newId } from '../../lib/newId.js';

const MAX = 4096;

export function Composer({ businessId, conversationId, connected, botAnswering = false }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const send = useSendReply(businessId, conversationId);
  const ref = useRef(null);

  const submit = () => {
    const body = text.trim();
    if (!body || !connected || body.length > MAX) return;
    // Not sent: put the text back (unless a new one was started), next to the error.
    send.mutate({ body, key: newId() }, { onError: () => setText((current) => current || body) });
    setText('');
    requestAnimationFrame(() => ref.current?.focus());
  };

  if (!connected) {
    return (
      <div className="border-t border-slate-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
        {t('inbox.notConnected')}{' '}
        <Link to={`/b/${businessId}/connections`} className="font-medium underline">{t('inbox.goToConnections')}</Link>
      </div>
    );
  }

  return (
    <div className="border-t border-slate-200 bg-white p-3">
      {send.error && <p className="mb-2 text-sm text-red-700">{errorMessage(t, send.error)}</p>}
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <textarea
          ref={ref}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          rows={Math.min(6, Math.max(1, text.split('\n').length))}
          maxLength={MAX}
          dir="auto"
          placeholder={t('inbox.replyPlaceholder')}
          aria-label={t('inbox.replyPlaceholder')}
          className="max-h-40 min-h-10 flex-1 resize-none rounded-md border border-slate-300 px-3 py-2 text-sm placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 focus:outline-none"
        />
        <button
          type="submit"
          disabled={!text.trim()}
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white hover:bg-emerald-700 disabled:bg-slate-300"
        >
          <SendHorizontal className="size-5 rtl:-scale-x-100" aria-hidden />
          <span className="sr-only">{t('inbox.send')}</span>
        </button>
      </form>
      <p className="mt-1 text-xs text-slate-400">{t('inbox.composerHint')}{botAnswering && ` ${t('handoff.replyStopsBot')}`}</p>
    </div>
  );
}

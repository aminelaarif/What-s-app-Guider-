// One message in the thread. Customer messages sit at the start, replies at
// the end (this flips automatically in Arabic).
import { useTranslation } from 'react-i18next';
import { RotateCw } from 'lucide-react';
import { cn } from '../../components/ui/cn.js';
import { MessageMedia } from './MessageMedia.jsx';
import { MessageTicks } from './MessageTicks.jsx';
import { timeOfDay } from './format.js';

const MEDIA_TYPES = new Set(['image', 'sticker', 'audio', 'video', 'document', 'location']);

export function MessageBubble({ businessId, message, onRetry, retrying }) {
  const { t, i18n } = useTranslation();
  const outbound = message.direction === 'outbound';
  const sender = outbound
    ? message.senderType === 'phone'
      ? t('inbox.fromPhone')
      : message.senderType === 'automation'
        ? message.automationSource
          ? t('inbox.fromAutomationSource', {
            source: t(`inbox.automationSources.${message.automationSource}`, { defaultValue: message.automationSource }),
          })
          : t('inbox.fromAutomation')
        : message.senderName
    : null;
  // A location's body is "description\nlat,lng": show only the description.
  const text = message.type === 'location' ? (message.body ?? '').split('\n').slice(0, -1).join('\n') : message.body;

  return (
    <div className={cn('flex', outbound ? 'justify-end' : 'justify-start')} data-message-id={message.id}>
      <div
        className={cn(
          'max-w-[80%] rounded-lg px-3 py-2 shadow-sm',
          outbound ? 'bg-emerald-50 text-slate-900' : 'bg-white text-slate-900',
          message.status === 'failed' && 'ring-1 ring-red-300',
        )}
      >
        {sender && <p className="mb-0.5 text-xs font-medium text-emerald-800">{sender}</p>}
        {MEDIA_TYPES.has(message.type) && (
          <div className={cn(text && 'mb-1.5')}>
            <MessageMedia businessId={businessId} message={message} />
          </div>
        )}
        {message.type === 'unsupported' && !text && <p className="text-sm text-slate-500 italic">{t('inbox.unsupported')}</p>}
        {message.type === 'contact' && !text && <p className="text-sm text-slate-500 italic">{t('inbox.types.contact')}</p>}
        {text && <p className="text-sm break-words whitespace-pre-wrap" dir="auto">{text}</p>}
        <div className="mt-1 flex items-center justify-end gap-1 text-[11px] text-slate-400">
          <time dateTime={message.timestamp}>{timeOfDay(message.timestamp, i18n.language)}</time>
          {outbound && <MessageTicks status={message.status} />}
        </div>
        {message.status === 'failed' && (
          <div className="mt-1 flex items-center justify-between gap-3 border-t border-red-100 pt-1.5">
            <p className="text-xs text-red-700">
              {t(`inbox.errors.${message.error?.code}`, { defaultValue: t('inbox.errors.SEND_FAILED') })}
            </p>
            {onRetry && message.senderType === 'agent' && (
              <button
                type="button"
                onClick={() => onRetry(message.id)}
                disabled={retrying}
                className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:underline disabled:opacity-50"
              >
                <RotateCw className="size-3" aria-hidden />
                {t('inbox.retry')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

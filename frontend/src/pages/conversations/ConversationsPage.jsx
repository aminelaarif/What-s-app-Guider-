// Conversations: the inbox. List on the left, the open conversation on the
// right. On phones, one at a time (the list, or the conversation with a back button).
import { useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { MessagesSquare } from 'lucide-react';
import { useCurrentBusiness } from '../../features/businesses/useBusinesses.js';
import { cn } from '../../components/ui/cn.js';
import { ConversationList } from './ConversationList.jsx';
import { Thread } from './Thread.jsx';

export function ConversationsPage() {
  const { t } = useTranslation();
  const { businessId } = useCurrentBusiness();
  const { conversationId } = useParams();

  return (
    <div className="-mx-4 -my-6 h-[calc(100dvh-3.5rem)] overflow-hidden border-slate-200 bg-white sm:-mx-6 lg:mx-0 lg:my-0 lg:h-[calc(100dvh-7.5rem)] lg:rounded-lg lg:border">
      <div className="grid h-full grid-cols-1 md:grid-cols-[20rem_minmax(0,1fr)] xl:grid-cols-[24rem_minmax(0,1fr)]">
        <aside className={cn('min-h-0 min-w-0 border-e border-slate-200', conversationId ? 'hidden md:block' : 'block')}>
          <ConversationList businessId={businessId} selectedId={conversationId} />
        </aside>
        <section className={cn('min-h-0 min-w-0', conversationId ? 'block' : 'hidden md:block')}>
          {conversationId ? (
            <Thread key={conversationId} businessId={businessId} conversationId={conversationId} />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 bg-slate-50 p-8 text-center">
              <MessagesSquare className="size-10 text-slate-300" aria-hidden />
              <p className="font-medium text-slate-700">{t('inbox.pickTitle')}</p>
              <p className="max-w-sm text-sm text-slate-500">{t('inbox.pickDescription')}</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

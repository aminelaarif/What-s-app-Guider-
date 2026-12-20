// "What the bot understood": the last analysis n8n made of this customer's
// messages (intent, language, what it matched, details it picked up). Shown to
// the whole team, under the handling bar. Closed by default: one line.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Sparkles } from 'lucide-react';
import { useConversationAnalysis } from '../../features/ai/useAi.js';
import { formatDateTime } from '../../lib/relativeTime.js';
import { cn } from '../../components/ui/cn.js';

export function AnalysisBar({ businessId, conversationId }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const query = useConversationAnalysis(businessId, conversationId);
  const items = query.data?.items ?? [];
  const last = items[0];
  if (!last) return null;

  const entities = Object.entries(last.entities ?? {}).filter(([, v]) => v);
  return (
    <div className="border-b border-slate-200 bg-violet-50/40 text-sm">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-4 py-1.5 text-start text-slate-700 hover:bg-violet-50"
      >
        <Sparkles className="size-4 shrink-0 text-violet-600" aria-hidden />
        <span className="font-medium">{t('ai.understood')}</span>
        <span className="min-w-0 truncate text-slate-600">
          {t(`ai.intent.${last.intent}`)}
          {last.language && <>{' · '}{t(`languages.${last.language}`)}</>}
          {last.urgent && <>{' · '}<span className="font-medium text-red-700">{t('ai.urgent')}</span></>}
          {last.summary && <>{' · '}<span dir="auto">{last.summary}</span></>}
        </span>
        <ChevronDown className={cn('ms-auto size-4 shrink-0 text-slate-500 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 px-4 pb-3 pt-1 text-slate-700">
          <dt className="text-slate-500">{t('ai.source')}</dt>
          <dd>{t(`ai.sources.${last.source}`)}{last.error && <span className="text-amber-800"> · {t('ai.errorNote', { error: last.error })}</span>}</dd>
          <dt className="text-slate-500">{t('ai.languageLabel')}</dt>
          <dd>{last.language ? t(`ai.languageSources.${last.languageSource}`, { language: t(`languages.${last.language}`) }) : '—'}</dd>
          <dt className="text-slate-500">{t('ai.matchLabel')}</dt>
          <dd>
            {last.match ? t(`replies.kind.${last.match.kind}`) : t('ai.noMatch')}
            {last.confidence != null && ` · ${t('ai.confidenceValue', { value: Math.round(last.confidence * 100) })}`}
          </dd>
          {last.wantsHuman && (<><dt className="text-slate-500">{t('ai.wantsHumanLabel')}</dt><dd>{t('ai.wantsHuman')}</dd></>)}
          {last.sentiment && (<><dt className="text-slate-500">{t('ai.sentimentLabel')}</dt><dd>{t(`ai.sentiments.${last.sentiment}`)}</dd></>)}
          {entities.map(([k, v]) => (
            <Entity key={k} label={t(`ai.fields.${k}`)} value={v} />
          ))}
          {last.actions?.length > 0 && (<><dt className="text-slate-500">{t('ai.didLabel')}</dt><dd>{last.actions.map((a) => t(`ai.actions.${a.split(':')[0]}`, { defaultValue: a })).join(', ')}</dd></>)}
          <dt className="text-slate-500">{t('ai.when')}</dt>
          <dd>{formatDateTime(last.createdAt, i18n.language)}</dd>
        </dl>
      )}
    </div>
  );
}

function Entity({ label, value }) {
  return (<><dt className="text-slate-500">{label}</dt><dd dir="auto">{String(value)}</dd></>);
}

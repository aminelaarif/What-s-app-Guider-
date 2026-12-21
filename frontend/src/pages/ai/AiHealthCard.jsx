// How the AI did in the last 24 hours, for the number shown (or all numbers):
// messages Gemini read, messages handled by the keyword fallback (Gemini was
// off, slow, or out of free quota), and the last error. Shown on the AI page
// and on Automation status.
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Gauge, KeyRound, Sparkles } from 'lucide-react';
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { useAiUsage } from '../../features/ai/useAi.js';
import { errorMessage } from '../../lib/errors.js';
import { formatDateTime } from '../../lib/relativeTime.js';

function Stat({ icon: Icon, label, value, tone }) {
  const { i18n } = useTranslation();
  return (
    <div className="flex items-center gap-3 rounded-md border border-slate-200 px-4 py-3">
      <Icon className={`size-5 shrink-0 ${tone}`} aria-hidden />
      <div className="min-w-0">
        <p className="text-2xl font-semibold tabular-nums text-slate-900">{new Intl.NumberFormat(i18n.language).format(value)}</p>
        <p className="text-sm text-slate-500">{label}</p>
      </div>
    </div>
  );
}

// aiEnabled false (the number reads with keywords on purpose): no "AI never answered" warning.
export function AiHealthCard({ businessId, accountId, showLink = false, aiEnabled = true }) {
  const { t, i18n } = useTranslation();
  const usage = useAiUsage(businessId, accountId);
  const d = usage.data;
  return (
    <Card>
      <CardHeader
        title={<span className="flex items-center gap-2"><Sparkles className="size-5 text-violet-600" aria-hidden />{t('ai.health.title')}</span>}
        description={t('ai.health.description')}
        actions={showLink ? <Link to={`/b/${businessId}/ai-assistant`} className="text-sm font-medium text-emerald-700 hover:underline">{t('ai.health.open')}</Link> : null}
      />
      <CardBody className="space-y-3">
        {usage.error && <Alert tone="error">{errorMessage(t, usage.error)}</Alert>}
        {d && (
          <>
            <div className="grid gap-3 sm:grid-cols-3" data-testid="ai-usage">
              <Stat icon={Sparkles} tone="text-violet-600" label={t('ai.health.ai')} value={d.last24h.ai} />
              <Stat icon={KeyRound} tone="text-slate-500" label={t('ai.health.fallback')} value={d.last24h.fallback} />
              <Stat icon={Gauge} tone="text-amber-600" label={t('ai.health.rateLimited')} value={d.last24h.rateLimited} />
            </div>
            {aiEnabled && d.last24h.fallback > 0 && d.last24h.ai === 0 && <Alert tone="warning">{t('ai.health.allFallback')}</Alert>}
            {d.lastError && (
              <p className="flex items-start gap-2 text-sm text-slate-600">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
                <span>
                  {t('ai.health.lastError', { time: formatDateTime(d.lastError.at, i18n.language) })}{' '}
                  <code className="rounded bg-slate-100 px-1 text-xs" dir="ltr">{d.lastError.error}</code>
                </span>
              </p>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}

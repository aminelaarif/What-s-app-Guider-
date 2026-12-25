// "Test a message": type what a customer might write and see what n8n
// understands (intent, language, which keyword rule or FAQ answers, details)
// and what the bot would send. It runs the real decision in n8n (Gemini, or
// the keyword fallback), in dry run: nothing is sent and nothing is saved.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlaskConical, Search } from 'lucide-react';
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { Input, Select } from '../../components/ui/Input.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { useTestMessage } from '../../features/ai/useAi.js';
import { errorMessage } from '../../lib/errors.js';
import { Bubble, languagesFor, useNumberScope } from './parts.jsx';

const SOURCE_TONES = { ai: 'info', fallback: 'warning', rules: 'neutral' };

export function TestMatchCard({ businessId, business }) {
  const { t } = useTranslation();
  const { accounts, several, selected } = useNumberScope(businessId);
  const [text, setText] = useState('');
  const [accountId, setAccountId] = useState(null); // null = follow the page's number
  const [language, setLanguage] = useState('');
  const test = useTestMessage(businessId);
  // With one number there is nothing to pick: test that number, as the bot answers on it.
  const number = accountId ?? selected ?? (several ? '' : accounts[0]?.id ?? '');

  const run = (e) => {
    e.preventDefault();
    if (text.trim()) test.mutate({ text: text.trim(), accountId: number, language });
  };
  const r = test.data;

  return (
    <Card>
      <CardHeader
        title={<span className="flex items-center gap-2"><FlaskConical className="size-5 text-emerald-600" aria-hidden />{t('replies.test.title')}</span>}
        description={t('replies.test.description')}
      />
      <CardBody className="space-y-4">
        <form onSubmit={run} className="flex flex-wrap items-end gap-2">
          <label className="min-w-56 flex-1 text-xs font-medium text-slate-600">
            {t('replies.test.message')}
            <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} dir="auto" placeholder={t('replies.test.placeholder')} className="mt-1" />
          </label>
          {several && (
            <label className="w-full text-xs font-medium text-slate-600 sm:w-auto">
              {t('replies.test.number')}
              <Select value={number} onChange={(e) => setAccountId(e.target.value)} className="mt-1 sm:w-44!">
                <option value="">{t('replies.test.sharedOnly')}</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </Select>
            </label>
          )}
          <label className="w-full text-xs font-medium text-slate-600 sm:w-auto">
            {t('replies.test.language')}
            <Select value={language} onChange={(e) => setLanguage(e.target.value)} className="mt-1 sm:w-52!">
              <option value="">{t('replies.test.autoLanguage')}</option>
              {languagesFor(business).map((l) => <option key={l} value={l}>{t(`languages.${l}`)}</option>)}
            </Select>
          </label>
          <Button type="submit" loading={test.isPending} disabled={!text.trim()}>
            <Search className="size-4" aria-hidden />{t('replies.test.run')}
          </Button>
        </form>

        {test.error && <Alert tone="error">{errorMessage(t, test.error)}</Alert>}
        {r && <Result r={r} />}
      </CardBody>
    </Card>
  );
}

function Result({ r }) {
  const { t } = useTranslation();
  const entities = Object.entries(r.entities ?? {}).filter(([, v]) => v);
  // Orders and menus send a text too, but the backend does it (order_ask, menu_show…).
  const sends = (r.actions ?? []).filter((a) => a.type.startsWith('order_') || a.type === 'menu_show' || (a.type === 'send' && a.text));
  const menu = sends.some((a) => a.type === 'menu_show' || a.source === 'menu');
  const handoff = (r.actions ?? []).some((a) => a.type === 'handoff');

  if (r.stop) {
    return <Alert tone="info">{t(`replies.test.stopped.${r.reason}`, { defaultValue: t('replies.test.stopped.other', { reason: r.reason ?? '' }) })}</Alert>;
  }

  return (
    <div className="space-y-3" aria-live="polite" data-testid="test-result">
      <p className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
        {r.source && <Badge tone={SOURCE_TONES[r.source]}>{t(`ai.sources.${r.source}`)}</Badge>}
        {r.intent && <Badge>{t(`ai.intent.${r.intent}`)}</Badge>}
        {r.language && <span>{t(`ai.languageSources.${r.languageSource}`, { language: t(`languages.${r.language}`) })}</span>}
        {r.urgent && <span className="font-medium text-red-700">{t('ai.urgent')}</span>}
        {r.latencyMs != null && <span>{t('replies.test.latency', { ms: r.latencyMs })}</span>}
      </p>
      {r.error && <Alert tone="warning">{t('replies.test.fallbackBecause', { error: r.error })}</Alert>}
      {r.summary && <p className="text-sm text-slate-700" dir="auto">{r.summary}</p>}

      {r.match ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-slate-800">
          <Badge tone="success">{t(`replies.kind.${r.match.kind}`)}</Badge>
          <span className="font-medium" dir="auto">{r.match.label ?? '—'}</span>
          {r.match.confidence != null && <span className="text-xs text-slate-500">{t('ai.confidenceValue', { value: Math.round(r.match.confidence * 100) })}</span>}
        </p>
      ) : !menu && (
        <p className="text-sm text-slate-600">{t('replies.test.noMatch')}</p>
      )}

      {entities.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          {entities.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-slate-500">{t(`ai.fields.${k}`)}</dt>
              <dd className="text-slate-800" dir="auto">{String(v)}</dd>
            </div>
          ))}
        </dl>
      )}

      <div className="space-y-2">
        <p className="text-xs font-medium text-slate-500">{t('replies.test.wouldDo')}</p>
        {sends.map((a, i) => (
          <div key={i} className="space-y-1">
            <p className="text-xs text-slate-500">{t(`replies.test.sendLabel.${a.source ?? a.type}`, { defaultValue: a.source ?? a.type })}</p>
            {a.text && <Bubble text={a.text} language={r.language} />}
          </div>
        ))}
        {handoff && <p className="text-sm font-medium text-amber-800">{t('replies.test.handsOver')}</p>}
        {!sends.length && !handoff && <p className="text-sm text-slate-600">{t('replies.test.nothingSent')}</p>}
      </div>
      <p className="text-xs text-slate-400">{t('replies.test.alsoNote')}</p>
    </div>
  );
}

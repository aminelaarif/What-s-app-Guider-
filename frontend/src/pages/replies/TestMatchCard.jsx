// "Test a message" (M10): type what a customer might write and see which
// keyword rule or FAQ would answer, in which language, and why the others
// didn't. Same matching as real messages; nothing is sent.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlaskConical, Search } from 'lucide-react';
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { Input, Select } from '../../components/ui/Input.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { useTestMatch } from '../../features/replies/useReplies.js';
import { errorMessage } from '../../lib/errors.js';
import { Bubble, ScopeBadge, languagesFor, useNumberScope } from './parts.jsx';

const KIND_LABEL = { keyword: 'replies.kind.keyword', faq: 'replies.kind.faq' };

export function TestMatchCard({ businessId, business }) {
  const { t } = useTranslation();
  const { accounts, several, selected } = useNumberScope(businessId);
  const [text, setText] = useState('');
  const [accountId, setAccountId] = useState(null); // null = follow the page's number
  const [language, setLanguage] = useState('');
  const test = useTestMatch(businessId);
  const number = accountId ?? selected ?? '';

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
            <Select value={language} onChange={(e) => setLanguage(e.target.value)} className="mt-1 sm:w-44!">
              <option value="">{t('replies.test.autoLanguage')}</option>
              {languagesFor(business).map((l) => <option key={l} value={l}>{t(`languages.${l}`)}</option>)}
            </Select>
          </label>
          <Button type="submit" loading={test.isPending} disabled={!text.trim()}>
            <Search className="size-4" aria-hidden />{t('replies.test.run')}
          </Button>
        </form>

        {test.error && <Alert tone="error">{errorMessage(t, test.error)}</Alert>}

        {r && (
          <div className="space-y-3" aria-live="polite">
            <p className="text-xs text-slate-500">
              {t(`replies.test.languageSource.${r.languageSource}`, { language: t(`languages.${r.language}`) })}
              {' · '}
              {t('replies.test.normalized')} <code className="rounded bg-slate-100 px-1" dir="auto">{r.textNormalized || '—'}</code>
            </p>
            {r.winner ? (
              <div className="space-y-2 rounded-md border border-emerald-200 bg-emerald-50/50 p-3">
                <p className="flex flex-wrap items-center gap-2 text-sm text-slate-800">
                  <Badge tone="success">{t(KIND_LABEL[r.winner.kind])}</Badge>
                  <span className="font-medium" dir="auto">{r.winner.label}</span>
                  {several && <ScopeBadge accountId={r.winner.accountId} accounts={accounts} />}
                </p>
                <p className="text-sm text-slate-600">
                  {t('replies.test.because', { keyword: r.winner.keyword })}
                  {r.winner.priority > 0 && ` · ${t('replies.priorityValue', { value: r.winner.priority })}`}
                </p>
                {r.winner.actionType === 'handoff' && <p className="text-sm font-medium text-amber-800">{t('replies.test.handsOver')}</p>}
                {r.winner.reply && <Bubble text={r.winner.reply.text} language={r.winner.reply.language} />}
                {r.winner.reply?.fellBack && (
                  <p className="text-xs text-amber-800">
                    {t('replies.test.fellBack', { asked: t(`languages.${r.language}`), used: t(`languages.${r.winner.reply.language}`) })}
                  </p>
                )}
              </div>
            ) : (
              <Alert tone="info">{t('replies.test.noMatch')}</Alert>
            )}
            {r.candidates.length > 1 && (
              <div>
                <p className="mb-1 text-xs font-medium text-slate-500">{t('replies.test.othersTitle')}</p>
                <ul className="space-y-1">
                  {r.candidates.slice(1).map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                      <Badge>{t(KIND_LABEL[c.kind])}</Badge>
                      <span dir="auto">{c.label}</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-xs">{t(`replies.test.lost.${c.lostBecause}`, { keyword: c.keyword })}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="text-xs text-slate-400">{t('replies.test.alsoNote')}</p>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

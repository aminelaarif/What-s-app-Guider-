// The form to add or edit an FAQ or a keyword rule (M10), in a dialog.
//
//   FAQ:  keywords + a question and its answer in each language
//   Rule: a name + keywords + what it does: reply with a text in each language,
//         or (M12) hand the conversation to a person (its text is optional)
// Both: which number it answers on, how keywords match, priority, on/off.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { Modal } from '../../components/ui/Modal.jsx';
import { FormField } from '../../components/ui/FormField.jsx';
import { Input, Select, Textarea } from '../../components/ui/Input.jsx';
import { Toggle } from '../../components/ui/Toggle.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { cn } from '../../components/ui/cn.js';
import { fillTemplate } from '../../lib/template.js';
import { errorMessage } from '../../lib/errors.js';
import { Bubble, KeywordsInput, RTL, languagesFor } from './parts.jsx';

const MATCH_TYPES = ['contains_any', 'starts_with', 'exact'];
const PLACEHOLDERS = ['customer_name', 'business_name'];

function emptyForm(kind, business, accountId) {
  const texts = {};
  for (const lng of languagesFor(business)) texts[lng] = kind === 'faqs' ? { question: '', answer: '' } : { body: '' };
  return { name: '', keywords: [], accountId: accountId ?? '', matchType: 'contains_any', priority: 0, isEnabled: true, actionType: 'reply_text', texts };
}

function toForm(kind, business, item) {
  const children = kind === 'faqs' ? item.translations : item.replies;
  const form = emptyForm(kind, business, item.accountId);
  for (const lng of languagesFor(business, children.map((c) => c.language))) {
    const c = children.find((x) => x.language === lng);
    form.texts[lng] = kind === 'faqs' ? { question: c?.question ?? '', answer: c?.answer ?? '' } : { body: c?.body ?? '' };
  }
  return { ...form, name: item.name ?? '', keywords: item.keywords, matchType: item.matchType, priority: item.priority, isEnabled: item.isEnabled, actionType: item.actionType ?? 'reply_text' };
}

// item = the FAQ/rule to edit, or null to add one. defaultAccountId = the number picked on the page.
export function ReplyEditor({ kind, open, onClose, item, business, accounts, defaultAccountId, onSave, saving, error }) {
  const { t } = useTranslation();
  const isFaq = kind === 'faqs';
  const [form, setForm] = useState(() => emptyForm(kind, business, defaultAccountId));
  const [tab, setTab] = useState(business.defaultLanguage);
  const [problems, setProblems] = useState({});
  const [advanced, setAdvanced] = useState(false);

  // Fill the form each time the dialog opens (not when the list refreshes
  // behind it, which would wipe what is being typed).
  useEffect(() => {
    if (!open) return;
    setForm(item ? toForm(kind, business, item) : emptyForm(kind, business, defaultAccountId));
    setTab(business.defaultLanguage);
    setProblems({});
    setAdvanced(Boolean(item && (item.priority > 0 || item.matchType !== 'contains_any')));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item?.id]);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setText = (lng, patch) => setForm((f) => ({ ...f, texts: { ...f.texts, [lng]: { ...f.texts[lng], ...patch } } }));
  const filled = (v) => (isFaq ? v.question.trim() || v.answer.trim() : v.body.trim());
  const complete = (v) => (isFaq ? v.question.trim() && v.answer.trim() : v.body.trim());
  const languages = Object.keys(form.texts);
  const isHandoff = !isFaq && form.actionType === 'handoff';
  const missing = languages.filter((l) => business.enabledLanguages.includes(l) && !complete(form.texts[l]));

  const submit = (e) => {
    e.preventDefault();
    const found = {};
    if (!isFaq && !form.name.trim()) found.name = t('replies.errors.name');
    if (!form.keywords.length) found.keywords = t('replies.errors.keywords');
    const half = languages.find((l) => filled(form.texts[l]) && !complete(form.texts[l]));
    if (half) { found.texts = t(isFaq ? 'replies.errors.questionAndAnswer' : 'replies.errors.reply', { language: t(`languages.${half}`) }); setTab(half); }
    else if (!isHandoff && !languages.some((l) => complete(form.texts[l]))) found.texts = t(isFaq ? 'replies.errors.oneFaqLanguage' : 'replies.errors.oneReplyLanguage');
    setProblems(found);
    if (Object.keys(found).length) return;

    const children = languages.filter((l) => complete(form.texts[l])).map((language) => (isFaq
      ? { language, question: form.texts[language].question.trim(), answer: form.texts[language].answer.trim() }
      : { language, body: form.texts[language].body.trim() }));
    onSave({
      id: item?.id,
      ...(isFaq ? { translations: children } : { name: form.name.trim(), replies: children, actionType: form.actionType }),
      keywords: form.keywords,
      accountId: form.accountId || null,
      matchType: form.matchType,
      priority: Number(form.priority),
      isEnabled: form.isEnabled,
    });
  };

  const current = form.texts[tab] ?? Object.values(form.texts)[0];
  const preview = useMemo(() => {
    const body = isFaq ? current?.answer : current?.body;
    return body?.trim() ? fillTemplate(body, { customer_name: t('welcome.exampleName', { lng: tab }), business_name: business.name }) : '';
  }, [current, isFaq, tab, business.name, t]);

  const title = item
    ? t(isFaq ? 'replies.faq.editTitle' : 'replies.rule.editTitle')
    : t(isFaq ? 'replies.faq.addTitle' : 'replies.rule.addTitle');

  return (
    <Modal open={open} onClose={onClose} title={title} size="lg">
      <form onSubmit={submit} noValidate className="space-y-5">
        {error && <Alert tone="error">{errorMessage(t, error)}</Alert>}

        {!isFaq && (
          <FormField label={t('replies.rule.name')} hint={t('replies.rule.nameHint')} error={problems.name}>
            <Input value={form.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} placeholder={t('replies.rule.namePlaceholder')} />
          </FormField>
        )}

        <FormField label={t('replies.keywords')} hint={t('replies.keywordsHint')} error={problems.keywords}>
          <KeywordsInput value={form.keywords} onChange={(keywords) => set({ keywords })} invalid={Boolean(problems.keywords)} />
        </FormField>

        {accounts.length > 1 && (
          <FormField label={t('replies.answersOn')} hint={form.accountId ? t('replies.answersOnNumberHint') : t('replies.answersOnAllHint')}>
            <Select value={form.accountId} onChange={(e) => set({ accountId: e.target.value })}>
              <option value="">{t('topbar.allNumbers')}</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </Select>
          </FormField>
        )}

        {!isFaq && (
          <FormField label={t('replies.rule.action')} hint={t(`replies.rule.actions.${form.actionType}.hint`)}>
            <Select value={form.actionType} onChange={(e) => set({ actionType: e.target.value })}>
              {['reply_text', 'handoff'].map((a) => <option key={a} value={a}>{t(`replies.rule.actions.${a}.label`)}</option>)}
            </Select>
          </FormField>
        )}

        {/* Texts, one tab per language */}
        <div>
          <p className="mb-1.5 text-sm font-medium text-slate-700">{t(isFaq ? 'replies.faq.texts' : isHandoff ? 'replies.rule.handoffTexts' : 'replies.rule.texts')}</p>
          {isHandoff && <p className="mb-2 text-xs text-slate-500">{t('replies.rule.handoffTextsHint')}</p>}
          <div role="tablist" className="flex flex-wrap gap-1 border-b border-slate-200">
            {languages.map((lng) => (
              <button
                key={lng}
                type="button"
                role="tab"
                aria-selected={tab === lng}
                onClick={() => setTab(lng)}
                className={cn(
                  '-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm',
                  tab === lng ? 'border-emerald-600 font-medium text-emerald-800' : 'border-transparent text-slate-500 hover:text-slate-800',
                )}
              >
                <span lang={lng}>{t(`languages.${lng}`)}</span>
                <span className={cn('size-1.5 rounded-full', complete(form.texts[lng]) ? 'bg-emerald-500' : 'bg-slate-300')} aria-hidden />
              </button>
            ))}
          </div>
          <div className="space-y-3 pt-3">
            {isFaq && (
              <Input
                aria-label={t('replies.faq.question')}
                value={current.question}
                maxLength={200}
                dir={RTL.has(tab) ? 'rtl' : 'ltr'}
                lang={tab}
                placeholder={t('replies.faq.questionPlaceholder', { lng: tab })}
                onChange={(e) => setText(tab, { question: e.target.value })}
              />
            )}
            <Textarea
              aria-label={t(isFaq ? 'replies.faq.answer' : 'replies.rule.reply')}
              rows={4}
              maxLength={2000}
              dir={RTL.has(tab) ? 'rtl' : 'ltr'}
              lang={tab}
              value={isFaq ? current.answer : current.body}
              placeholder={t(isFaq ? 'replies.faq.answerPlaceholder' : 'replies.rule.replyPlaceholder', { lng: tab })}
              onChange={(e) => setText(tab, isFaq ? { answer: e.target.value } : { body: e.target.value })}
            />
            <div className="flex flex-wrap items-center gap-2">
              {PLACEHOLDERS.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setText(tab, isFaq ? { answer: `${current.answer}{{${key}}}` } : { body: `${current.body}{{${key}}}` })}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
                >
                  + {t(`welcome.placeholders.${key}`)}
                </button>
              ))}
              {!business.enabledLanguages.includes(tab) && <Badge tone="warning">{t('welcome.notEnabledBadge')}</Badge>}
            </div>
            {preview && <Bubble text={preview} language={tab} />}
            {problems.texts && <p className="text-xs text-red-600">{problems.texts}</p>}
            {!problems.texts && !isHandoff && missing.length > 0 && missing.length < languages.length && (
              <p className="text-xs text-slate-500">
                {t('replies.missingLanguages', { languages: missing.map((l) => t(`languages.${l}`)).join(', '), fallback: t(`languages.${business.defaultLanguage}`) })}
              </p>
            )}
          </div>
        </div>

        {/* Advanced: match type and priority */}
        <div className="rounded-md border border-slate-200">
          <button type="button" onClick={() => setAdvanced((a) => !a)} aria-expanded={advanced} className="flex w-full items-center justify-between px-3 py-2 text-sm font-medium text-slate-700">
            {t('replies.advanced')}
            <ChevronDown className={cn('size-4 transition-transform', advanced && 'rotate-180')} aria-hidden />
          </button>
          {advanced && (
            <div className="grid gap-4 border-t border-slate-200 p-3 sm:grid-cols-2">
              <FormField label={t('replies.matchType')} hint={t(`replies.matchTypes.${form.matchType}.hint`)}>
                <Select value={form.matchType} onChange={(e) => set({ matchType: e.target.value })}>
                  {MATCH_TYPES.map((m) => <option key={m} value={m}>{t(`replies.matchTypes.${m}.label`)}</option>)}
                </Select>
              </FormField>
              <FormField label={t('replies.priority')} hint={t('replies.priorityHint')}>
                <Input type="number" min={0} max={100} value={form.priority} onChange={(e) => set({ priority: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} />
              </FormField>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <Toggle checked={form.isEnabled} onChange={(v) => set({ isEnabled: v })} label={t('replies.enabled')} />
            {form.isEnabled ? t('replies.enabledOn') : t('replies.enabledOff')}
          </label>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" loading={saving}>{saving ? t('common.saving') : t('common.save')}</Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

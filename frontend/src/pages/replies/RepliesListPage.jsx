// FAQs and Keyword rules pages (M10). Same layout for both:
//   - number chips (same choice as the top-bar picker): "All numbers" shows
//     every item; a number shows what answers on it (its own + all-numbers ones)
//   - the list, with keywords, languages, scope, times sent, on/off switch
//   - "Test a message" at the bottom
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { CircleHelp, Pencil, Plus, Search, Tag, Trash2, TriangleAlert } from 'lucide-react';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Card } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Toggle } from '../../components/ui/Toggle.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.jsx';
import { normalizeForSearch } from '../../lib/searchText.js';
import { NumberPills } from '../../components/numbers/NumberPills.jsx';
import { useCurrentBusiness } from '../../features/businesses/useBusinesses.js';
import { useDeleteReplyItem, useReplyItems, useSaveReplyItem, useToggleReplyItem } from '../../features/replies/useReplies.js';
import { errorMessage } from '../../lib/errors.js';
import { ScopeBadge, languagesFor, useNumberScope } from './parts.jsx';
import { ReplyEditor } from './ReplyEditor.jsx';
import { TestMatchCard } from './TestMatchCard.jsx';

const CONFIG = {
  faqs: { icon: CircleHelp, nav: 'nav.faqs', ns: 'replies.faq' },
  'keyword-rules': { icon: Tag, nav: 'nav.keywordRules', ns: 'replies.rule' },
};

// The title of an item in the dashboard language when it has one.
function titleOf(kind, item, language, defaultLanguage) {
  if (kind === 'keyword-rules') return item.name;
  const tr = item.translations.find((x) => x.language === language)
    ?? item.translations.find((x) => x.language === defaultLanguage) ?? item.translations[0];
  return tr?.question ?? '';
}
const textsOf = (kind, item) => (kind === 'faqs' ? item.translations.map((x) => `${x.question} ${x.answer}`) : item.replies.map((x) => x.body));

export function RepliesListPage({ kind }) {
  const { t, i18n } = useTranslation();
  const cfg = CONFIG[kind];
  const { business, businessId, canManage } = useCurrentBusiness();
  const { accounts, several, selected } = useNumberScope(businessId);
  const query = useReplyItems(businessId, kind);
  const save = useSaveReplyItem(businessId, kind);
  const toggle = useToggleReplyItem(businessId, kind);
  const remove = useDeleteReplyItem(businessId, kind);
  const [editing, setEditing] = useState(null); // null = closed, {} = new, item = edit
  const [deleting, setDeleting] = useState(null);
  const [search, setSearch] = useState('');

  const items = useMemo(() => query.data ?? [], [query.data]);
  const counts = useMemo(() => {
    const c = { all: items.length };
    for (const a of accounts) c[a.id] = items.filter((i) => !i.accountId || i.accountId === a.id).length;
    return c;
  }, [items, accounts]);
  const shown = useMemo(() => {
    const q = normalizeForSearch(search);
    return items
      .filter((i) => !selected || !i.accountId || i.accountId === selected)
      .filter((i) => !q || normalizeForSearch([titleOf(kind, i, i18n.language, business?.defaultLanguage), ...i.keywords, ...textsOf(kind, i)].join(' ')).includes(q));
  }, [items, selected, search, kind, i18n.language, business?.defaultLanguage]);
  const byId = useMemo(() => Object.fromEntries(items.map((i) => [i.id, i])), [items]);

  if (!business || query.isPending) return <div className="flex justify-center p-10"><Spinner /></div>;
  if (query.error) return <Alert tone="error">{errorMessage(t, query.error)}</Alert>;

  const close = () => { setEditing(null); save.reset(); };
  const onSave = (body) => save.mutate(body, { onSuccess: close });
  const Icon = cfg.icon;

  return (
    <>
      <PageHeader
        title={t(cfg.nav)}
        description={t(`${cfg.ns}.subtitle`)}
        actions={canManage && <Button onClick={() => setEditing({})}><Plus className="size-4" aria-hidden />{t(`${cfg.ns}.add`)}</Button>}
      />
      <div className="space-y-6">
        {!business.automationEnabled && (
          <Alert tone="warning">
            {t('welcome.automationOff')}{' '}
            <Link to={`/b/${businessId}/settings`} className="font-medium underline">{t('nav.settings')}</Link>
          </Alert>
        )}
        {!canManage && <Alert tone="info">{t('common.readOnly')}</Alert>}
        <p className="text-sm text-slate-500">
          {t(`${cfg.ns}.how`)}{' '}
          <Link to={`/b/${businessId}/automated-replies`} className="font-medium text-emerald-700 underline">{t('replies.howLink')}</Link>
        </p>

        <div className="flex flex-wrap items-end justify-between gap-4">
          <NumberPills businessId={businessId} label={t('replies.numberFilter')} counts={counts} />
          {items.length > 0 && (
            <label className="relative ms-auto w-full sm:w-64">
              <span className="sr-only">{t('replies.search')}</span>
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('replies.search')} className="ps-9" />
            </label>
          )}
        </div>

        {(toggle.error || remove.error) && <Alert tone="error">{errorMessage(t, toggle.error || remove.error)}</Alert>}

        {items.length === 0 ? (
          <EmptyState icon={Icon} title={t(`${cfg.ns}.emptyTitle`)} description={t(`${cfg.ns}.emptyDescription`)}>
            {canManage && <Button onClick={() => setEditing({})}><Plus className="size-4" aria-hidden />{t(`${cfg.ns}.add`)}</Button>}
          </EmptyState>
        ) : shown.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-300 bg-white px-5 py-8 text-center text-sm text-slate-500">
            {search ? t('replies.noResults') : t('replies.noneForNumber')}
          </p>
        ) : (
          <Card>
            <ul className="divide-y divide-slate-100">
              {shown.map((item) => (
                <ItemRow
                  key={item.id}
                  kind={kind}
                  item={item}
                  title={titleOf(kind, item, i18n.language, business.defaultLanguage)}
                  business={business}
                  accounts={accounts}
                  several={several}
                  canManage={canManage}
                  conflictTitle={(id) => (byId[id] ? titleOf(kind, byId[id], i18n.language, business.defaultLanguage) : '')}
                  onToggle={(isEnabled) => toggle.mutate({ id: item.id, isEnabled })}
                  onEdit={() => setEditing(item)}
                  onDelete={() => setDeleting(item)}
                />
              ))}
            </ul>
          </Card>
        )}

        {canManage && <TestMatchCard businessId={businessId} business={business} />}
      </div>

      {canManage && (
        <ReplyEditor
          kind={kind}
          open={editing !== null}
          onClose={close}
          item={editing?.id ? editing : null}
          business={business}
          accounts={accounts}
          defaultAccountId={selected}
          onSave={onSave}
          saving={save.isPending}
          error={save.error}
        />
      )}
      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={() => remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
        loading={remove.isPending}
        title={t(`${cfg.ns}.deleteTitle`)}
        description={t('replies.deleteDescription', { title: deleting ? titleOf(kind, deleting, i18n.language, business.defaultLanguage) : '' })}
        confirmLabel={t('replies.delete')}
      />
    </>
  );
}

function ItemRow({ kind, item, title, business, accounts, several, canManage, conflictTitle, onToggle, onEdit, onDelete }) {
  const { t } = useTranslation();
  const children = kind === 'faqs' ? item.translations : item.replies;
  // Languages in the business's order (default first), not the database's.
  const has = new Set(languagesFor(business, children.map((c) => c.language)).filter((l) => children.some((c) => c.language === l)));
  // A handoff rule without its own text uses the number's handoff text: nothing is missing.
  const missing = item.actionType === 'handoff' && !children.length ? [] : business.enabledLanguages.filter((l) => !has.has(l));
  const MAX_SHOWN = 8;

  return (
    <li className={`flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-start ${item.isEnabled ? '' : 'bg-slate-50/70'}`}>
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <p className={`text-sm font-medium ${item.isEnabled ? 'text-slate-900' : 'text-slate-500'}`} dir="auto">{title}</p>
          {several && <ScopeBadge accountId={item.accountId} accounts={accounts} />}
          {item.actionType === 'handoff' && <Badge tone="warning">{t('replies.rule.handoffBadge')}</Badge>}
          {!item.isEnabled && <Badge>{t('replies.off')}</Badge>}
          {item.priority > 0 && <Badge tone="info">{t('replies.priorityValue', { value: item.priority })}</Badge>}
          {item.matchType !== 'contains_any' && <Badge tone="neutral">{t(`replies.matchTypes.${item.matchType}.label`)}</Badge>}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {item.keywords.slice(0, MAX_SHOWN).map((k) => (
            <span key={k} className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs text-emerald-900" dir="auto">{k}</span>
          ))}
          {item.keywords.length > MAX_SHOWN && <span className="text-xs text-slate-400">+{item.keywords.length - MAX_SHOWN}</span>}
        </div>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
          <span>{has.size ? [...has].map((l) => t(`languages.${l}`)).join(' · ') : t('replies.rule.usesHandoffText')}</span>
          {missing.length > 0 && (
            <span className="text-amber-700">{t('replies.missingShort', { languages: missing.map((l) => t(`languages.${l}`)).join(', ') })}</span>
          )}
          <span>{t('replies.hits', { count: item.hitCount })}</span>
        </p>
        {item.conflicts.map((c) => (
          <p key={c.keyword} className="flex items-start gap-1.5 text-xs text-amber-800">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {t('replies.conflict', { keyword: c.keyword, others: c.withIds.map(conflictTitle).filter(Boolean).join(', ') })}
          </p>
        ))}
      </div>
      {canManage && (
        <div className="flex shrink-0 items-center gap-1">
          <Toggle checked={item.isEnabled} onChange={onToggle} label={t('replies.toggleLabel', { title })} />
          <Button variant="ghost" size="icon" onClick={onEdit} aria-label={t('replies.edit', { title })}><Pencil className="size-4" aria-hidden /></Button>
          <Button variant="ghost" size="icon" onClick={onDelete} aria-label={t('replies.deleteNamed', { title })}><Trash2 className="size-4" aria-hidden /></Button>
        </div>
      )}
    </li>
  );
}

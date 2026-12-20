// Small pieces shared by the FAQs, Keyword rules and Automated replies pages (M10).
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Layers, Smartphone, X } from 'lucide-react';
import { cn } from '../../components/ui/cn.js';
import { Badge } from '../../components/ui/Badge.jsx';
import { controlClasses } from '../../components/ui/Input.jsx';
import { useWhatsAppAccounts } from '../../features/whatsapp/useWhatsApp.js';
import { useSelectedNumber } from '../../features/whatsapp/useSelectedNumber.js';
import { LANGUAGES } from '../../i18n/index.js';

export const RTL = new Set(['ar', 'ar-TN']);

// Languages to write in: the business's enabled ones (default first), plus
// any language an item already has text in, so nothing saved is ever hidden.
export function languagesFor(business, extra = []) {
  const shown = LANGUAGES.filter((l) => business.enabledLanguages.includes(l) || extra.includes(l));
  return [business.defaultLanguage, ...shown.filter((l) => l !== business.defaultLanguage)].filter((l) => shown.includes(l));
}

// Which number the page shows: the same choice as the top-bar picker.
// Returns { accounts, several, selected, setSelected }.
export function useNumberScope(businessId) {
  const { data: accounts = [] } = useWhatsAppAccounts(businessId);
  const [selected, setSelected] = useSelectedNumber(businessId);
  return { accounts, several: accounts.length > 1, selected, setSelected };
}

// A row of chips: "All numbers", then one per number. Hidden with one number.
export function NumberChips({ businessId, counts }) {
  const { t } = useTranslation();
  const { accounts, several, selected, setSelected } = useNumberScope(businessId);
  if (!several) return null;
  const chip = (active, onClick, children, key, title) => (
    <button
      key={key}
      type="button"
      aria-pressed={active}
      onClick={onClick}
      title={title}
      className={cn(
        'flex max-w-52 shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-sm',
        active ? 'border-emerald-600 bg-emerald-50 font-medium text-emerald-900' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100',
      )}
    >
      {children}
    </button>
  );
  const count = (n) => (n === undefined ? null : <span className="text-xs text-slate-400 tabular-nums">{n}</span>);
  return (
    <div role="group" aria-label={t('replies.numberFilter')}>
      <p className="mb-1.5 text-xs font-medium text-slate-500">{t('replies.numberFilter')}</p>
      <div className="flex flex-wrap gap-1.5">
        {chip(!selected, () => setSelected(null), <><Layers className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{t('topbar.allNumbers')}</span>{count(counts?.all)}</>, 'all')}
        {accounts.map((a) => chip(
          a.id === selected,
          () => setSelected(a.id),
          <>
            <span className={cn('size-2 shrink-0 rounded-full', a.status === 'CONNECTED' ? 'bg-emerald-500' : 'bg-slate-300')} aria-hidden />
            <span className="truncate">{a.label}</span>
            {count(counts?.[a.id])}
          </>,
          a.id,
          a.phoneNumber ? `${a.label} (${a.phoneNumber})` : a.label,
        ))}
      </div>
    </div>
  );
}

// "All numbers" or the one number an item answers on.
export function ScopeBadge({ accountId, accounts }) {
  const { t } = useTranslation();
  if (!accountId) {
    return <Badge tone="neutral"><Layers className="size-3" aria-hidden />{t('replies.allNumbersBadge')}</Badge>;
  }
  const account = accounts.find((a) => a.id === accountId);
  return <Badge tone="info"><Smartphone className="size-3" aria-hidden />{account?.label ?? t('replies.removedNumber')}</Badge>;
}

// Keywords as chips. Enter, comma or Tab adds what's typed; Backspace on an
// empty field removes the last one.
export function KeywordsInput({ id, value, onChange, disabled, invalid, describedBy }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState('');
  const add = (raw) => {
    const parts = raw.split(/[,،\n]/).map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return;
    const next = [...value];
    for (const p of parts) if (!next.some((k) => k.toLowerCase() === p.toLowerCase())) next.push(p.slice(0, 60));
    onChange(next.slice(0, 30));
    setDraft('');
  };
  return (
    <div
      className={cn(controlClasses, 'flex min-h-10 flex-wrap items-center gap-1.5 py-1.5', invalid && 'border-red-500')}
      onClick={(e) => e.currentTarget.querySelector('input')?.focus()}
    >
      {value.map((k) => (
        <span key={k} className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-sm text-emerald-900" dir="auto">
          {k}
          {!disabled && (
            <button type="button" onClick={() => onChange(value.filter((x) => x !== k))} className="rounded-full text-emerald-700 hover:text-emerald-950">
              <X className="size-3" aria-hidden />
              <span className="sr-only">{t('replies.removeKeyword', { keyword: k })}</span>
            </button>
          )}
        </span>
      ))}
      <input
        id={id}
        value={draft}
        disabled={disabled}
        dir="auto"
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        placeholder={value.length ? '' : t('replies.keywordsPlaceholder')}
        onChange={(e) => (/[,،]/.test(e.target.value) ? add(e.target.value) : setDraft(e.target.value))}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === 'Tab') && draft.trim()) { e.preventDefault(); add(draft); }
          if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={() => add(draft)}
        className="min-w-32 flex-1 border-0 bg-transparent p-0 text-sm outline-none focus:ring-0"
      />
    </div>
  );
}

// A WhatsApp-style bubble for previews.
export function Bubble({ text, language }) {
  return (
    <div className="rounded-md bg-[#efeae2] p-3">
      <div className="ms-auto max-w-[90%] rounded-lg bg-[#d9fdd3] px-3 py-2 shadow-sm">
        <p className="text-sm break-words whitespace-pre-wrap text-slate-900" dir="auto" lang={language}>{text}</p>
      </div>
    </div>
  );
}

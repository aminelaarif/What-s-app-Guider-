// The options of one list, numbered as the customer sees them. A submenu's
// options are edited inside it.
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { Input, Select, Textarea } from '../../components/ui/Input.jsx';
import { cn } from '../../components/ui/cn.js';
import { RTL } from '../replies/parts.jsx';
import { ACTIONS, MAX_DEPTH, MAX_OPTIONS, newOption, pick } from './menuTree.js';

// ctx: { language, defaultLanguage, faqs, ordersOn, readOnly, errors }
export function OptionsEditor({ items, onChange, ctx, path = 'items', depth = 1 }) {
  const { t } = useTranslation();
  const set = (i, patch) => onChange(items.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  const move = (i, by) => {
    const next = [...items];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    onChange(next);
  };
  return (
    <div className="space-y-3">
      {items.length > 0 && (
        <ol className="space-y-3">
          {items.map((o, i) => (
            <li key={o.id} className={cn('rounded-lg border border-slate-200 p-3 sm:p-4', depth > 1 && 'bg-white')}>
              <Option
                option={o}
                number={i + 1}
                ctx={ctx}
                path={`${path}.${i}`}
                depth={depth}
                onChange={(patch) => set(i, patch)}
                onUp={i > 0 ? () => move(i, -1) : null}
                onDown={i < items.length - 1 ? () => move(i, 1) : null}
                onRemove={() => onChange(items.filter((x) => x.id !== o.id))}
              />
            </li>
          ))}
        </ol>
      )}
      <FieldError ctx={ctx} path={path} field="items" />
      {!ctx.readOnly && (items.length < MAX_OPTIONS ? (
        <Button size="sm" variant="secondary" onClick={() => onChange([...items, newOption()])}>
          <Plus className="size-4" aria-hidden />{t('menuPage.addOption')}
        </Button>
      ) : <p className="text-xs text-slate-500">{t('menuPage.maxOptions', { max: MAX_OPTIONS })}</p>)}
    </div>
  );
}

// What the server refused, next to the field it is about.
function FieldError({ ctx, path, field }) {
  const { t } = useTranslation();
  const at = field === 'items' ? path : `${path}.${field}`;
  if (!ctx.errors[at]) return null;
  return <p className="mt-1 text-xs text-red-600">{t(`menuPage.errors.${field}`)}</p>;
}

function Option({ option: o, number, ctx, path, depth, onChange, onUp, onDown, onRemove }) {
  const { t } = useTranslation();
  const { language, defaultLanguage, readOnly } = ctx;
  const id = `option-${o.id}`;
  const dir = RTL.has(language) ? 'rtl' : 'ltr';
  const text = (field) => ({
    lang: language,
    dir,
    disabled: readOnly,
    value: o[field][language] ?? '',
    onChange: (e) => onChange({ [field]: { ...o[field], [language]: e.target.value } }),
  });
  const icon = 'size-4';

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start gap-2">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-emerald-50 text-sm font-semibold text-emerald-800">{number}</span>
        <div className="min-w-44 flex-1">
          <label htmlFor={`${id}-label`} className="sr-only">{t('menuPage.optionName', { number })}</label>
          <Input id={`${id}-label`} maxLength={60} placeholder={pick(o.labels, language, defaultLanguage) || t('menuPage.optionNamePlaceholder')} aria-invalid={ctx.errors[`${path}.labels`] ? true : undefined} {...text('labels')} />
          <FieldError ctx={ctx} path={path} field="labels" />
        </div>
        <div className="w-full sm:w-52">
          <label htmlFor={`${id}-action`} className="sr-only">{t('menuPage.optionAction', { number })}</label>
          <Select id={`${id}-action`} value={o.action} disabled={readOnly} onChange={(e) => onChange({ action: e.target.value })}>
            {ACTIONS.filter((a) => a !== 'submenu' || depth < MAX_DEPTH || o.action === a).map((a) => <option key={a} value={a}>{t(`menuPage.actions.${a}`)}</option>)}
          </Select>
          <FieldError ctx={ctx} path={path} field="action" />
        </div>
        {!readOnly && (
          <div className="ms-auto flex">
            <Button size="icon" variant="ghost" disabled={!onUp} onClick={onUp} aria-label={t('menuPage.moveUp', { number })}><ArrowUp className={icon} aria-hidden /></Button>
            <Button size="icon" variant="ghost" disabled={!onDown} onClick={onDown} aria-label={t('menuPage.moveDown', { number })}><ArrowDown className={icon} aria-hidden /></Button>
            <Button size="icon" variant="ghost" onClick={onRemove} aria-label={t('menuPage.removeOption', { number })}><Trash2 className={icon} aria-hidden /></Button>
          </div>
        )}
      </div>

      {o.action === 'reply' && (
        <div>
          <label htmlFor={`${id}-text`} className="sr-only">{t('menuPage.answer')}</label>
          <Textarea id={`${id}-text`} rows={3} maxLength={2000} placeholder={pick(o.texts, language, defaultLanguage) || t('menuPage.answerPlaceholder')} aria-invalid={ctx.errors[`${path}.texts`] ? true : undefined} {...text('texts')} />
          <FieldError ctx={ctx} path={path} field="texts" />
        </div>
      )}
      {o.action === 'faq' && (
        <div>
          <label htmlFor={`${id}-faq`} className="sr-only">{t('menuPage.faq')}</label>
          <Select id={`${id}-faq`} value={o.faqId ?? ''} disabled={readOnly} aria-invalid={ctx.errors[`${path}.faqId`] ? true : undefined} onChange={(e) => onChange({ faqId: e.target.value || null })}>
            <option value="">{t(ctx.faqs.length ? 'menuPage.chooseFaq' : 'menuPage.noFaqs')}</option>
            {ctx.faqs.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            {o.faqId && !ctx.faqs.some((f) => f.id === o.faqId) && <option value={o.faqId}>{t('menuPage.faqGone')}</option>}
          </Select>
          <FieldError ctx={ctx} path={path} field="faqId" />
        </div>
      )}
      {o.action === 'order' && <p className="text-xs text-slate-500">{t(ctx.ordersOn ? 'menuPage.orderHint' : 'menuPage.orderOffHint')}</p>}
      {o.action === 'handoff' && <p className="text-xs text-slate-500">{t('menuPage.handoffHint')}</p>}
      {o.action === 'submenu' && (
        <div className="space-y-3 border-s-2 border-emerald-100 ps-3 sm:ps-4">
          <div>
            <label htmlFor={`${id}-header`} className="mb-1.5 block text-xs font-medium text-slate-600">{t('menuPage.submenuHeader')}</label>
            <Input id={`${id}-header`} maxLength={500} placeholder={pick(o.texts, language, defaultLanguage) || pick(o.labels, language, defaultLanguage)} {...text('texts')} />
          </div>
          <OptionsEditor items={o.items} onChange={(items) => onChange({ items })} ctx={ctx} path={`${path}.items`} depth={depth + 1} />
        </div>
      )}
    </div>
  );
}

// The menu as the customer gets it, in one language. Click a number to see
// what the bot answers to it.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { fillTemplate } from '../../lib/template.js';
import { Bubble } from '../replies/parts.jsx';
import { KEYCAPS, pick } from './menuTree.js';

const find = (items, id) => items.reduce((found, o) => found ?? (o.id === id ? o : find(o.items, id)), undefined);

export function MenuPreview({ menu, defaults, language, defaultLanguage, business, faqs }) {
  const { t } = useTranslation();
  const [openId, setOpenId] = useState(null); // the submenu on screen; null = the main menu
  const [pickedId, setPickedId] = useState(null);

  const submenu = openId ? find(menu.items, openId) : null;
  const list = submenu?.action === 'submenu' ? submenu : null;
  const items = list ? list.items : menu.items;
  const picked = items.find((o) => o.id === pickedId);
  const fill = (text) => fillTemplate(text, { customer_name: t('menuPage.previewCustomer'), business_name: business.name });
  const header = list
    ? pick(list.texts, language, defaultLanguage) || pick(list.labels, language, defaultLanguage) || '…'
    : pick(menu.header, language, defaultLanguage) || defaults.header[language];
  const back = `0️⃣ ${defaults.back[language]}`;
  const text = [
    fill(header),
    ...items.map((o, i) => `${KEYCAPS[i]} ${pick(o.labels, language, defaultLanguage) || '…'}`),
    ...(list ? [back] : []),
    '',
    defaults.footer[language],
  ].join('\n');

  const choose = (o) => {
    if (o.action === 'submenu') { setOpenId(o.id); setPickedId(null); } else setPickedId(o.id);
  };
  const toMain = () => { setOpenId(null); setPickedId(null); };
  let answer = null;
  if (picked?.action === 'reply') answer = pick(picked.texts, language, defaultLanguage);
  if (picked?.action === 'faq') answer = faqs.find((f) => f.id === picked.faqId)?.answer(language) ?? '';

  return (
    <Card>
      <CardHeader title={t('menuPage.previewTitle')} description={t('menuPage.previewDescription')} />
      <CardBody className="space-y-3">
        <div data-testid="menu-preview"><Bubble text={text} language={language} /></div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('menuPage.previewTitle')}>
          {items.map((o, i) => (
            <button key={o.id} type="button" onClick={() => choose(o)} aria-pressed={pickedId === o.id} className={`size-8 rounded-full border text-sm ${pickedId === o.id ? 'border-emerald-600 bg-emerald-50 font-semibold text-emerald-900' : 'border-slate-300 text-slate-700 hover:bg-slate-50'}`}>
              {i + 1}
            </button>
          ))}
          {(list || picked) && <button type="button" onClick={toMain} className="size-8 rounded-full border border-slate-300 text-sm text-slate-700 hover:bg-slate-50">0</button>}
        </div>
        {picked && (answer !== null
          ? <Bubble text={`${fill(answer) || '…'}\n\n${back}`} language={language} />
          : <p className="text-sm text-slate-600">{t(`menuPage.previewActions.${picked.action}`)}</p>)}
      </CardBody>
    </Card>
  );
}

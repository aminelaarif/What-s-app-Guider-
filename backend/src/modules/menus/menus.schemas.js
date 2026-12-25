// The menu a business writes: a tree of options, saved as one document.
import { z } from 'zod';
import { LANGUAGES } from '../../lib/languages.js';

// What an option does when the customer picks it:
//   reply     sends its own text, word for word
//   faq       sends an FAQ's answer
//   submenu   opens another list (texts = the line above it, optional)
//   order     starts an order (Orders page)
//   handoff   hands the chat to a person
export const MENU_ACTIONS = ['reply', 'faq', 'submenu', 'order', 'handoff'];
export const MAX_OPTIONS = 9; // 1 to 9: one digit each
export const MAX_DEPTH = 3; // the main menu and two levels under it

const texts = (max) => z.partialRecord(z.enum(LANGUAGES), z.string().trim().max(max, `At most ${max} characters.`)).default({})
  .transform((t) => Object.fromEntries(Object.entries(t).filter(([, text]) => text)));

const option = z.object({
  id: z.uuid({ error: 'Invalid option id' }),
  action: z.enum(MENU_ACTIONS),
  labels: texts(60),
  texts: texts(2000),
  faqId: z.uuid().nullish().transform((v) => v ?? null),
  get items() { return z.array(option).max(MAX_OPTIONS, `At most ${MAX_OPTIONS} options.`).default([]); },
}).strict();

function check(items, ctx, { path, depth, ids }) {
  items.forEach((o, i) => {
    const at = [...path, i];
    const issue = (field, message) => ctx.addIssue({ code: 'custom', path: [...at, field], message });
    if (ids.has(o.id)) issue('id', 'This option id is used twice.');
    ids.add(o.id);
    if (!Object.keys(o.labels).length) issue('labels', 'Write the option in at least one language.');
    if (o.action === 'reply' && !Object.keys(o.texts).length) issue('texts', 'Write the answer in at least one language.');
    if (o.action === 'faq' && !o.faqId) issue('faqId', 'Choose an FAQ.');
    if (o.action === 'submenu') {
      if (depth >= MAX_DEPTH) issue('action', `At most ${MAX_DEPTH} levels.`);
      else if (!o.items.length) issue('items', 'Add at least one option to this submenu.');
      else check(o.items, ctx, { path: [...at, 'items'], depth: depth + 1, ids });
    }
  });
}

// Only what the action uses is kept.
const clean = (items) => items.map((o) => ({
  id: o.id,
  action: o.action,
  labels: o.labels,
  texts: ['reply', 'submenu'].includes(o.action) ? o.texts : {},
  faqId: o.action === 'faq' ? o.faqId : null,
  items: o.action === 'submenu' ? clean(o.items) : [],
}));

export const putMenuBody = z.object({
  enabled: z.boolean(),
  keywords: z.array(z.string().trim().min(1).max(60)).max(30, 'At most 30 words.'),
  showOnGreeting: z.boolean(),
  showWhenLost: z.boolean(),
  handoffWhenLost: z.boolean(),
  header: texts(500),
  items: z.array(option).max(MAX_OPTIONS, `At most ${MAX_OPTIONS} options.`),
}).strict().superRefine((menu, ctx) => {
  if (menu.enabled && !menu.items.length) ctx.addIssue({ code: 'custom', path: ['items'], message: 'Add at least one option before you switch the menu on.' });
  check(menu.items, ctx, { path: ['items'], depth: 1, ids: new Set() });
}).transform((menu) => ({ ...menu, items: clean(menu.items) }));

// The menu's options, as the page edits them: a tree of
//   { id, action, labels, texts, faqId, items }
// labels and texts are per language. items = the options of a submenu.

export const ACTIONS = ['reply', 'faq', 'submenu', 'order', 'handoff'];
export const MAX_OPTIONS = 9;
export const MAX_DEPTH = 3; // the main menu and two levels under it
export const KEYCAPS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣'];

// crypto.randomUUID only exists on https and localhost; a dashboard opened
// over http on the local network has getRandomValues only.
function newId() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}
export const newOption = () => ({ id: newId(), action: 'reply', labels: {}, texts: {}, faqId: null, items: [] });

export const pick = (texts, language, fallback) => texts?.[language]?.trim() || texts?.[fallback]?.trim() || Object.values(texts ?? {}).find((v) => v?.trim()) || '';

// Languages used anywhere in the menu, so nothing saved is ever hidden.
export function usedLanguages(menu) {
  const used = new Set(Object.keys(menu.header));
  const walk = (items) => items.forEach((o) => {
    for (const l of [...Object.keys(o.labels), ...Object.keys(o.texts)]) used.add(l);
    walk(o.items);
  });
  walk(menu.items);
  return [...used];
}

// How many texts are written in another language but not in this one: customers
// who use this language would get the other one.
export function missingIn(menu, language) {
  const missing = (texts) => (!texts[language]?.trim() && Object.values(texts).some((v) => v?.trim()) ? 1 : 0);
  const walk = (items) => items.reduce((n, o) => n + missing(o.labels) + (['reply', 'submenu'].includes(o.action) ? missing(o.texts) : 0) + (o.action === 'submenu' ? walk(o.items) : 0), 0);
  return missing(menu.header) + walk(menu.items);
}

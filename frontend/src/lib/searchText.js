// Loose text for searching lists in the dashboard: lowercase, no accents,
// no Arabic diacritics, so "prix" finds "Prix" and "قداش" finds "قَدَّاش".
export function normalizeForSearch(text) {
  return String(text ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/\u0640/g, '')
    .toLowerCase()
    .trim();
}

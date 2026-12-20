// Same rules as the backend (backend/src/lib/template.js), so previews show
// exactly what the customer will get: a placeholder with no value disappears
// without leaving a gap; unknown placeholders stay as written.
export function fillTemplate(body, values) {
  return body
    .replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (match, key) => (key in values ? String(values[key] ?? '').trim() : match))
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([,،.])/g, '$1').trim())
    .join('\n')
    .trim();
}

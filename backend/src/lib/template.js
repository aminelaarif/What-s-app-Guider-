// Fills {{placeholders}} in texts the business writes (welcome, away...).
//
// "Hello {{customer_name}}, welcome to {{business_name}}!"
// A placeholder with no value disappears without leaving a gap:
// "Hello, welcome to Padel Club!" (not "Hello , welcome…").
// Placeholders not in `values` are left as they are.
export function fillTemplate(body, values) {
  return body
    .replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (match, key) => (key in values ? String(values[key] ?? '').trim() : match))
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([,،.])/g, '$1').trim())
    .join('\n')
    .trim();
}

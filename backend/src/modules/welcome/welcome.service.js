// Welcome messages (M8): which text to send, with the placeholders filled in.
//
// A business writes one welcome per language. When a new customer writes,
// n8n asks for the welcome in the customer's language; if that language has no
// text (or it's switched off), the business default language is used, then
// any other text that is switched on. So a customer always gets one welcome,
// even if the business only wrote it in one language.

export const PLACEHOLDERS = ['customer_name', 'business_name'];

// "Hello {{customer_name}}, welcome to {{business_name}}!"
// When the name is unknown, the placeholder disappears without leaving a gap:
// "Hello, welcome to Padel Club!" (not "Hello , welcome…").
export function fillPlaceholders(body, { customerName, businessName }) {
  const values = { customer_name: customerName?.trim() || '', business_name: businessName?.trim() || '' };
  return body
    .replace(/\{\{\s*(customer_name|business_name)\s*\}\}/g, (_m, key) => values[key])
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([,،])/g, '$1').trim())
    .join('\n')
    .trim();
}

// templates: rows from welcome_messages. Returns the row to use, or null.
export function pickTemplate(templates, { language, defaultLanguage }) {
  const enabled = templates.filter((t) => t.is_enabled && t.body.trim());
  return (
    enabled.find((t) => t.language === language) ??
    enabled.find((t) => t.language === defaultLanguage) ??
    enabled[0] ??
    null
  );
}

export function toWelcomeDto(row) {
  return { language: row.language, body: row.body, isEnabled: row.is_enabled, updatedAt: row.updated_at };
}

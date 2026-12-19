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

// Languages offered in the language list: those the business uses AND has a
// welcome text switched on for, default language first.
export function menuLanguages(business, templates) {
  const withText = new Set(templates.filter((t) => t.is_enabled && t.body.trim()).map((t) => t.language));
  const langs = business.enabled_languages.filter((l) => withText.has(l));
  return [...langs.filter((l) => l === business.default_language), ...langs.filter((l) => l !== business.default_language)];
}

// After this many unclear answers to the list, stop asking and just welcome
// (in the guessed or default language), so nobody gets stuck.
export const MAX_LANGUAGE_ASKS = 2;

// What the first-contact flow should do with this message (flags.welcome_step):
//   'none'          already welcomed (or no welcome switched on)
//   'ask_language'  send the numbered language list (again, if the answer wasn't clear)
//   'welcome'       send the welcome now
export function welcomeStep({ business, customer, conversation, templates, languageRequest, languageChoice }) {
  const options = menuLanguages(business, templates);
  const anyWelcome = templates.some((t) => t.is_enabled && t.body.trim());
  if (customer.welcomed_at || !anyWelcome) return 'none';
  if (languageRequest || languageChoice) return 'welcome';
  const state = conversation.automation_state ?? {};
  if (state.awaiting === 'language_choice') return (state.ask_count ?? 1) < MAX_LANGUAGE_ASKS ? 'ask_language' : 'welcome';
  if (customer.language) return 'welcome';
  if (business.welcome_ask_language && options.length >= 2) return 'ask_language';
  return 'welcome';
}

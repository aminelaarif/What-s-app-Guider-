// Welcome messages (M8): one text per language, written by the business.
//
// n8n gets every welcome text (placeholders filled) in the webhook settings and
// decides when to send one and in which language: the customer's, else the
// business default, else any text that is switched on.

export const PLACEHOLDERS = ['customer_name', 'business_name'];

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

// After this many unclear answers to the list, n8n stops asking and just
// welcomes (in the guessed or default language), so nobody gets stuck.
export const MAX_LANGUAGE_ASKS = 2;

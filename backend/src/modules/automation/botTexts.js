// Short fixed texts the bot sends in the customer's language. Businesses
// write their own welcome, FAQs and menus; these few sentences are the
// platform's own words, so they live here, translated once.

const TEXTS = {
  languageSaved: {
    en: "Got it, I'll answer you in English from now on.",
    fr: 'C’est noté, je vous répondrai en français à partir de maintenant.',
    ar: 'حسنًا، سأجيبك باللغة العربية من الآن فصاعدًا.',
    'ar-TN': 'باهي، من توّا نجاوبك بالتونسي.',
  },
};

export function botText(key, language) {
  const texts = TEXTS[key];
  return texts[language] ?? texts.en;
}

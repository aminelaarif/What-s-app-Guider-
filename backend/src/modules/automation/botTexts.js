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

// The language list a new customer gets before the welcome (M8):
//   👋 Padel Club
//   عسلامة · Bonjour · Hello
//   اختار اللغة · Choisissez votre langue · Choose your language
//   1️⃣ تونسي
//   2️⃣ Français
// Each line is written in every listed language, because we don't know yet
// which one the customer reads.
const GREETING = { 'ar-TN': 'عسلامة', ar: 'مرحبًا', fr: 'Bonjour', en: 'Hello' };
const CHOOSE = { 'ar-TN': 'اختار اللغة', ar: 'اختر اللغة', fr: 'Choisissez votre langue', en: 'Choose your language' };
const REPLY_WITH_NUMBER = { 'ar-TN': 'ابعث النومرو برك', ar: 'أرسل الرقم فقط', fr: 'Répondez avec le numéro', en: 'Reply with the number' };
const NATIVE_NAME = { 'ar-TN': 'تونسي', ar: 'العربية', fr: 'Français', en: 'English' };
const KEYCAPS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣'];

export function languageMenuText(options, { businessName, retry = false } = {}) {
  const line = (words) => options.map((l) => words[l]).join(' · ');
  return [
    businessName ? `👋 ${businessName}` : '👋',
    retry ? line(REPLY_WITH_NUMBER) : line(GREETING),
    line(CHOOSE),
    ...options.map((l, i) => `${KEYCAPS[i]} ${NATIVE_NAME[l]}`),
  ].join('\n');
}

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
  // M12: sent when the bot hands a conversation to a person, unless the
  // business wrote its own text (Human handoff page) or the rule has one.
  handoffConfirm: {
    en: 'Thanks! A member of our team will answer you here shortly.',
    fr: 'Merci ! Un membre de notre équipe va vous répondre ici très bientôt.',
    ar: 'شكرًا لك! سيرد عليك أحد أعضاء فريقنا هنا قريبًا.',
    'ar-TN': 'يعيشك! واحد من الفريق متاعنا باش يجاوبك هنا عن قريب.',
  },
  // The same while the number is closed or away: nobody answers "shortly".
  // {{back_at}} = "tomorrow at 09:00"; handoffAway when it isn't known.
  handoffAwayUntil: {
    en: 'Thanks! Our team is away right now. A person will answer you here when we’re back, {{back_at}}.',
    fr: 'Merci ! Notre équipe est absente pour le moment. Une personne vous répondra ici à notre retour, {{back_at}}.',
    ar: 'شكرًا لك! فريقنا غير موجود الآن. سيرد عليك أحدنا هنا عند عودتنا، {{back_at}}.',
    'ar-TN': 'يعيشك! الفريق متاعنا موش موجود توّا. واحد منّا باش يجاوبك هنا كي نرجعو، {{back_at}}.',
  },
  handoffAway: {
    en: 'Thanks! Our team is away right now. A person will answer you here as soon as we’re back.',
    fr: 'Merci ! Notre équipe est absente pour le moment. Une personne vous répondra ici dès notre retour.',
    ar: 'شكرًا لك! فريقنا غير موجود الآن. سيرد عليك أحدنا هنا فور عودتنا.',
    'ar-TN': 'يعيشك! الفريق متاعنا موش موجود توّا. واحد منّا باش يجاوبك هنا أوّل ما نرجعو.',
  },
  // Added under the away message when the bot keeps answering while away.
  awayAssistant: {
    en: 'No one from the team can answer for now, but I’m the automatic assistant and I can already help. What do you need?',
    fr: 'Personne de l’équipe ne peut répondre pour le moment, mais je suis l’assistant automatique et je peux déjà vous aider. Que cherchez-vous ?',
    ar: 'لا يمكن لأحد من الفريق الرد الآن، لكنني المساعد الآلي ويمكنني مساعدتك. بماذا أخدمك؟',
    'ar-TN': 'حتى حد من الفريق ما ينجم يجاوب توّا، أما أنا المساعد الأوتوماتيكي ونجم نعاونك. شنوّة تحب؟',
  },
  // Spam protection: sent once when the bot goes quiet for a customer who
  // wrote too many messages, unless the business wrote its own text.
  floodPaused: {
    en: 'We got your messages, thank you. Please give us a moment, we will get back to you here.',
    fr: 'Nous avons bien reçu vos messages, merci. Laissez-nous un instant, nous revenons vers vous ici.',
    ar: 'وصلتنا رسائلك، شكرًا لك. امنحنا بعض الوقت وسنعود إليك هنا.',
    'ar-TN': 'وصلونا الميساجات متاعك، يعيشك. أعطينا شوية وقت وتوّا نرجعولك هنا.',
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

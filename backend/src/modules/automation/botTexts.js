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
  // The same when the bot's answer follows right away: the customer already said what they need.
  awayAssistantAnswering: {
    en: 'No one from the team can answer for now, but I’m the automatic assistant and I can already help.',
    fr: 'Personne de l’équipe ne peut répondre pour le moment, mais je suis l’assistant automatique et je peux déjà vous aider.',
    ar: 'لا يمكن لأحد من الفريق الرد الآن، لكنني المساعد الآلي ويمكنني مساعدتك.',
    'ar-TN': 'حتى حد من الفريق ما ينجم يجاوب توّا، أما أنا المساعد الأوتوماتيكي ونجم نعاونك.',
  },
  // Spam protection: sent once when the bot goes quiet for a customer who
  // wrote too many messages, unless the business wrote its own text.
  floodPaused: {
    en: 'We got your messages, thank you. Please give us a moment, we will get back to you here.',
    fr: 'Nous avons bien reçu vos messages, merci. Laissez-nous un instant, nous revenons vers vous ici.',
    ar: 'وصلتنا رسائلك، شكرًا لك. امنحنا بعض الوقت وسنعود إليك هنا.',
    'ar-TN': 'وصلونا الميساجات متاعك، يعيشك. أعطينا شوية وقت وتوّا نرجعولك هنا.',
  },
  // Orders: used unless the business wrote its own text (Orders page → Settings).
  // {{order_number}}, {{reason}} (rejected only), {{customer_name}}, {{business_name}}.
  orderAsk: {
    en: 'Great! Please tell us what you would like to order and your full address, and we will take care of the rest.',
    fr: 'Parfait ! Dites-nous ce que vous souhaitez commander et votre adresse complète, nous nous occupons du reste.',
    ar: 'رائع! أخبرنا بما تريد طلبه وبعنوانك الكامل، وسنتولى الباقي.',
    'ar-TN': 'باهي! قلّنا شنوّة تحب تطلب ووين تسكن بالضبط، واحنا نتلهاو بالباقي.',
  },
  // The customer already said what they want.
  orderAskAddress: {
    en: 'Great! Please send us your full address, and we will take care of the rest.',
    fr: 'Parfait ! Envoyez-nous votre adresse complète, nous nous occupons du reste.',
    ar: 'رائع! أرسل لنا عنوانك الكامل، وسنتولى الباقي.',
    'ar-TN': 'باهي! قلّنا وين تسكن بالضبط، واحنا نتلهاو بالباقي.',
  },
  orderReceived: {
    en: 'Thank you! We received your order #{{order_number}}. We will write to you here once it is confirmed.',
    fr: 'Merci ! Nous avons bien reçu votre commande n° {{order_number}}. Nous vous écrirons ici dès qu’elle sera confirmée.',
    ar: 'شكرًا لك! استلمنا طلبك رقم {{order_number}}. سنكتب لك هنا فور تأكيده.',
    'ar-TN': 'يعيشك! وصلتنا الكوموند متاعك نومرو {{order_number}}. نكتبولك هنا وقت اللي تتأكد.',
  },
  orderConfirmed: {
    en: 'Good news! Your order #{{order_number}} is confirmed.',
    fr: 'Bonne nouvelle ! Votre commande n° {{order_number}} est confirmée.',
    ar: 'خبر سار! تم تأكيد طلبك رقم {{order_number}}.',
    'ar-TN': 'خبر باهي! الكوموند متاعك نومرو {{order_number}} تأكدت.',
  },
  orderRejected: {
    en: 'Sorry, we can’t take your order #{{order_number}}.\n{{reason}}',
    fr: 'Désolé, nous ne pouvons pas accepter votre commande n° {{order_number}}.\n{{reason}}',
    ar: 'عذرًا، لا يمكننا قبول طلبك رقم {{order_number}}.\n{{reason}}',
    'ar-TN': 'سامحنا، ما نجموش نقبلو الكوموند متاعك نومرو {{order_number}}.\n{{reason}}',
  },
  // The platform's own words only: the customer adds to an order, or gives up before giving the details.
  orderUpdated: {
    en: 'Noted, we added that to your order #{{order_number}}.',
    fr: 'C’est noté, nous l’avons ajouté à votre commande n° {{order_number}}.',
    ar: 'تم، أضفنا ذلك إلى طلبك رقم {{order_number}}.',
    'ar-TN': 'باهي، زدناها للكوموند متاعك نومرو {{order_number}}.',
  },
  orderCancelled: {
    en: 'No problem, we won’t take the order. Write to us whenever you like.',
    fr: 'Pas de souci, nous n’enregistrons pas la commande. Écrivez-nous quand vous voulez.',
    ar: 'لا مشكلة، لن نسجل الطلب. راسلنا متى شئت.',
    'ar-TN': 'ما فمّا حتى مشكل، ما نسجلوش الكوموند. اكتبلنا وقت اللي تحب.',
  },
  // Chat menus. The line above the options, unless the business wrote its own.
  menuHeader: {
    en: 'How can we help you?',
    fr: 'Comment pouvons-nous vous aider ?',
    ar: 'كيف يمكننا مساعدتك؟',
    'ar-TN': 'كيفاش نجمو نعاونوك؟',
  },
  menuFooter: {
    en: 'Reply with the number.',
    fr: 'Répondez avec le numéro.',
    ar: 'أرسل الرقم فقط.',
    'ar-TN': 'ابعث النومرو برك.',
  },
  // Next to 0️⃣, under a submenu and under an answer.
  menuBack: {
    en: 'Main menu',
    fr: 'Menu principal',
    ar: 'القائمة الرئيسية',
    'ar-TN': 'المنيو الرئيسي',
  },
  menuLost: {
    en: 'Sorry, I didn’t understand. Here is what I can do for you:',
    fr: 'Désolé, je n’ai pas compris. Voici ce que je peux faire pour vous :',
    ar: 'عذرًا، لم أفهم. إليك ما يمكنني فعله من أجلك:',
    'ar-TN': 'سامحني، ما فهمتش. هاو شنوّة نجم نعملك:',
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
export const KEYCAPS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣'];

export function languageMenuText(options, { businessName, retry = false } = {}) {
  const line = (words) => options.map((l) => words[l]).join(' · ');
  return [
    businessName ? `👋 ${businessName}` : '👋',
    retry ? line(REPLY_WITH_NUMBER) : line(GREETING),
    line(CHOOSE),
    ...options.map((l, i) => `${KEYCAPS[i]} ${NATIVE_NAME[l]}`),
  ].join('\n');
}

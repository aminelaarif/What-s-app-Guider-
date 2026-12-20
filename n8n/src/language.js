// Language rules that need no AI (workflow 15):
//   - parseLanguageChoice: the answer to the numbered language list ("2")
//   - languageRequest: the message IS a language name ("français", "tounsi")
//   - detectLanguage: a guess from the words, used only by the keyword
//     fallback (when Gemini answers, Gemini detects the language)
//
// detectLanguage is NOT a general language detector. It only has to tell apart the four
// languages the platform supports, in short chat messages, and it must be easy
// to read and to test. So it uses word lists and a few simple signals:
//
//   - Arabic letters               → Arabic (Tunisian if the business uses it)
//   - Arabizi: Latin letters with 3, 5, 7, 9 inside words ("3aslema", "9adeh"),
//     or common Tunisian words ("aslema", "chnowa", "barcha") → Tunisian Arabic
//   - French / English words       → whichever has more hits
//
// When it isn't sure, it returns null, and the reply uses the customer's saved
// language or the business default instead. A wrong guess is worse than none.
//
// Everything works on normalize()'d text (lowercase, no accents, no punctuation).
import { normalize } from './normalize.js';

const ARABIC_LETTER = /[\u0600-\u06FF]/;
const LATIN_LETTER = /[a-z]/;
// A Latin word with a digit used as a letter: "3andek", "n7eb", "9adeh", "5edma".
const ARABIZI_WORD = /^(?=.*[a-z])(?=.*[3579])[a-z3579]{2,}$/;

// Words (already normalized) that are strong hints for each language.
// Short, common words only: enough to tell the languages apart, no more.
const WORDS = {
  'ar-TN': [
    'aslema', 'aslama', 'salem', 'chnowa', 'chnoua', 'chniya', 'chnia', 'chbik', 'kifech', 'kifach', 'win', 'wa9tech',
    'bkadech', 'bkaddech', 'kadech', 'kaddech', 'barcha', 'barsha', 'behi', 'bahi', 'mrigel', 'yesser', 'famma', 'fama',
    'mta3', 'mte3i', 'nheb', 'n7eb', 'nhebb', 'theb', 't7eb', 'labes', 'lebes', 'sahit', 'sa7it', 'ya3tik', 'yaatik',
    'brabi', 'inchallah', 'nchallah', 'tawa', 'taw', 'chwaya', 'ch7al', 'chhal', 'ena', 'enti', 'inti', 'houma',
    'mouch', 'mich', 'ma3lich', 'yezzi', '9adeh', '9adech', 'kadeh',
  ],
  fr: [
    'bonjour', 'bonsoir', 'salut', 'merci', 'svp', 'stp', 'oui', 'non', 'je', 'j', 'vous', 'tu', 'nous', 'est', 'c',
    'combien', 'prix', 'tarif', 'tarifs', 'reservation', 'reserver', 'voudrais', 'veux', 'peux', 'pouvez', 'avec',
    'pour', 'le', 'la', 'les', 'des', 'une', 'un', 'du', 'et', 'quel', 'quelle', 'quand', 'ou', 'comment', 'demain',
    'aujourd', 'hui', 'ce', 'soir', 'matin', 'disponible', 'heure', 'heures', 'ouvert', 'ferme', 'adresse', 'plait',
  ],
  en: [
    'hello', 'hi', 'hey', 'thanks', 'thank', 'please', 'yes', 'no', 'i', 'im', 'you', 'we', 'is', 'are', 'the',
    'an', 'how', 'much', 'many', 'what', 'when', 'where', 'price', 'prices', 'book', 'booking', 'want', 'would', 'like',
    'can', 'could', 'do', 'does', 'have', 'today', 'tomorrow', 'tonight', 'open', 'closed', 'available', 'address',
    'morning', 'evening', 'my', 'to', 'for', 'and', 'with',
  ],
};
const WORD_SETS = Object.fromEntries(Object.entries(WORDS).map(([lng, list]) => [lng, new Set(list)]));

// Messages that ARE a language choice: "français", "english", "tounsi"...
// The customer asks to be answered in that language from now on.
const LANGUAGE_REQUESTS = {
  en: ['english', 'anglais', 'en', 'eng', 'in english', 'english please', 'انجليزي', 'الانجليزيه', 'inglizi'],
  fr: ['francais', 'french', 'fr', 'en francais', 'francais svp', 'francais stp', 'فرنسي', 'الفرنسيه', 'fransawi', 'fran9ais'],
  ar: ['arabic', 'arabe', 'ar', 'عربي', 'العربيه', 'بالعربي', 'arbi', '3arbi', 'en arabe'],
  'ar-TN': ['tounsi', 'tunisien', 'tunisian', 'derja', 'darija', 'تونسي', 'بالتونسي', 'دارجه', 'الدارجه', 'tounsiya', 'bettounsi'],
};
const REQUEST_LOOKUP = new Map(
  Object.entries(LANGUAGE_REQUESTS).flatMap(([lng, list]) => list.map((phrase) => [normalize(phrase), lng])),
);

// Picks the best available language for a "family": Arabic text can be
// answered in Tunisian or in Modern Standard Arabic, whichever the business has.
function arabicFamily(enabled) {
  if (enabled.includes('ar-TN')) return 'ar-TN';
  if (enabled.includes('ar')) return 'ar';
  return null;
}

// Returns 'ar' | 'ar-TN' | 'fr' | 'en' | null, always one of `enabled`.
export function detectLanguage(text, enabled = ['ar', 'ar-TN', 'fr', 'en']) {
  const normalized = normalize(text);
  if (!normalized) return null;

  // 1. Arabic letters. More Arabic than Latin letters → Arabic.
  const arabicCount = [...normalized].filter((ch) => ARABIC_LETTER.test(ch)).length;
  const latinCount = [...normalized].filter((ch) => LATIN_LETTER.test(ch)).length;
  if (arabicCount > 0 && arabicCount >= latinCount) return arabicFamily(enabled);

  // 2. Latin letters: count the hints for each language.
  const words = normalized.split(' ');
  const score = { 'ar-TN': 0, fr: 0, en: 0 };
  for (const word of words) {
    if (ARABIZI_WORD.test(word)) score['ar-TN'] += 2; // a strong sign
    for (const lng of Object.keys(score)) if (WORD_SETS[lng].has(word)) score[lng] += 1;
  }

  // The highest score wins, but only if it beats the others: a tie means "not sure".
  const ranked = Object.entries(score).sort((a, b) => b[1] - a[1]);
  const [[best, bestScore], [, second]] = ranked;
  if (bestScore === 0 || bestScore === second) return null;
  if (best === 'ar-TN') return arabicFamily(enabled);
  return enabled.includes(best) ? best : null;
}

// Returns the language the customer asks for ("français" → 'fr'), or null if
// the message isn't a language choice or the business doesn't offer it.
export function languageRequest(text, enabled = ['ar', 'ar-TN', 'fr', 'en']) {
  const lng = REQUEST_LOOKUP.get(normalize(text));
  if (!lng) return null;
  if (enabled.includes(lng)) return lng;
  // "عربي" when the business only has Tunisian (or the other way round) still means Arabic.
  if (lng === 'ar' || lng === 'ar-TN') return arabicFamily(enabled);
  return null;
}

// The customer's answer to the language list (M8): "2", "٢", "2️⃣", or a
// language name ("français"). options = the languages in the order they were
// listed. Returns one of options, or null.
export function parseLanguageChoice(text, options = []) {
  const normalized = normalize(text); // "2️⃣" → "2", "٢" → "2"
  if (/^\d+$/.test(normalized)) return options[Number(normalized) - 1] ?? null;
  return languageRequest(text, options);
}

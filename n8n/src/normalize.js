// Text normalization for matching (docs/02-database-schema.md §6.4).
//
// Customers write the same word many ways: "Prix", "prix!!", "قَدَّاش", "قداش",
// "9adeh". Keywords and incoming messages both go through normalize() before
// they are compared, so those differences don't matter. The original text is
// always kept as it was in messages.body; this is only for matching.
//
//   normalize('Aslema, 9adeh soum terrain?') → 'aslema 9adeh soum terrain'
//   normalize('أَهْلاً وسهلاً 👋')              → 'اهلا وسهلا'

const ARABIC_INDIC_DIGITS = /[\u0660-\u0669]/g; // ٠١٢٣٤٥٦٧٨٩
const EASTERN_ARABIC_INDIC_DIGITS = /[\u06F0-\u06F9]/g; // ۰۱۲۳ (Persian/Urdu style)
const TATWEEL = /\u0640/g; // ـ (stretches words: "سـلام")
const COMBINING_MARKS = /\p{M}/gu; // Arabic tashkeel and hamza marks, French accents
const NOT_LETTER_OR_DIGIT = /[^\p{L}\p{N}\s]/gu; // punctuation, symbols, emoji

export function normalize(text) {
  if (typeof text !== 'string' || text.length === 0) return '';
  return (
    text
      .normalize('NFKC') // unify look-alike characters (full-width letters, ligatures...)
      .toLowerCase()
      // Splitting letters from their marks lets one rule remove them all:
      // أ إ آ → ا, ؤ → و, ئ → ي, é → e, and all tashkeel (fatha, shadda...).
      .normalize('NFD')
      .replace(COMBINING_MARKS, '')
      .normalize('NFC')
      .replace(TATWEEL, '')
      .replace(/\u0671/g, 'ا') // ٱ (alef wasla)
      .replace(/\u0629/g, 'ه') // ة → ه
      .replace(/\u0649/g, 'ي') // ى → ي
      .replace(ARABIC_INDIC_DIGITS, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(EASTERN_ARABIC_INDIC_DIGITS, (d) => String(d.charCodeAt(0) - 0x06f0))
      // Digits are kept: in Tunisian Arabizi they are letters (3 = ع, 7 = ح, 9 = ق, 5 = خ).
      .replace(NOT_LETTER_OR_DIGIT, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

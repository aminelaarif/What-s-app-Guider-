// Translations and right-to-left support.
//
// Language lookup order for "ar-TN": ar-TN → ar → en. So the Tunisian file only
// needs the phrases that differ from Modern Standard Arabic.
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import fr from './locales/fr.json';
import ar from './locales/ar.json';
import arTN from './locales/ar-TN.json';

export const LANGUAGES = ['en', 'fr', 'ar', 'ar-TN'];
const RTL = new Set(['ar', 'ar-TN']);
const STORAGE_KEY = 'ui-language';

export const isRtl = (lng) => RTL.has(lng);

function initialLanguage() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (LANGUAGES.includes(saved)) return saved;
  const browser = navigator.language?.split('-')[0];
  return LANGUAGES.includes(browser) ? browser : 'en';
}

// Keep <html lang="…" dir="…"> in sync, so the browser, screen readers and
// Tailwind's rtl: variants all know the direction.
function applyToDocument(lng) {
  document.documentElement.lang = lng;
  document.documentElement.dir = isRtl(lng) ? 'rtl' : 'ltr';
}

i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    fr: { translation: fr },
    ar: { translation: ar },
    'ar-TN': { translation: arTN },
  },
  lng: initialLanguage(),
  fallbackLng: { 'ar-TN': ['ar', 'en'], default: ['en'] },
  supportedLngs: LANGUAGES,
  interpolation: { escapeValue: false }, // React already escapes output
  returnNull: false,
});

applyToDocument(i18n.language);
i18n.on('languageChanged', (lng) => {
  applyToDocument(lng);
  localStorage.setItem(STORAGE_KEY, lng);
});

export function hasSavedLanguage() {
  return LANGUAGES.includes(localStorage.getItem(STORAGE_KEY));
}

export default i18n;

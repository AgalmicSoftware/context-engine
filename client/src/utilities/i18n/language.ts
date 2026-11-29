import esCatalogueUrl from '../../locales/es.json?url';
import { activateCatalogue, SOURCE_LANGUAGE, type Catalogue } from './translate';

// Which language the interface is shown in. It is settled once, before the app's modules run, and a change
// reloads the page: nothing in the app has to re-render for a new language.

export const LANGUAGE_STORAGE_KEY = 'ce:language';
export const LANGUAGE_URL_TAG = 'lang';

// One file per language, fetched only when that language is chosen: it is data beside the app, not part of its
// code. English is the text in the source.
const CATALOGUE_URLS: Record<string, string> = {
  es: esCatalogueUrl,
};

export function isSupportedLanguage(language: string | null | undefined): language is string {
  return language === SOURCE_LANGUAGE || (!!language && Object.prototype.hasOwnProperty.call(CATALOGUE_URLS, language));
}

function readStoredLanguage(): string | null {
  try {
    return window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
  } catch {
    return null;
  }
}

// A link's lang= tag wins for that visit; otherwise the language chosen in this browser; otherwise English.
export function resolveLanguage(): string {
  if (typeof window === 'undefined') return SOURCE_LANGUAGE;
  const tagged = new URLSearchParams(window.location.search).get(LANGUAGE_URL_TAG);
  if (isSupportedLanguage(tagged)) return tagged;
  const stored = readStoredLanguage();
  return isSupportedLanguage(stored) ? stored : SOURCE_LANGUAGE;
}

// Never rejects: a catalogue that fails to load leaves the app in English.
export async function activateLanguage(language: string): Promise<void> {
  const url = CATALOGUE_URLS[language];
  if (!url) {
    activateCatalogue(SOURCE_LANGUAGE, null);
    return;
  }
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Language catalogue request failed with ${response.status}`);
    activateCatalogue(language, (await response.json()) as Catalogue);
    document.documentElement.lang = language;
  } catch (error) {
    console.error('[boot] Language catalogue failed to load', error);
    activateCatalogue(SOURCE_LANGUAGE, null);
  }
}

export function chooseLanguage(language: string, reload: () => void = () => window.location.reload()): void {
  if (!isSupportedLanguage(language)) return;
  try {
    if (language === SOURCE_LANGUAGE) window.localStorage.removeItem(LANGUAGE_STORAGE_KEY);
    else window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Restricted storage: the choice cannot be kept, and the page stays as it is.
    return;
  }
  reload();
}

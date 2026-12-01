import csCatalogueUrl from '../../locales/cs.json?url';
import deCatalogueUrl from '../../locales/de.json?url';
import esCatalogueUrl from '../../locales/es.json?url';
import frCatalogueUrl from '../../locales/fr.json?url';
import hiCatalogueUrl from '../../locales/hi.json?url';
import idCatalogueUrl from '../../locales/id.json?url';
import itCatalogueUrl from '../../locales/it.json?url';
import jaCatalogueUrl from '../../locales/ja.json?url';
import koCatalogueUrl from '../../locales/ko.json?url';
import nlCatalogueUrl from '../../locales/nl.json?url';
import plCatalogueUrl from '../../locales/pl.json?url';
import ptBrCatalogueUrl from '../../locales/pt-BR.json?url';
import ruCatalogueUrl from '../../locales/ru.json?url';
import svCatalogueUrl from '../../locales/sv.json?url';
import thCatalogueUrl from '../../locales/th.json?url';
import trCatalogueUrl from '../../locales/tr.json?url';
import ukCatalogueUrl from '../../locales/uk.json?url';
import viCatalogueUrl from '../../locales/vi.json?url';
import zhHansCatalogueUrl from '../../locales/zh-Hans.json?url';
import zhHantCatalogueUrl from '../../locales/zh-Hant.json?url';
import { activateCatalogue, SOURCE_LANGUAGE, type Catalogue } from './translate';

// Which language the interface is shown in. It is settled once, before the app's modules run, and a change
// reloads the page: nothing in the app has to re-render for a new language.

export const LANGUAGE_STORAGE_KEY = 'ce:language';
export const LANGUAGE_URL_TAG = 'lang';
export const CATALOGUE_TIMEOUT_MS = 8000;

// One file per language, fetched only when that language is chosen: it is data beside the app, not part of its
// code. English is the text in the source.
const CATALOGUE_URLS: Record<string, string> = {
  cs: csCatalogueUrl,
  de: deCatalogueUrl,
  es: esCatalogueUrl,
  fr: frCatalogueUrl,
  hi: hiCatalogueUrl,
  id: idCatalogueUrl,
  it: itCatalogueUrl,
  ja: jaCatalogueUrl,
  ko: koCatalogueUrl,
  nl: nlCatalogueUrl,
  pl: plCatalogueUrl,
  'pt-BR': ptBrCatalogueUrl,
  ru: ruCatalogueUrl,
  sv: svCatalogueUrl,
  th: thCatalogueUrl,
  tr: trCatalogueUrl,
  uk: ukCatalogueUrl,
  vi: viCatalogueUrl,
  'zh-Hans': zhHansCatalogueUrl,
  'zh-Hant': zhHantCatalogueUrl,
};

// Languages that cover the interface (demo data stays English) and have been reviewed. Only these appear in the
// language switcher, which stays hidden while the list is empty; every language above can still be opened with a
// lang= link.
export const OFFERED_LANGUAGES: readonly string[] = Object.keys(CATALOGUE_URLS);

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
  // A request that stalls must not keep the app from starting: it is given up and the app opens in English.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), CATALOGUE_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: abort.signal });
    // i18n-ignore: logged for developers, never shown
    if (!response.ok) throw new Error(`Language catalogue request failed with ${response.status}`);
    const catalogue: unknown = await response.json();
    // i18n-ignore: logged for developers, never shown
    if (!catalogue || typeof catalogue !== 'object') throw new Error('Language catalogue is not an object');
    activateCatalogue(language, catalogue as Catalogue);
    document.documentElement.lang = language;
  } catch (error) {
    console.error('[boot] Language catalogue failed to load', error);
    activateCatalogue(SOURCE_LANGUAGE, null);
  } finally {
    clearTimeout(timer);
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
  // A lang= tag in the address would win over the new choice after the reload, so it is taken out first.
  const url = new URL(window.location.href);
  if (url.searchParams.has(LANGUAGE_URL_TAG)) {
    url.searchParams.delete(LANGUAGE_URL_TAG);
    window.history.replaceState(window.history.state, '', url.toString());
  }
  reload();
}

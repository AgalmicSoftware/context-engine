/** @file LanguageSelect.tsx: the language switcher, beside the sign-in window's gear and in the settings strip. */
import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronDown, faGlobe } from '@fortawesome/free-solid-svg-icons';
import { chooseLanguage, OFFERED_LANGUAGES } from '../../utilities/i18n/language';
import { getActiveLanguage, SOURCE_LANGUAGE, tr } from '../../utilities/i18n/translate';
import styles from './Account.module.scss';

/** The switcher's choices: English, each offered language and the one in use; none while nothing is offered. */
export function switcherLanguages(offered: readonly string[] = OFFERED_LANGUAGES): string[] {
  return offered.length === 0 ? [] : [...new Set([SOURCE_LANGUAGE, ...offered, getActiveLanguage()])];
}

/** A language's own name for itself ("Deutsch", "日本語"), from the browser's language data. */
export function languageName(language: string): string {
  try {
    const name = new Intl.DisplayNames([language], { type: 'language' }).of(language) || language;
    return name.charAt(0).toLocaleUpperCase(language) + name.slice(1);
  } catch {
    return language;
  }
}

// Each language is listed in its own name, and the globe marks the control for a reader who cannot read the
// language the page is in.
const LanguageSelect = (): React.ReactElement | null => {
  const languages = switcherLanguages();
  if (languages.length === 0) return null;
  return (
    <label className={styles.languageSelect}>
      <FontAwesomeIcon icon={faGlobe} aria-hidden="true" />
      <select
        aria-label={tr('Language')}
        value={getActiveLanguage()}
        onChange={(event) => chooseLanguage(event.target.value)}
      >
        {languages.map((language) => (
          <option key={language} value={language} lang={language}>
            {languageName(language)}
          </option>
        ))}
      </select>
      <FontAwesomeIcon icon={faChevronDown} aria-hidden="true" />
    </label>
  );
};

export default LanguageSelect;

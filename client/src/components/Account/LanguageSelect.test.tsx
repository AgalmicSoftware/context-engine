import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import { chooseLanguage } from '../../utilities/i18n/language';
import { activateCatalogue } from '../../utilities/i18n/translate';
import LanguageSelect, { languageName, switcherLanguages } from './LanguageSelect';

const mockOffered: string[] = [];
jest.mock('../../utilities/i18n/language', () => ({
  ...jest.requireActual<typeof import('../../utilities/i18n/language')>('../../utilities/i18n/language'),
  get OFFERED_LANGUAGES() {
    return mockOffered;
  },
  chooseLanguage: jest.fn(),
}));

describe('LanguageSelect', () => {
  afterEach(() => {
    mockOffered.length = 0;
    activateCatalogue('en', null);
    jest.clearAllMocks();
  });

  it('stays hidden while no language is offered', () => {
    const { container } = render(<LanguageSelect />);
    expect(container).toBeEmptyDOMElement();
    expect(switcherLanguages()).toEqual([]);
  });

  it('lists English and each offered language in its own name, with the one in use chosen', () => {
    mockOffered.push('es');
    render(<LanguageSelect />);

    const select = screen.getByRole('combobox', { name: 'Language' });
    expect(select).toHaveValue('en');
    const options = screen.getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual(['English', 'Español']);
    expect(options.map((option) => option.getAttribute('lang'))).toEqual(['en', 'es']);

    fireEvent.change(select, { target: { value: 'es' } });
    expect(chooseLanguage).toHaveBeenCalledWith('es');
  });

  it('keeps a language opened with a lang= link in the list, so the switcher shows the truth', () => {
    activateCatalogue('fr', {});
    expect(switcherLanguages(['es'])).toEqual(['en', 'es', 'fr']);
  });

  it("names each language in that language's own words", () => {
    expect(languageName('de')).toBe('Deutsch');
    expect(languageName('ja')).toBe('日本語');
    expect(languageName('zh-Hant')).toBe('繁體中文');
    expect(languageName('es')).toBe('Español');
    expect(languageName('not a language')).toBe('not a language');
  });
});

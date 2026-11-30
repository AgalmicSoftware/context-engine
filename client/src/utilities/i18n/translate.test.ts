import { activateCatalogue, displayLocale, displayNumber, getActiveLanguage, tr, trPlural } from './translate';

describe('tr', () => {
  afterEach(() => activateCatalogue('en', null));

  it('returns the English sentence unchanged when no catalogue is active', () => {
    expect(tr('Save changes')).toBe('Save changes');
    expect(tr('{count} of {total} answered', { count: 2, total: 5 })).toBe('2 of 5 answered');
    expect(getActiveLanguage()).toBe('en');
  });

  it('looks a sentence up in the active catalogue and fills its placeholders in the new word order', () => {
    activateCatalogue('es', { 'Save changes': 'Guardar cambios', '{name} joined {group}': 'A {group} se unió {name}' });
    expect(tr('Save changes')).toBe('Guardar cambios');
    expect(tr('{name} joined {group}', { name: 'Ana', group: 'Norte' })).toBe('A Norte se unió Ana');
    expect(getActiveLanguage()).toBe('es');
  });

  it('falls back to English for a missing or empty entry', () => {
    activateCatalogue('es', { 'Save changes': '' });
    expect(tr('Save changes')).toBe('Save changes');
    expect(tr('Hello {name}', { name: 'Ana' })).toBe('Hello Ana');
  });

  it('leaves a placeholder it was given no value for', () => {
    const sentence: string = 'Hello {name}';
    expect(tr(sentence, {})).toBe('Hello {name}');
  });

  it('rejects wrong placeholders at type-check', () => {
    // @ts-expect-error a sentence with a placeholder needs its value
    tr('Hello {name}');
    // @ts-expect-error the value must carry the placeholder's name
    tr('Hello {name}', { nmae: 'Ana' });
    // @ts-expect-error a sentence without placeholders takes no values
    tr('Hello', { name: 'Ana' });
    expect(true).toBe(true);
  });
});

describe('trPlural', () => {
  afterEach(() => activateCatalogue('en', null));

  it('chooses the English form by exactly one or not', () => {
    expect(trPlural(1, '{count} answer', '{count} answers', { count: 1 })).toBe('1 answer');
    expect(trPlural(0, '{count} answer', '{count} answers', { count: 0 })).toBe('0 answers');
    expect(trPlural(2, '1 item has no card.', '{count} items have no card.', { count: 2 })).toBe(
      '2 items have no card.',
    );
  });

  it("chooses among the active language's own plural forms", () => {
    activateCatalogue('pl', {
      '{count} answer | {count} answers': {
        one: '{count} odpowiedź',
        few: '{count} odpowiedzi',
        many: '{count} odpowiedzi (wiele)',
        other: '{count} odpowiedzi (inne)',
      },
    });
    const say = (count: number) => trPlural(count, '{count} answer', '{count} answers', { count });
    expect(say(1)).toBe('1 odpowiedź');
    expect(say(3)).toBe('3 odpowiedzi');
    expect(say(5)).toBe('5 odpowiedzi (wiele)');
  });

  it('falls back to the "other" form, then to English', () => {
    activateCatalogue('es', { '{count} answer | {count} answers': { other: '{count} respuestas' } });
    expect(trPlural(1, '{count} answer', '{count} answers', { count: 1 })).toBe('1 respuestas');
    expect(trPlural(1, '{count} file', '{count} files', { count: 1 })).toBe('1 file');
  });
});

describe('displayLocale', () => {
  afterEach(() => activateCatalogue('en', null));

  it("keeps each call's own locale in English", () => {
    expect(displayLocale('en-US')).toBe('en-US');
    expect(displayLocale()).toBeUndefined();
    expect((12345).toLocaleString(displayLocale('en-US'))).toBe('12,345');
  });

  it('formats in the chosen language', () => {
    activateCatalogue('de', {});
    expect(displayLocale('en-US')).toBe('de');
    expect(displayLocale()).toBe('de');
    expect((12345).toLocaleString(displayLocale('en-US'))).toBe('12.345');
  });
});

describe('displayNumber', () => {
  afterEach(() => activateCatalogue('en', null));

  it('writes what String() and toFixed() write in English', () => {
    expect(displayNumber(0.002)).toBe('0.002');
    expect(displayNumber(1234.5, 2)).toBe('1234.50');
  });

  it("uses the chosen language's decimal mark", () => {
    activateCatalogue('de', {});
    expect(displayNumber(0.002)).toBe('0,002');
    expect(displayNumber(3.25, 1)).toBe('3,3');
  });
});

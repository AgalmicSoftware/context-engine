import {
  activateLanguage,
  CATALOGUE_TIMEOUT_MS,
  chooseLanguage,
  LANGUAGE_STORAGE_KEY,
  resolveLanguage,
} from './language';
import { activateCatalogue, getActiveLanguage, tr } from './translate';

const originalFetch = global.fetch;
const answerFetch = (response: object) => Object.assign(global, { fetch: jest.fn(async () => response) });

describe('language choice', () => {
  beforeEach(() => {
    answerFetch({ ok: true, json: async () => ({ 'Save changes': 'Guardar cambios' }) });
  });
  afterEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, '', '/');
    document.documentElement.lang = 'en';
    activateCatalogue('en', null);
    Object.assign(global, { fetch: originalFetch });
  });

  it('is English unless this browser chose another supported language', () => {
    expect(resolveLanguage()).toBe('en');
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, 'xx');
    expect(resolveLanguage()).toBe('en');
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, 'es');
    expect(resolveLanguage()).toBe('es');
  });

  it("lets a link's lang tag win for the visit without storing it", () => {
    window.history.replaceState(null, '', '/session/demo?open=3&lang=es');
    expect(resolveLanguage()).toBe('es');
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBeNull();
    window.history.replaceState(null, '', '/session/demo?lang=xx');
    expect(resolveLanguage()).toBe('en');
  });

  it('switches: the choice is stored, the page reloads, and the next load shows that language', async () => {
    const reload = jest.fn();
    chooseLanguage('es', reload);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(tr('Save changes')).toBe('Save changes');

    await activateLanguage(resolveLanguage());
    expect(tr('Save changes')).toBe('Guardar cambios');
    expect(getActiveLanguage()).toBe('es');
    expect(document.documentElement.lang).toBe('es');

    chooseLanguage('en', reload);
    await activateLanguage(resolveLanguage());
    expect(tr('Save changes')).toBe('Save changes');
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBeNull();
  });

  it('stays in English when the catalogue cannot be fetched', async () => {
    answerFetch({ ok: false, status: 404 });
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await activateLanguage('es');
    expect(tr('Save changes')).toBe('Save changes');
    expect(getActiveLanguage()).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    logged.mockRestore();
  });

  it('gives up on a stalled catalogue request and opens in English', async () => {
    jest.useFakeTimers();
    Object.assign(global, {
      fetch: jest.fn(
        (_url: string, init: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))),
      ),
    });
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const activation = activateLanguage('es');
    jest.advanceTimersByTime(CATALOGUE_TIMEOUT_MS);
    await activation;
    expect(getActiveLanguage()).toBe('en');
    logged.mockRestore();
    jest.useRealTimers();
  });

  it('treats a catalogue that is not an object as a failure', async () => {
    answerFetch({ ok: true, json: async () => null });
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await activateLanguage('es');
    expect(document.documentElement.lang).toBe('en');
    logged.mockRestore();
  });

  it('ignores a language it has no catalogue for', () => {
    const reload = jest.fn();
    chooseLanguage('xx', reload);
    expect(reload).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBeNull();
  });
});

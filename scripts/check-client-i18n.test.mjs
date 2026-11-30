import assert from 'node:assert/strict';
import test from 'node:test';

import {
  checkCatalogue,
  compareWithBaseline,
  directoryOf,
  pluralFormsOf,
  pluralKey,
  scanSource,
  syncCatalogue,
} from './check-client-i18n.mjs';

const scan = (source) => scanSource(source, 'Example.tsx');
const texts = (source) => scan(source).hardCoded.map((entry) => `${entry.kind}: ${entry.text}`);

test('markup text, text attributes and sentence-like literals count as hard-coded', () => {
  assert.deepEqual(
    texts(`
      const status = 'Saving your answers now';
      const row = { label: 'Save', id: 'save-row' };
      export const View = ({ open }) => (
        <section className="panel wide" aria-label="Answers" data-testid="Answers panel">
          <h2>Your answers</h2>
          <input placeholder="Type here" />
          {open ? 'Hide' : null}
        </section>
      );
    `),
    [
      'literal: Saving your answers now',
      'literal: Save',
      'attribute: Answers',
      'markup: Your answers',
      'attribute: Type here',
      'markup: Hide',
    ],
  );
});

test('translated text, logs and text compared against are not hard-coded', () => {
  const result = scan(`
    import { tr, trPlural } from './translate';
    console.warn('Could not save the answers');
    if (error.message.includes('User rejected the request')) retry();
    if (mode === 'Read only') lock();
    export const View = ({ count }) => (
      <p title={tr('Saved answers')}>{trPlural(count, '{count} answer', '{count} answers', { count })}</p>
    );
  `);
  assert.deepEqual(result.hardCoded, []);
  assert.deepEqual([...result.messages].sort(), ['Saved answers', pluralKey('{count} answer', '{count} answers')]);
});

test('what fills a translated sentence is still checked', () => {
  assert.deepEqual(texts(`const line = tr('Status: {status}', { status: 'Not saved yet' });`), [
    'literal: Not saved yet',
  ]);
});

test('a sentence picked at run time is hard-coded, since it never reaches the language files', () => {
  const result = scan(`
    import { tr } from './translate';
    import { trRich } from './translateRich';
    const note = tr(saved ? 'Saved' : 'Not saved');
    const hint = trRich(last ? '<b>Copy</b> it.' : '<b>Copy</b> it', parts);
  `);
  assert.deepEqual(
    result.hardCoded.filter((entry) => entry.kind === 'call').map((entry) => entry.text),
    ['tr needs its sentence written in the call', 'trRich needs its sentence written in the call'],
  );
  assert.deepEqual([...result.messages], []);
});

test('ignore marks need a reason and cover a line or a file', () => {
  const lineMarked = scan(`
    // i18n-ignore: prompt for the model
    const prompt = 'Summarise the answers below';
    const other = 'Shown to a person';
  `);
  assert.deepEqual(lineMarked.ignored, [{ line: 3, reason: 'prompt for the model', text: 'Summarise the answers below' }]);
  assert.equal(lineMarked.hardCoded.length, 1);
  assert.equal(lineMarked.hardCoded[0].line, 4);

  assert.equal(scan(`const a = 'Mark it with // i18n-ignore-file: demo data';`).fileIgnore, null);
  const fileMarked = scan(`// i18n-ignore-file: demo data\nconst a = 'Shown to a person';`);
  assert.equal(fileMarked.fileIgnore, 'demo data');
  assert.deepEqual(fileMarked.hardCoded, []);

  assert.equal(scan(`// i18n-ignore:\nconst a = 'Shown to a person';`).hardCoded.length, 1);

  const inMarkup = scan(`const a = (\n<p>\n{/* i18n-ignore: company name */}\n<b>Agalmic Software</b>\n</p>);`);
  assert.deepEqual(inMarkup.ignored, [{ line: 4, reason: 'company name', text: 'Agalmic Software' }]);
});

test('directories group by feature folder', () => {
  assert.equal(directoryOf('components/About/AboutPage.tsx'), 'components/About');
  assert.equal(directoryOf('components/App.tsx'), 'components');
  assert.equal(directoryOf('utilities/ui/links.ts'), 'utilities/ui');
  assert.equal(directoryOf('wallet/session/key.ts'), 'wallet');
  assert.equal(directoryOf('index.tsx'), '(root)');
});

test('the ratchet fails on growth, in a new directory too, and reports a stale baseline', () => {
  const baseline = { 'components/About': 3, 'components/Footer': 0 };
  assert.deepEqual(compareWithBaseline({ 'components/About': 3 }, baseline), { failures: [], improved: [] });
  assert.equal(compareWithBaseline({ 'components/About': 4 }, baseline).failures.length, 1);
  assert.equal(compareWithBaseline({ 'components/About': 3, 'components/New': 1 }, baseline).failures.length, 1);
  assert.deepEqual(compareWithBaseline({ 'components/About': 1 }, baseline).improved, ['components/About: 3 -> 1']);
});

test('a language file must hold exactly the source sentences, translated, with the same placeholders', () => {
  const plural = pluralKey('{count} answer', '{count} answers');
  const messages = new Set(['Save', 'Hello {name}', 'Read the <link>guide</link>', plural]);
  const complete = {
    Save: 'Guardar',
    'Hello {name}': 'Hola {name}',
    'Read the <link>guide</link>': 'Lee la <link>guía</link>',
    [plural]: { one: 'una respuesta', many: '{count} de respuestas', other: '{count} respuestas' },
  };
  assert.deepEqual(checkCatalogue('es', complete, messages), []);

  const failures = checkCatalogue(
    'es',
    {
      Save: '',
      'Hello {name}': 'Hola {nombre}',
      [plural]: { other: '{total} respuestas' },
      Stale: 'Viejo',
    },
    messages,
  );
  assert.deepEqual(failures, [
    'es: placeholders differ in "Hello {name}"',
    'es: missing "Read the <link>guide</link>"',
    'es: not translated "Save"',
    `es: "${plural}" needs exactly the plural forms many, one, other`,
    `es: plural form "other" is wrong in "${plural}"`,
    'es: "Stale" is not in the source',
  ]);
  // A misnamed form ("ones"), or a form the language has left out, would fall back to "other": "1 respuestas".
  const misnamed = { [plural]: { ones: 'una', many: '{count} de respuestas', other: '{count} respuestas' } };
  assert.deepEqual(checkCatalogue('es', misnamed, new Set([plural])), [
    `es: "${plural}" needs exactly the plural forms many, one, other`,
  ]);
  // A form may use a placeholder of either English form, as trPlural fills both; any other is wrong.
  const named = pluralKey('{sbt} required', '{sbts} required');
  const forms = (one) => ({ [named]: { one, many: '{sbts} requeridos', other: '{sbts} requeridos' } });
  assert.deepEqual(checkCatalogue('es', forms('{sbt} requerido'), new Set([named])), []);
  assert.deepEqual(checkCatalogue('es', forms('{name} requerido'), new Set([named])), [
    `es: plural form "one" is wrong in "${named}"`,
  ]);
  // Each language has its own forms: Polish has four, Japanese one.
  assert.deepEqual(pluralFormsOf('pl'), ['few', 'many', 'one', 'other']);
  assert.deepEqual(checkCatalogue('ja', { [plural]: { other: '{count} 件の回答' } }, new Set([plural])), []);
});

test('syncing a language file adds blanks, keeps translations and drops stale entries', () => {
  const plural = pluralKey('{count} file', '{count} files');
  const folders = pluralKey('{count} folder', '{count} folders');
  const synced = syncCatalogue(
    { Save: 'Guardar', Stale: 'Viejo', [folders]: { one: 'una carpeta', other: '{count} carpetas' } },
    new Set(['Save', 'Open', plural, folders]),
    'es',
  );
  assert.deepEqual(synced, {
    Open: '',
    Save: 'Guardar',
    [folders]: { many: '', one: 'una carpeta', other: '{count} carpetas' },
    [plural]: { many: '', one: '', other: '' },
  });
});

# Interface Translation

The client's own text (labels, buttons, tooltips, messages) is written in
English in the source and goes through three small functions in
`client/src/utilities/i18n/`. There is no library and no English catalogue: the
English sentence is the message's key.

The English stays beside the code that shows it, so each page loads only its own
text. Every language file lists all the sentences in one place, and changing an
English sentence fails [the check](#the-check) until each language translates it
again.

| Function | Use |
| --- | --- |
| `tr('Save changes')` | A sentence. `tr('{count} of {total} answered', { count, total })` fills named placeholders; a missing or misnamed placeholder fails type-check. |
| `trPlural(count, '{count} answer', '{count} answers', { count })` | A sentence that depends on a number. Other languages use their own plural forms. |
| `trRich('Read the <link>guide</link> first.', { link: (text) => <a href="/docs">{text}</a> })` | A sentence that holds markup or components. |

Rules:

- Translate whole sentences. Never join translated fragments with `+` or a
  template: other languages order words differently. Put what varies in a
  placeholder.
- Write the sentence in the call. `tr(saved ? 'Saved' : 'Not saved')` never
  reaches the language files, and the check flags it; write
  `saved ? tr('Saved') : tr('Not saved')`.
- Session content, AI output, names, addresses, code, URLs and text sent to a
  model are not interface text and are not translated.
- English output must not change when text is moved into `tr()`.

## Languages

Each language is one file, `client/src/locales/<code>.json`, mapping every
English sentence to its translation. A plural entry's key is
`"<one form> | <other form>"` and its value holds exactly the forms that
language's plural rules use (Spanish: `one`, `many`, `other`; Polish: `one`,
`few`, `many`, `other`; Japanese: `other`):

```json
{
  "Save changes": "Guardar cambios",
  "{count} answer | {count} answers": {
    "one": "{count} respuesta",
    "many": "{count} de respuestas",
    "other": "{count} respuestas"
  }
}
```

The file is fetched only when its language is chosen, before the app's modules
run, so `tr()` works anywhere, module scope included. A sentence a file lacks is
shown in English. The language comes from a link's `lang=` tag for that visit,
else the choice stored in the browser (`ce:language`), else English; changing it
reloads the page and drops any `lang=` tag from the address.

The language switcher sits beside the gear at the top of the sign-in window and
as the last cell of the settings strip. It lists English and each language in
`OFFERED_LANGUAGES` (`client/src/utilities/i18n/language.ts`), each in its own
name, and is hidden while that list is empty. A language joins the list once it
covers the interface and has been reviewed; until then it opens only with a
`lang=<code>` link.

Every language below is offered. Each was drafted by AI and then reviewed by AI,
sentence by sentence, for meaning, consistent terms and grammar; no speaker has
reviewed them yet. Demo data stays in English.

| Code | Language |
| --- | --- |
| `cs` | Czech |
| `de` | German |
| `es` | Spanish |
| `fr` | French |
| `hi` | Hindi |
| `id` | Indonesian |
| `it` | Italian |
| `ja` | Japanese |
| `ko` | Korean |
| `nl` | Dutch |
| `pl` | Polish |
| `pt-BR` | Portuguese (Brazil) |
| `ru` | Russian |
| `sv` | Swedish |
| `th` | Thai |
| `tr` | Turkish |
| `uk` | Ukrainian |
| `vi` | Vietnamese |
| `zh-Hans` | Chinese (Simplified) |
| `zh-Hant` | Chinese (Traditional, Taiwan wording) |

To add a language: add its file, register it in
`client/src/utilities/i18n/language.ts`, then run
`node scripts/check-client-i18n.mjs --sync-catalogues` to fill it with blank
entries and translate them. `OFFERED_LANGUAGES` holds every registered
language, so registering one also offers it in the switcher.

## The Check

`npm run client-i18n:check` (part of `npm run test:wiring`) fails when:

- a source directory holds more hard-coded interface strings than
  `scripts/client-i18n-baseline.json` allows. The count may only fall; lower it
  with `node scripts/check-client-i18n.mjs --update`. CI's baseline
  monotonicity gate rejects a raised count.
- a language file is missing a sentence, holds one the source no longer has,
  leaves one blank, changes its `{placeholders}` or `<tags>`, or gives a plural
  entry other forms than the language's own.

`--sync-catalogues` adds every missing sentence, and every missing plural form,
as a blank for a translator to fill.

`node scripts/check-client-i18n.mjs --list <directory>` prints what is left.
The detector is a heuristic over markup text, text attributes and sentence-like
literals. Text it flags that no person reads as interface text is marked with a
reason, `// i18n-ignore: <reason>` on or above the line, or
`// i18n-ignore-file: <reason>` for a file; `--list-ignored` prints every mark.

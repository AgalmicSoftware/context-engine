// The interface's own text goes through tr(). The English sentence is the message's key: English needs no
// catalogue and no lookup, so its output is the sentence as written. Another language's catalogue maps each
// English sentence to its translation and is loaded before the app's modules run (see language.ts), which is why
// tr() may be called anywhere, module scope included.

type PlaceholderNames<Message extends string> = Message extends `${string}{${infer Name}}${infer Rest}`
  ? Name | PlaceholderNames<Rest>
  : never;

type MessageValue = string | number;

// A sentence written in the call must be given exactly its {placeholders}; a sentence held in a variable may be
// given any.
type ValuesArgument<Message extends string> = string extends Message
  ? [values?: Record<string, MessageValue>]
  : [PlaceholderNames<Message>] extends [never]
    ? []
    : [values: Record<PlaceholderNames<Message>, MessageValue>];

// A language's plural forms, by the category its own rules give a count ("one", "few", "many", "other", ...).
type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>>;
export type Catalogue = Record<string, string | PluralForms>;

export const SOURCE_LANGUAGE = 'en';

let activeLanguage = SOURCE_LANGUAGE;
let activeCatalogue: Catalogue | null = null;
let activePluralRules: Intl.PluralRules | null = null;

export function activateCatalogue(language: string, catalogue: Catalogue | null): void {
  activeLanguage = catalogue ? language : SOURCE_LANGUAGE;
  activeCatalogue = catalogue;
  activePluralRules = catalogue ? new Intl.PluralRules(language) : null;
}

export function getActiveLanguage(): string {
  return activeLanguage;
}

// Numbers and dates follow the chosen language. In English each call keeps the locale it was written with
// (undefined: the browser's), so English output is unchanged.
export function displayLocale(englishLocale?: string): string | undefined {
  return activeCatalogue ? activeLanguage : englishLocale;
}

// A number as String() or toFixed(digits) writes it in English; in another language, with its decimal mark.
export function displayNumber(value: number, digits?: number): string {
  if (!activeCatalogue) return digits === undefined ? String(value) : value.toFixed(digits);
  return value.toLocaleString(activeLanguage, {
    minimumFractionDigits: digits ?? 0,
    maximumFractionDigits: digits ?? 20,
  });
}

export function pluralKey(one: string, other: string): string {
  return `${one} | ${other}`;
}

function fill(text: string, values: Record<string, MessageValue> | undefined): string {
  if (!values) return text;
  return text.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : placeholder,
  );
}

// A sentence the active catalogue lacks, or holds as an empty string, is shown in English.
export function tr<Message extends string>(message: Message, ...[values]: ValuesArgument<Message>): string {
  const translated = activeCatalogue?.[message];
  return fill(typeof translated === 'string' && translated ? translated : message, values);
}

// English has two forms, chosen as the app always has (exactly 1, or not). Other languages choose among their own
// forms; a missing form falls back to the language's "other", then to English.
export function trPlural<One extends string, Other extends string>(
  count: number,
  one: One,
  other: Other,
  ...[values]: ValuesArgument<One | Other>
): string {
  const forms = activeCatalogue?.[pluralKey(one, other)];
  const translated =
    forms && typeof forms === 'object' && activePluralRules
      ? forms[activePluralRules.select(count)] || forms.other
      : undefined;
  return fill(translated || (count === 1 ? one : other), values);
}

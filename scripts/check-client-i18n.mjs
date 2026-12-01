#!/usr/bin/env node

// Two checks on the client's interface text.
//
// 1. A ratchet on hard-coded text: per source directory, the number of user-visible strings that do not go
//    through tr(), trPlural() or trRich() may only fall. A directory at zero stays at zero.
// 2. Catalogue completeness: every language file under client/src/locales holds exactly the sentences the
//    source passes to those functions, each translated, with the same {placeholders} and <tags>.
//
// What counts as user-visible is a heuristic over the syntax tree (markup text, text attributes, sentence-like
// literals). Text that is not interface text (an AI prompt, a wire format, a developer-only message) is marked
// where it stands:
//   // i18n-ignore: <reason>          on the string's first line or the line above it ({/* ... */} in markup)
//   // i18n-ignore-file: <reason>     anywhere in a file, for the whole file

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_ROOT_DIR = path.resolve(__dirname, '..');
export const SOURCE_ROOT = 'client/src';
export const LOCALES_ROOT = 'client/src/locales';
export const BASELINE_PATH = 'scripts/client-i18n-baseline.json';

const TRANSLATE_FUNCTIONS = new Set(['tr', 'trRich']);
const PLURAL_FUNCTION = 'trPlural';
const SKIPPED_DIRECTORIES = new Set(['testUtils', 'test-smoke', '__mocks__', 'contractsABI', 'assets', 'locales']);
const TEXT_ATTRIBUTES = new Set(['aria-label', 'aria-description', 'aria-roledescription', 'aria-valuetext']);
const TEXT_PROPERTY_PATTERN =
  /(^|[a-z])(label|title|text|placeholder|alt|help|heading|description|message|tooltip|reason|eyebrow|caption|hint|summary)$/i;
const NON_TEXT_ATTRIBUTE_PATTERN = /^(data-|className$|id$|key$|href$|src$|to$|type$|role$|style$|name$|htmlFor$|value$)/;
const FILE_IGNORE_PATTERN = /^\s*\/\/\s*i18n-ignore-file:\s*(\S.*)$/m;
const LINE_IGNORE_PATTERN = /(?:\/\/|\/\*)\s*i18n-ignore:\s*(\S.*?)\s*(?:\*\/.*)?$/;
// Calls whose string arguments are never shown to a person: logs, and tests against text that arrives from elsewhere.
const NON_UI_CALL_PATTERN =
  /(^|\.)(log|debug|info|warn|error|trace|includes|startsWith|endsWith|indexOf|match|test|replace|replaceAll|split|querySelector|querySelectorAll|getElementById|addEventListener|removeEventListener|getItem|setItem|removeItem|createElement|setAttribute|getAttribute)$|^(console\.|require$|import$|RegExp$|jest\.)/;

let typescript;
function loadTypeScript(rootDir) {
  const require = createRequire(import.meta.url);
  typescript ||= require(path.resolve(rootDir, 'client/node_modules/typescript/lib/typescript.js'));
  return typescript;
}

const hasWords = (text) => /\p{L}{2,}/u.test(text);
const looksLikeLabel = (text) => hasWords(text) && (/\s/.test(text.trim()) || /^\P{L}*\p{Lu}/u.test(text));
const looksLikeSentence = (text) =>
  /^[\s“"'(]*\p{Lu}/u.test(text) && /\p{L}{2,}\s+\p{L}{2,}/u.test(text) && !/^[A-Z0-9_\s]+$/.test(text.trim());

export function listSourceFiles(rootDir = DEFAULT_ROOT_DIR) {
  const files = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name)) walk(entryPath);
      } else if (
        /\.(tsx?|jsx?)$/.test(entry.name) &&
        !/\.(test|spec|testUtils)\./.test(entry.name) &&
        !entry.name.endsWith('.d.ts') &&
        entry.name !== 'setupTests.ts'
      ) {
        files.push(entryPath);
      }
    }
  };
  walk(path.join(rootDir, SOURCE_ROOT));
  return files.sort();
}

export function directoryOf(relativePath) {
  const parts = relativePath.split('/');
  if (parts.length === 1) return '(root)';
  return ['components', 'utilities', 'domains'].includes(parts[0]) && parts.length > 2
    ? `${parts[0]}/${parts[1]}`
    : parts[0];
}

export function pluralKey(one, other) {
  return `${one} | ${other}`;
}

// Returns { hardCoded: [{ line, kind, text, start, end }], ignored: [{ line, reason, text }], messages: Set, fileIgnore }.
export function scanSource(sourceText, fileName, ts = loadTypeScript(DEFAULT_ROOT_DIR)) {
  const result = { hardCoded: [], ignored: [], messages: new Set(), fileIgnore: null };
  const fileIgnore = sourceText.match(FILE_IGNORE_PATTERN);
  const kind = /\.[tj]sx$/.test(fileName) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, kind);
  const lines = sourceText.split('\n');
  if (fileIgnore) result.fileIgnore = fileIgnore[1].trim();

  const report = (node, kindName, text) => {
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line;
    const shown = text.replace(/\s+/g, ' ').trim().slice(0, 100);
    const ignore = (lines[line] || '').match(LINE_IGNORE_PATTERN) || (lines[line - 1] || '').match(LINE_IGNORE_PATTERN);
    if (result.fileIgnore) return;
    if (ignore) result.ignored.push({ line: line + 1, reason: ignore[1].trim(), text: shown });
    else result.hardCoded.push({ line: line + 1, kind: kindName, text: shown, start: node.getStart(source), end: node.end });
  };

  const calleeName = (call) => call.expression.getText(source);
  const literalText = (node) =>
    node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null;
  const templateText = (node) => node.head.text + node.templateSpans.map((span) => span.literal.text).join(' {} ');

  const attributeOf = (node) => {
    const parent = node.parent;
    if (parent && ts.isJsxAttribute(parent)) return parent;
    if (parent && ts.isJsxExpression(parent) && parent.parent && ts.isJsxAttribute(parent.parent)) return parent.parent;
    return null;
  };
  // A literal reached from markup through ?:, &&, || or ?? is still what the markup shows.
  const shownByMarkup = (node) => {
    let current = node;
    while (
      current.parent &&
      (ts.isConditionalExpression(current.parent) ||
        ts.isParenthesizedExpression(current.parent) ||
        (ts.isBinaryExpression(current.parent) &&
          [
            ts.SyntaxKind.AmpersandAmpersandToken,
            ts.SyntaxKind.BarBarToken,
            ts.SyntaxKind.QuestionQuestionToken,
          ].includes(current.parent.operatorToken.kind) &&
          current.parent.right === current))
    ) {
      if (ts.isConditionalExpression(current.parent) && current.parent.condition === current) return null;
      current = current.parent;
    }
    const parent = current.parent;
    if (!parent || !ts.isJsxExpression(parent)) return null;
    return parent.parent && ts.isJsxAttribute(parent.parent) ? parent.parent : 'child';
  };
  const isNeverShown = (node) => {
    const parent = node.parent;
    if (!parent) return true;
    if (
      ts.isImportDeclaration(parent) ||
      ts.isExportDeclaration(parent) ||
      ts.isLiteralTypeNode(parent) ||
      ts.isExternalModuleReference(parent) ||
      ts.isCaseClause(parent) ||
      ts.isElementAccessExpression(parent) ||
      ((ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent) || ts.isEnumMember(parent)) &&
        parent.name === node)
    ) {
      return true;
    }
    if (
      ts.isBinaryExpression(parent) &&
      [
        ts.SyntaxKind.EqualsEqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsEqualsToken,
        ts.SyntaxKind.EqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsToken,
      ].includes(parent.operatorToken.kind)
    ) {
      return true;
    }
    if ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression !== node) {
      return NON_UI_CALL_PATTERN.test(calleeName(parent));
    }
    return false;
  };
  const attributeCarriesText = (attribute) => {
    const name = attribute.name.getText(source);
    return TEXT_ATTRIBUTES.has(name) || TEXT_PROPERTY_PATTERN.test(name);
  };

  const checkLiteral = (node, text) => {
    const attribute = attributeOf(node);
    if (attribute) {
      if (NON_TEXT_ATTRIBUTE_PATTERN.test(attribute.name.getText(source))) return;
      if (attributeCarriesText(attribute) ? looksLikeLabel(text) : looksLikeSentence(text)) {
        report(node, 'attribute', text);
      }
      return;
    }
    const shown = shownByMarkup(node);
    if (shown) {
      if (shown === 'child' || attributeCarriesText(shown) ? looksLikeLabel(text) : looksLikeSentence(text)) {
        report(node, shown === 'child' ? 'markup' : 'attribute', text);
      }
      return;
    }
    if (isNeverShown(node)) return;
    const parent = node.parent;
    const namedAsText =
      ts.isPropertyAssignment(parent) &&
      parent.initializer === node &&
      TEXT_PROPERTY_PATTERN.test(parent.name.getText(source).replace(/['"]/g, ''));
    if (namedAsText ? looksLikeLabel(text) : looksLikeSentence(text)) report(node, 'literal', text);
  };

  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      if (TRANSLATE_FUNCTIONS.has(name)) {
        const message = literalText(node.arguments[0]);
        if (message !== null) result.messages.add(message);
        // A sentence picked at run time never reaches the language files, so each call writes its own.
        else report(node, 'call', `${name} needs its sentence written in the call`);
        // The sentence itself is translated; what fills its placeholders is still checked.
        node.arguments.slice(message === null ? 0 : 1).forEach(visit);
        return;
      }
      if (name === PLURAL_FUNCTION) {
        const one = literalText(node.arguments[1]);
        const other = literalText(node.arguments[2]);
        if (one !== null && other !== null) result.messages.add(pluralKey(one, other));
        else report(node, 'plural', 'trPlural needs its two forms written in the call');
        visit(node.arguments[0]);
        node.arguments.slice(3).forEach(visit);
        return;
      }
    }
    if (ts.isJsxText(node)) {
      if (hasWords(node.text)) report(node, 'markup', node.text);
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      checkLiteral(node, node.text);
    } else if (ts.isTemplateExpression(node)) {
      checkLiteral(node, templateText(node));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return result;
}

export function scanClient(rootDir = DEFAULT_ROOT_DIR) {
  const ts = loadTypeScript(rootDir);
  const sourceRoot = path.join(rootDir, SOURCE_ROOT);
  const directories = {};
  const messages = new Set();
  const hardCoded = [];
  const ignored = [];
  const ignoredFiles = [];
  for (const file of listSourceFiles(rootDir)) {
    const relativePath = path.relative(sourceRoot, file).split(path.sep).join('/');
    const directory = directoryOf(relativePath);
    const scan = scanSource(fs.readFileSync(file, 'utf8'), file, ts);
    directories[directory] = (directories[directory] || 0) + scan.hardCoded.length;
    scan.messages.forEach((message) => messages.add(message));
    scan.hardCoded.forEach((entry) => hardCoded.push({ file: relativePath, directory, ...entry }));
    scan.ignored.forEach((entry) => ignored.push({ file: relativePath, ...entry }));
    if (scan.fileIgnore) ignoredFiles.push({ file: relativePath, reason: scan.fileIgnore });
  }
  return { directories, messages, hardCoded, ignored, ignoredFiles };
}

export function compareWithBaseline(directories, baseline) {
  const failures = [];
  const improved = [];
  const names = new Set([...Object.keys(directories), ...Object.keys(baseline)]);
  for (const name of [...names].sort()) {
    const current = directories[name] || 0;
    const allowed = baseline[name] || 0;
    if (current > allowed) failures.push(`${name}: ${current} hard-coded strings, baseline ${allowed}`);
    else if (current < allowed) improved.push(`${name}: ${allowed} -> ${current}`);
  }
  return { failures, improved };
}

// The plural forms a language's rules choose among ("one", "few", "many", "other", ...), sorted.
export const pluralFormsOf = (language) => [...new Intl.PluralRules(language).resolvedOptions().pluralCategories].sort();

const markersOf = (text) => [...text.matchAll(/\{\w+\}|<\/?\w+>/g)].map((match) => match[0]).sort();
const sameMarkers = (source, translation) => markersOf(source).join(' ') === markersOf(translation).join(' ');

export function checkCatalogue(language, catalogue, messages) {
  const failures = [];
  for (const message of [...messages].sort()) {
    const isPlural = message.includes(' | ');
    const translation = catalogue[message];
    if (translation === undefined) {
      failures.push(`${language}: missing "${message}"`);
    } else if (typeof translation === 'string') {
      if (!translation.trim()) failures.push(`${language}: not translated "${message}"`);
      else if (!sameMarkers(message, translation)) failures.push(`${language}: placeholders differ in "${message}"`);
    } else if (!isPlural || !translation || typeof translation.other !== 'string' || !translation.other.trim()) {
      failures.push(`${language}: "${message}" needs ${isPlural ? 'plural forms with an "other" form' : 'a string'}`);
    } else {
      // trPlural fills either English form, so a form may use a placeholder from either ("{sbt}" or "{sbts}").
      const [one, other] = message.split(' | ');
      const allowed = [...markersOf(one), ...markersOf(other)];
      // Exactly the language's own plural forms: a missing or misnamed one would silently fall back to "other".
      const forms = pluralFormsOf(language);
      if (Object.keys(translation).sort().join(',') !== forms.join(',')) {
        failures.push(`${language}: "${message}" needs exactly the plural forms ${forms.join(', ')}`);
      }
      for (const [category, form] of Object.entries(translation)) {
        // A form may drop the count ("one file"), never add or rename a placeholder.
        const extra = markersOf(String(form)).filter((marker) => !allowed.includes(marker));
        if (typeof form !== 'string' || !form.trim() || extra.length > 0) {
          failures.push(`${language}: plural form "${category}" is wrong in "${message}"`);
        }
      }
    }
  }
  for (const key of Object.keys(catalogue)) {
    if (!messages.has(key)) failures.push(`${language}: "${key}" is not in the source`);
  }
  return failures;
}

export function readCatalogues(rootDir = DEFAULT_ROOT_DIR) {
  const directory = path.join(rootDir, LOCALES_ROOT);
  if (!fs.existsSync(directory)) return {};
  return Object.fromEntries(
    fs
      .readdirSync(directory)
      .filter((name) => name.endsWith('.json'))
      .sort()
      .map((name) => [name.replace(/\.json$/, ''), JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'))]),
  );
}

// Adds each missing sentence, and each missing plural form, as a blank and drops entries the source no longer
// has, keeping source order stable (sorted), so a translator fills in the blanks.
export function syncCatalogue(catalogue, messages, language) {
  const next = {};
  for (const message of [...messages].sort()) {
    const existing = catalogue[message];
    if (!message.includes(' | ')) {
      next[message] = existing ?? '';
    } else if (existing === undefined || (existing && typeof existing === 'object')) {
      const blanks = Object.fromEntries(pluralFormsOf(language).map((form) => [form, '']));
      next[message] = { ...blanks, ...existing };
    } else {
      next[message] = existing;
    }
  }
  return next;
}

function readBaseline(rootDir) {
  const parsed = JSON.parse(fs.readFileSync(path.join(rootDir, BASELINE_PATH), 'utf8'));
  return parsed.directories || {};
}

function writeBaseline(rootDir, directories) {
  const sorted = Object.fromEntries(
    Object.entries(directories)
      .filter(([, count]) => count > 0)
      .sort(([left], [right]) => left.localeCompare(right)),
  );
  const total = Object.values(sorted).reduce((sum, count) => sum + count, 0);
  fs.writeFileSync(
    path.join(rootDir, BASELINE_PATH),
    `${JSON.stringify({ schemaVersion: 1, total, directories: sorted }, null, 2)}\n`,
  );
}

const USAGE = `Usage: node scripts/check-client-i18n.mjs [option]

  (none)              check the hard-coded text ratchet and every language file
  --update            lower the baseline to the current counts (refuses to raise any directory)
  --init              write the baseline from the current counts, whatever they are (first use only)
  --list [directory]  print the hard-coded strings, for one directory or all
  --list-ignored      print the strings and files marked i18n-ignore, with their reasons
  --sync-catalogues   add missing sentences to each language file as blanks and drop stale ones
  --print-messages    print the sentences the source translates, as JSON`;

export function main(argv = process.argv.slice(2), rootDir = DEFAULT_ROOT_DIR) {
  const [option, argument] = argv;
  if (option === '--help') {
    console.log(USAGE);
    return 0;
  }
  const scan = scanClient(rootDir);
  if (option === '--init') {
    writeBaseline(rootDir, scan.directories);
    return 0;
  }
  if (option === '--list') {
    for (const entry of scan.hardCoded) {
      if (!argument || entry.directory === argument || entry.file.startsWith(argument)) {
        console.log(`${entry.file}:${entry.line}: [${entry.kind}] ${entry.text}`);
      }
    }
    return 0;
  }
  if (option === '--list-ignored') {
    scan.ignoredFiles.forEach((entry) => console.log(`${entry.file}: whole file: ${entry.reason}`));
    scan.ignored.forEach((entry) => console.log(`${entry.file}:${entry.line}: ${entry.reason}: ${entry.text}`));
    return 0;
  }
  if (option === '--print-messages') {
    console.log(JSON.stringify([...scan.messages].sort(), null, 2));
    return 0;
  }
  if (option === '--sync-catalogues') {
    for (const [language, catalogue] of Object.entries(readCatalogues(rootDir))) {
      const file = path.join(rootDir, LOCALES_ROOT, `${language}.json`);
      fs.writeFileSync(file, `${JSON.stringify(syncCatalogue(catalogue, scan.messages, language), null, 2)}\n`);
    }
    return 0;
  }
  if (option && option !== '--update') {
    console.error(USAGE);
    return 2;
  }

  const baseline = readBaseline(rootDir);
  const { failures, improved } = compareWithBaseline(scan.directories, baseline);
  for (const [language, catalogue] of Object.entries(readCatalogues(rootDir))) {
    failures.push(...checkCatalogue(language, catalogue, scan.messages));
  }
  const total = Object.values(scan.directories).reduce((sum, count) => sum + count, 0);
  if (failures.length > 0) {
    console.error(`Client interface text check failed:\n${failures.map((failure) => `  ${failure}`).join('\n')}`);
    console.error('List a directory with: node scripts/check-client-i18n.mjs --list <directory>');
    return 1;
  }
  if (option === '--update') {
    writeBaseline(rootDir, scan.directories);
  } else if (improved.length > 0) {
    console.error(
      `Client interface text baseline is stale; run node scripts/check-client-i18n.mjs --update:\n${improved
        .map((line) => `  ${line}`)
        .join('\n')}`,
    );
    return 1;
  }
  console.log(
    `Client interface text: ${scan.messages.size} translated sentences, ${total} hard-coded strings left, ${
      scan.ignored.length
    } marked not interface text (${scan.ignoredFiles.length} whole files).`,
  );
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}

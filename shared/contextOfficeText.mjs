// Word (.docx) and PowerPoint (.pptx) files as text. A file added as context
// is turned into Markdown where it is added (in the browser, or by the MCP for
// an agent), and the text is stored as a Markdown file, which every Session
// Worker reads. Each is a ZIP of XML parts: a small reader finds the parts
// and the platform's own deflate stream unpacks them, within byte limits that
// a crafted archive can't get past. A Word file gives its body's paragraphs,
// headings, list items and table rows; a PowerPoint file each slide's text and
// speaker notes, in the presentation's order.
import { CONTEXT_OFFICE_LIMITS as LIMITS } from './sessionContextSources.mjs';

const decoder = new TextDecoder();
const fail = (reason) => Object.assign(new Error(reason), { reason });
const u16 = (bytes, at) => bytes[at] | (bytes[at + 1] << 8);
const u32 = (bytes, at) => (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;

const inflateWithStream = async (bytes, limit) => {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw fail('too_large');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
};

// The archive's entries by name, from its central directory. ZIP64, split and
// encrypted archives are refused: an Office file is none of them.
const zipEntries = (bytes) => {
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at -= 1) {
    if (u32(bytes, at) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) throw fail('unreadable');
  const count = u16(bytes, end + 10);
  const start = u32(bytes, end + 16);
  if (u16(bytes, end + 4) !== 0 || count > LIMITS.entries || count === 0xffff || start === 0xffffffff) throw fail('unreadable');
  const entries = new Map();
  for (let at = start, index = 0; index < count; index += 1) {
    if (at + 46 > end || u32(bytes, at) !== 0x02014b50) throw fail('unreadable');
    const nameLength = u16(bytes, at + 28);
    const next = at + 46 + nameLength + u16(bytes, at + 30) + u16(bytes, at + 32);
    if (next > end) throw fail('unreadable');
    entries.set(decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength)), {
      flags: u16(bytes, at + 8), method: u16(bytes, at + 10), packed: u32(bytes, at + 20), size: u32(bytes, at + 24), local: u32(bytes, at + 42),
    });
    at = next;
  }
  return entries;
};

// Reads the archive's parts, counting every byte unpacked against the file's whole budget, and every
// byte read against the file's size: parts don't overlap, so one part read again, or many names given
// one part's bytes, can't have the same bytes unpacked over and over.
const archiveOf = (bytes, inflateRaw) => {
  const entries = zipEntries(bytes);
  let unpacked = 0;
  let packed = 0;
  const read = async (name) => {
    const entry = entries.get(name);
    if (!entry) return '';
    if (entry.flags & 1) throw fail('encrypted');
    const at = entry.local;
    if (at + 30 > bytes.length || u32(bytes, at) !== 0x04034b50) throw fail('unreadable');
    const dataStart = at + 30 + u16(bytes, at + 26) + u16(bytes, at + 28);
    packed += entry.packed;
    if (dataStart + entry.packed > bytes.length || packed > bytes.length) throw fail('unreadable');
    const room = Math.min(LIMITS.partBytes, LIMITS.unpackedBytes - unpacked);
    if (entry.size > room) throw fail('too_large');
    const data = bytes.subarray(dataStart, dataStart + entry.packed);
    let part;
    if (entry.method === 0) part = data;
    else if (entry.method === 8) part = await inflateRaw(data, room);
    else throw fail('unreadable');
    if (part.length > room) throw fail('too_large');
    unpacked += part.length;
    return decoder.decode(part);
  };
  return { names: [...entries.keys()], read };
};

const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const xmlText = (value) => value.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(lt|gt|amp|quot|apos));/gi, (whole, hex, dec, name) => {
  if (name) return ENTITIES[name.toLowerCase()];
  const code = hex ? parseInt(hex, 16) : Number(dec);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});
const ATTRIBUTES = Object.fromEntries(['w:val', 'r:id', 'Id', 'Target', 'Type'].map((name) => [name, new RegExp(`\\s${name}="([^"]*)"`)]));
const attribute = (tag, name) => ATTRIBUTES[name].exec(tag)?.[1] || '';
const tidy = (lines) => lines.map((line) => line.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();

// Every tag pattern below stops at the next '<' ([^<>]*, never [^>]*), and no pattern trims with
// [ \t]+$: text with no '>' after many tags, or a long run of spaces, is then scanned once rather than
// once for each place a match is tried, so a crafted part can't make reading it take quadratic time.
// Matches are taken one at a time, never gathered first: a part of millions of tags then needs no
// memory for them.

// A Word body: paragraphs apart, with headings and list items marked, and each table row on a line of its own.
// Deleted text and field codes, kept in their own elements, are left out.
const WORD_TOKEN = /<w:t(?:\s[^<>]*)?>([^<]*)<\/w:t>|<w:(tab|br|cr)\b[^<>]*\/>|<w:pStyle\b[^<>]*>|<w:numPr\b|<w:tc\b[^<>]*>|<\/w:(p|tc|tr)>/g;
const wordText = (xml) => {
  const lines = [];
  let paragraph = '';
  let prefix = '';
  let cells = [];
  let cell = [];
  let inCell = 0;
  for (const match of xml.matchAll(WORD_TOKEN)) {
    const [token, text, mark, closes] = match;
    if (text !== undefined) paragraph += xmlText(text);
    else if (mark) paragraph += mark === 'tab' ? '\t' : '\n';
    else if (token.startsWith('<w:pStyle')) {
      const level = /^(?:heading\s?([1-6])|(title))$/i.exec(attribute(token, 'w:val'));
      if (level) prefix = `${'#'.repeat(level[2] ? 1 : Number(level[1]))} `;
    } else if (token === '<w:numPr') prefix ||= '- ';
    else if (token.startsWith('<w:tc')) inCell += 1;
    else if (closes === 'p') {
      const line = paragraph.trim();
      if (inCell) {
        if (line) cell.push(line);
      } else if (line) lines.push('', `${prefix}${line}`, '');
      paragraph = '';
      prefix = '';
    } else if (closes === 'tc') {
      inCell = Math.max(0, inCell - 1);
      cells.push(cell.join(' '));
      cell = [];
    } else if (closes === 'tr' && !inCell) {
      if (cells.some(Boolean)) lines.push(`| ${cells.join(' | ')} |`);
      cells = [];
    }
  }
  return tidy(lines);
};

// A slide's or a note's text: its paragraphs, in order.
const slideText = (xml) => {
  const lines = [''];
  for (const [token, text] of xml.matchAll(/<a:t>([^<]*)<\/a:t>|<a:br\b[^<>]*\/>|<\/a:p>/g)) {
    if (text !== undefined) lines[lines.length - 1] += xmlText(text);
    else if (token.startsWith('<a:br')) lines[lines.length - 1] += '\n';
    else lines.push('');
  }
  return tidy(lines);
};

// The targets a part's relationships name, by id, as paths in the archive: at most as many as an
// archive may hold parts.
const relationships = (xml, base) => {
  const links = new Map();
  let count = 0;
  for (const [tag] of xml.matchAll(/<Relationship\b[^<>]*>/g)) {
    if ((count += 1) > LIMITS.entries) break;
    const target = attribute(tag, 'Target');
    const path = target.startsWith('/') ? target.slice(1) : `${base}${target}`;
    // A target goes up a folder with `..`, as a slide's notes do.
    const parts = [];
    for (const part of path.split('/')) part === '..' ? parts.pop() : parts.push(part);
    links.set(attribute(tag, 'Id'), { target: parts.join('/'), type: attribute(tag, 'Type') });
  }
  return links;
};

const presentationText = async ({ names, read }) => {
  const links = relationships(await read('ppt/_rels/presentation.xml.rels'), 'ppt/');
  const inArchive = new Set(names);
  // The presentation's own list of its slides, each once.
  const listed = new Set();
  for (const [tag] of (await read('ppt/presentation.xml')).matchAll(/<p:sldId\b[^<>]*>/g)) {
    const name = links.get(attribute(tag, 'r:id'))?.target;
    if (inArchive.has(name)) listed.add(name);
    if (listed.size >= LIMITS.slides) break;
  }
  // Without the presentation's own list, slides go in their files' order.
  const number = (name) => Number(/(\d+)\.xml$/.exec(name)?.[1] || 0);
  const slides = (listed.size ? [...listed] : names.filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) => number(a) - number(b)))
    .slice(0, LIMITS.slides);
  const parts = [];
  for (const [index, slide] of slides.entries()) {
    const folder = slide.slice(0, slide.lastIndexOf('/') + 1);
    const notesPart = [...relationships(await read(`${folder}_rels/${slide.slice(folder.length)}.rels`), folder).values()]
      .find((link) => link.type.endsWith('/notesSlide'))?.target;
    const text = slideText(await read(slide));
    const notes = notesPart ? slideText(await read(notesPart)) : '';
    parts.push([`## Slide ${index + 1}`, text, notes && `Notes:\n${notes}`].filter(Boolean).join('\n\n'));
  }
  return parts.join('\n\n');
};

// A Word or PowerPoint file saved with a password isn't a ZIP but a compound file that holds the
// encrypted archive in a stream named, in UTF-16, EncryptedPackage.
const COMPOUND_FILE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const isEncryptedPackage = (bytes) => COMPOUND_FILE.every((byte, at) => bytes[at] === byte) &&
  new TextDecoder('utf-16le').decode(bytes).includes('EncryptedPackage');

/**
 * The text of a Word or PowerPoint file, as Markdown, or a refusal: { ok: true, text } or
 * { ok: false, reason } with reason 'too_large', 'encrypted', 'unreadable' or 'empty'. `kind` is
 * 'docx' or 'pptx'. `inflateRaw(bytes, limit)` unpacks a part, by default with the platform's
 * DecompressionStream, and must refuse more than `limit` bytes.
 */
export const contextOfficeText = async (bytes, kind, { inflateRaw = inflateWithStream } = {}) => {
  try {
    if (!(bytes instanceof Uint8Array) || bytes.length > LIMITS.fileBytes) throw fail(bytes?.length > LIMITS.fileBytes ? 'too_large' : 'unreadable');
    if (isEncryptedPackage(bytes)) throw fail('encrypted');
    const archive = archiveOf(bytes, inflateRaw);
    const text = kind === 'docx' ? wordText(await archive.read('word/document.xml')) : await presentationText(archive);
    return text.trim() ? { ok: true, text } : { ok: false, reason: 'empty' };
  } catch (error) {
    return { ok: false, reason: error?.reason || 'unreadable' };
  }
};

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

import { contextOfficeText } from '../../shared/contextOfficeText.mjs';
import { CONTEXT_OFFICE_LIMITS, contextOfficeKind } from '../../shared/sessionContextSources.mjs';
import { officeZip as zip } from '../helpers/officeZip.mjs';

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const run = (text) => `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
const paragraph = (text, props = '') => `<w:p w14:paraId="1A2B3C4D"><w:pPr>${props}<w:spacing w:after="160"/></w:pPr>${text}</w:p>`;
const cell = (text) => `<w:tc><w:tcPr><w:tcW w:w="4675" w:type="dxa"/></w:tcPr>${paragraph(run(text))}</w:tc>`;
const DOCUMENT = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${W}><w:body>
${paragraph(run('Funding the commons'), '<w:pStyle w:val="Title"/>')}
${paragraph(run('Background'), '<w:pStyle w:val="Heading2"/>')}
${paragraph(`${run('Grants &amp; loans rose by ')}${run('40%')}<w:r><w:tab/><w:t>since 2016.</w:t></w:r>`)}
${paragraph(`<w:r><w:delText>A deleted sentence.</w:delText></w:r><w:r><w:instrText> HYPERLINK "https://example.org" </w:instrText></w:r><w:hyperlink r:id="rId5">${run('the report')}</w:hyperlink>`)}
${paragraph(run('First point'), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>')}
${paragraph(run('Line one'))}
<w:tbl><w:tblPr/><w:tr>${cell('Year')}${cell('Grants')}</w:tr><w:tr>${cell('2016')}${cell('&lt;10 &#x2014; few')}</w:tr></w:tbl>
${paragraph('')}
${paragraph(`${run('A')}<w:r><w:br/><w:t>B</w:t></w:r>`)}
<w:sectPr/></w:body></w:document>`;

const slide = (texts) => `<?xml version="1.0"?><p:sld xmlns:a="a" xmlns:p="p"><p:cSld><p:spTree>${texts
  .map((text) => `<p:sp><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US"/><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`).join('')}</p:spTree></p:cSld></p:sld>`;
const PRESENTATION = [
  { name: '[Content_Types].xml', text: '<Types/>' },
  { name: 'ppt/presentation.xml', text: '<p:presentation><p:sldIdLst><p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst></p:presentation>' },
  { name: 'ppt/_rels/presentation.xml.rels', text: '<Relationships><Relationship Id="rId2" Type="http://schemas/slide" Target="slides/slide1.xml"/><Relationship Id="rId3" Type="http://schemas/slide" Target="/ppt/slides/slide2.xml"/></Relationships>' },
  { name: 'ppt/slides/slide1.xml', text: slide(['Shown second', 'Q&amp;A']) },
  { name: 'ppt/slides/slide2.xml', text: slide(['Shown first']) },
  { name: 'ppt/slides/_rels/slide1.xml.rels', text: '<Relationships><Relationship Id="rId1" Type="http://schemas/relationships/notesSlide" Target="../notesSlides/notesSlide7.xml"/></Relationships>' },
  { name: 'ppt/notesSlides/notesSlide7.xml', text: slide(['Say this aloud']) },
];

test('contextOfficeKind names Word and PowerPoint files by type or name, and nothing else', () => {
  assert.equal(contextOfficeKind({ name: 'Report.DOCX' }), 'docx');
  assert.equal(contextOfficeKind({ type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation; x=1' }), 'pptx');
  for (const file of [{ name: 'old.doc' }, { name: 'sheet.xlsx' }, { name: 'docx' }, { name: 'a.pptx.txt' }, {}]) {
    assert.equal(contextOfficeKind(file), '', JSON.stringify(file));
  }
});

test('a Word file gives its headings, paragraphs, list items and table rows, without deleted text or field codes', async () => {
  const result = await contextOfficeText(zip([{ name: '[Content_Types].xml', text: '<Types/>' }, { name: 'word/document.xml', text: DOCUMENT }]), 'docx');
  assert.deepEqual(result, {
    ok: true,
    text: [
      '# Funding the commons', '', '## Background', '', 'Grants & loans rose by 40%\tsince 2016.', '', 'the report', '',
      '- First point', '', 'Line one', '', '| Year | Grants |', '| 2016 | <10 — few |', '', 'A\nB',
    ].join('\n'),
  });
});

test('a PowerPoint file gives each slide in the presentation’s order, with its notes', async () => {
  assert.deepEqual(await contextOfficeText(zip(PRESENTATION), 'pptx'), {
    ok: true,
    text: '## Slide 1\n\nShown first\n\n## Slide 2\n\nShown second\nQ&A\n\nNotes:\nSay this aloud',
  });
  // Without the presentation's list, slides go in their files' order.
  const unlisted = PRESENTATION.filter((part) => !part.name.startsWith('ppt/presentation') && !part.name.startsWith('ppt/_rels'));
  assert.equal((await contextOfficeText(zip(unlisted), 'pptx')).text.split('\n')[2], 'Shown second');
});

test('hostile, broken and empty files are refused, with the reason', async () => {
  const reason = async (bytes, kind = 'docx', options) => (await contextOfficeText(bytes, kind, options)).reason;
  const document = (extra = {}) => zip([{ name: 'word/document.xml', text: DOCUMENT, ...extra }]);
  // A part that unpacks past the limit, whatever its header says: a ZIP bomb.
  const bomb = zip([{ name: 'word/document.xml', bytes: new Uint8Array(CONTEXT_OFFICE_LIMITS.partBytes + 1), size: 100 }]);
  assert.ok(bomb.length < 100_000, 'the bomb is small');
  assert.equal(await reason(bomb), 'too_large');
  assert.equal(await reason(zip([{ name: 'word/document.xml', text: 'x', size: CONTEXT_OFFICE_LIMITS.partBytes + 1 }])), 'too_large',
    'a part that says it is too large is not unpacked');
  // Parts that each fit, but not together.
  const third = Math.floor(CONTEXT_OFFICE_LIMITS.unpackedBytes / 3) + 1;
  const many = [...PRESENTATION.slice(0, 3), ...[1, 2, 3].map((n) => ({ name: `ppt/slides/slide${n}.xml`, bytes: new Uint8Array(third) }))];
  many[1] = { name: 'ppt/presentation.xml', text: '<p:sldId r:id="rId1"/><p:sldId r:id="rId2"/><p:sldId r:id="rId3"/>' };
  many[2] = { name: 'ppt/_rels/presentation.xml.rels', text: [1, 2, 3].map((n) => `<Relationship Id="rId${n}" Target="slides/slide${n}.xml"/>`).join('') };
  assert.equal(await reason(zip(many), 'pptx'), 'too_large');
  assert.equal(await reason(new Uint8Array(CONTEXT_OFFICE_LIMITS.fileBytes + 1)), 'too_large');

  assert.equal(await reason(document({ flags: 1 })), 'encrypted');
  // A file Word or PowerPoint saved with a password: a compound file holding the encrypted package.
  const compound = new Uint8Array(4096);
  compound.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  assert.equal(await reason(compound), 'unreadable', 'an older binary file, named as Word');
  compound.set(Buffer.from('EncryptedPackage', 'utf16le'), 1024);
  assert.equal(await reason(compound), 'encrypted');
  assert.equal(await reason(document({ method: 12 })), 'unreadable', 'bzip2 and other methods');
  assert.equal(await reason(new TextEncoder().encode('%PDF-1.7 not a zip')), 'unreadable');
  assert.equal(await reason('not bytes'), 'unreadable');
  const whole = document();
  assert.equal(await reason(whole.subarray(0, whole.length - 30)), 'unreadable', 'a cut archive');
  const pointing = document();
  new DataView(pointing.buffer).setUint32(pointing.length - 22 - 46 - 'word/document.xml'.length + 42, 0x7fffffff, true);
  assert.equal(await reason(pointing), 'unreadable', 'a part said to be past the end');
  const corrupt = document();
  corrupt.fill(0xff, 40, 80);
  assert.equal(await reason(corrupt), 'unreadable', 'deflate data that is not');

  assert.equal(await reason(zip([{ name: 'word/other.xml', text: DOCUMENT }])), 'empty', 'a Word file without a body');
  assert.equal(await reason(zip([{ name: 'word/document.xml', text: `<w:document ${W}><w:body><w:p/></w:body></w:document>` }])), 'empty');
  assert.equal(await reason(zip(PRESENTATION), 'docx'), 'empty', 'a PowerPoint file named as Word');
  // An inflater that ignores its limit is still held to it.
  assert.equal(await reason(document(), 'docx', { inflateRaw: async () => new Uint8Array(CONTEXT_OFFICE_LIMITS.partBytes + 1) }), 'too_large');
});

test('crafted text takes time in step with its size, not its square', async () => {
  // Tags with no '>' after them, a long run of spaces, and many slide ids no part has: each of these took
  // seconds at this size, and hours at the size of a part, with patterns that ran to the next '>'.
  const n = 50_000;
  const word = zip([{
    name: 'word/document.xml',
    text: `<w:body>${paragraph(run(`x${' '.repeat(n)}y`))}${['<w:t ', '<w:tab ', '<w:pStyle ', '<w:tc '].map((tag) => tag.repeat(n)).join('')}</w:body>`,
  }]);
  const deck = zip([
    ...Array.from({ length: 5000 }, (_, index) => ({ name: `ppt/media/image${index}.png`, bytes: new Uint8Array(1), method: 0 })),
    { name: 'ppt/presentation.xml', text: `${'<p:sldId '.repeat(n)}${'<p:sldId r:id="rIdX"/>'.repeat(n)}<p:sldId r:id="rId1"/>` },
    { name: 'ppt/_rels/presentation.xml.rels', text: `${'<Relationship '.repeat(n)}<Relationship Id="rId1" Target="slides/slide1.xml"/>` },
    { name: 'ppt/slides/slide1.xml', text: `<a:p><a:r><a:t>Slide</a:t></a:r>${'<a:br '.repeat(n)}</a:p>` },
  ]);
  const started = performance.now();
  assert.deepEqual(await contextOfficeText(word, 'docx'), { ok: true, text: `x${' '.repeat(n)}y` });
  assert.deepEqual(await contextOfficeText(deck, 'pptx'), { ok: true, text: '## Slide 1\n\nSlide' });
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 3000, `${Math.round(elapsed)} ms`);
});

test('no part’s bytes are unpacked twice, however many listings or names point at them', async () => {
  let inflated = 0;
  const inflateRaw = async (bytes) => {
    inflated += 1;
    return inflateRawSync(bytes);
  };
  // A slide listed a thousand times is one slide, read once.
  const listed = zip([
    { name: 'ppt/presentation.xml', text: '<p:sldId r:id="rId1"/>'.repeat(1000) },
    { name: 'ppt/_rels/presentation.xml.rels', text: '<Relationship Id="rId1" Target="slides/slide1.xml"/>' },
    { name: 'ppt/slides/slide1.xml', text: slide(['Once']) },
  ]);
  assert.deepEqual(await contextOfficeText(listed, 'pptx', { inflateRaw }), { ok: true, text: '## Slide 1\n\nOnce' });
  assert.equal(inflated, 3, 'the list, its links and the slide');
  // A thousand slide names given one part's bytes, most of the file: reading them again is refused.
  inflated = 0;
  const shared = zip([
    { name: 'ppt/slides/slide1.xml', bytes: randomBytes(100_000) },
    ...Array.from({ length: 999 }, (_, index) => ({ name: `ppt/slides/slide${index + 2}.xml`, sharing: 'ppt/slides/slide1.xml' })),
  ]);
  assert.equal((await contextOfficeText(shared, 'pptx', { inflateRaw })).reason, 'unreadable');
  assert.equal(inflated, 1);
});

test('a part of millions of tags is read within a small memory', () => {
  // Parts as large as a part may be, of the shortest tags: gathering every match first needed more than
  // 512 MB for each. Here Node has 256 MB.
  const script = `
    import { contextOfficeText } from ${JSON.stringify(new URL('../../shared/contextOfficeText.mjs', import.meta.url).href)};
    import { officeZip } from ${JSON.stringify(new URL('../helpers/officeZip.mjs', import.meta.url).href)};
    const fill = (tag, head = '') => head + tag.repeat(Math.floor((${CONTEXT_OFFICE_LIMITS.partBytes} - head.length) / tag.length));
    const slide = { name: 'ppt/slides/slide1.xml', text: '<a:p><a:t>x</a:t></a:p>' };
    const decks = [
      () => [{ name: 'ppt/presentation.xml', text: fill('<p:sldId>') }, slide],
      () => [{ name: 'ppt/_rels/presentation.xml.rels', text: fill('<Relationship>') }, slide],
      () => [{ name: 'ppt/slides/slide1.xml', text: fill('</a:p>', '<a:t>x</a:t>') }],
    ];
    const texts = [];
    for (const deck of decks) texts.push((await contextOfficeText(officeZip(deck()), 'pptx')).text);
    console.log(JSON.stringify(texts));
  `;
  const child = spawnSync(process.execPath, ['--max-old-space-size=256', '--input-type=module', '-e', script], {
    encoding: 'utf8',
    timeout: 120_000,
  });
  assert.equal(child.status, 0, child.stderr.slice(-500));
  assert.deepEqual(JSON.parse(child.stdout), Array(3).fill('## Slide 1\n\nx'));
});

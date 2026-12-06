import {
  addContextLink,
  buildContextNote,
  checkContextFile,
  contextAdderLabel,
  contextFileAccept,
  contextDuplicateIds,
  contextSourceDisplayTitle,
  contextSourceKindLabel,
  formatContextSize,
  listContextSources,
  loadContextSourcesForAi,
  readContextPdf,
  readContextSourceBlob,
  readContextSourceText,
  removeContextSource,
  templateContextFiles,
  uploadContextFile,
  type ContextSource,
} from './contextSources';
import {
  listSessionStorageRefsPage,
  readSessionStorageBlob,
  uploadDataToSessionStorage,
} from '../storage/storageClient';
import { fetchWorkerWithAuth, hasCachedWorkerSessionToken, WorkerSignInNeededError } from '../worker/workerAuth.js';
import { contextOfficeText } from '@ce-shared/contextOfficeText.mjs';

jest.mock('../storage/storageClient', () => ({
  isConfiguredAdmin: (config: { adminAddress?: string }, { account }: { account: string }) =>
    config.adminAddress === account,
  listSessionStorageRefsPage: jest.fn(),
  readSessionStorageBlob: jest.fn(),
  uploadDataToSessionStorage: jest.fn(),
}));
jest.mock('../worker/workerAuth.js', () => ({
  WorkerSignInNeededError:
    jest.requireActual<typeof import('../worker/workerAuth.js')>('../worker/workerAuth.js').WorkerSignInNeededError,
  hasCachedWorkerSessionToken: jest.fn(async () => false),
  fetchWorkerWithAuth: jest.fn(),
}));
jest.mock('../worker/corsProxy', () => ({ getCorsProxyUrlOrThrow: jest.fn(async () => 'https://worker.example/') }));
// The converter's own tests read real archives (tests/root/contextOfficeText.test.mjs); here it answers as told.
jest.mock('@ce-shared/contextOfficeText.mjs', () => ({ contextOfficeText: jest.fn() }));

const listPage = listSessionStorageRefsPage as jest.MockedFunction<typeof listSessionStorageRefsPage>;
const readBlob = readSessionStorageBlob as jest.MockedFunction<typeof readSessionStorageBlob>;
const upload = uploadDataToSessionStorage as jest.MockedFunction<typeof uploadDataToSessionStorage>;
const workerFetch = fetchWorkerWithAuth as jest.MockedFunction<typeof fetchWorkerWithAuth>;
const officeText = contextOfficeText as jest.MockedFunction<typeof contextOfficeText>;

const options = { sessionSlug: 'salon', sessionConfig: { slug: 'salon' }, context: { account: '0xabc' } };
const tag = (name: string, value: string) => ({ name, value });
const item = (id: string, tags: Array<{ name: string; value: string }>, metadata: Record<string, unknown> = {}) => ({
  storageRef: { backend: 'cloudflare', id },
  metadata: {
    contextSource: true,
    adminsOnly: false,
    contentType: 'application/pdf',
    createdAt: '2026-10-31T10:00:00.000Z',
    size: 10,
    tags,
    ...metadata,
  },
});
const pdf = item('pdf-1', [tag('CE-DocRole', 'context'), tag('CE-DocKind', 'file'), tag('CE-DocName', 'deck.pdf')], {
  adminsOnly: true,
});
const reading = item(
  'text-1',
  [
    tag('CE-DocRole', 'context-text'),
    tag('CE-DocKind', 'file'),
    tag('CE-DocDerivedFromTx', 'pdf-1'),
    tag('CE-ReadModel', 'claude-sonnet-5-5'),
    tag('CE-ReadAt', '2026-10-31T11:00:00.000Z'),
  ],
  { contentType: 'text/plain', adminsOnly: true },
);
const link = item(
  'link-1',
  [
    tag('CE-DocRole', 'context'),
    tag('CE-DocKind', 'link'),
    tag('CE-DocName', 'Essay'),
    tag('CE-ContextUrl', 'https://example.org/essay'),
    tag('CE-ContextFetchedAt', '2026-10-30T09:00:00.000Z'),
  ],
  { contentType: 'application/json', createdAt: '2026-10-30T09:00:00.000Z' },
);

beforeEach(() => {
  jest.clearAllMocks();
});

describe('context sources on the client', () => {
  it('lists only server-marked context sources, oldest first, each PDF with its AI reading', async () => {
    const forged = item('forged', [tag('CE-DocRole', 'context'), tag('CE-DocKind', 'file')], {
      contextSource: undefined,
    });
    const plainDoc = item('doc', [tag('CE-DocLibrary', '1')]);
    listPage
      .mockResolvedValueOnce({ items: [pdf, forged, reading], cursor: 'next', listComplete: false })
      .mockResolvedValueOnce({ items: [link, plainDoc], cursor: null, listComplete: true });
    const sources = await listContextSources({ ...options, asAdmin: true });
    expect(sources.map((source) => source.id)).toEqual(['link-1', 'pdf-1']);
    expect(sources[1]).toMatchObject({
      kind: 'file',
      title: 'deck.pdf',
      mime: 'application/pdf',
      adminsOnly: true,
      reading: { id: 'text-1', model: 'claude-sonnet-5-5', at: '2026-10-31T11:00:00.000Z' },
    });
    expect(sources[0]).toMatchObject({
      kind: 'link',
      url: 'https://example.org/essay',
      fetchedAt: '2026-10-30T09:00:00.000Z',
    });
    expect(listPage).toHaveBeenCalledWith(
      expect.objectContaining({ resource: 'docsContext', role: 'context', preferAnonymous: false, cursor: null }),
    );
    expect(listPage.mock.calls[1][0]).toMatchObject({ cursor: 'next' });
  });

  it('reads a link’s snapshot, a PDF’s reading, and nothing for an unread PDF', async () => {
    listPage.mockResolvedValue({ items: [link, pdf, reading], cursor: null, listComplete: true });
    const [essay, deck] = await listContextSources(options);
    readBlob.mockImplementation(async (request?: Parameters<typeof readSessionStorageBlob>[0]) => {
      const id = (request?.storageRef as { id: string }).id;
      return new Response(id === 'link-1' ? JSON.stringify({ snapshot: { text: 'Institutions adapt.' } }) : 'Slide 1.');
    });
    expect(await readContextSourceText(essay, options)).toBe('Institutions adapt.');
    expect(await readContextSourceText(deck, options)).toBe('Slide 1.');
    expect(readBlob).toHaveBeenLastCalledWith(
      expect.objectContaining({
        storageRef: { backend: 'cloudflare', id: 'text-1' },
        preferAnonymous: true,
        prompt: false,
      }),
    );
    expect(await readContextSourceText({ ...deck, reading: null } as ContextSource, options)).toBe('');
    readBlob.mockRejectedValueOnce(new Error('denied'));
    expect(await loadContextSourcesForAi([essay, deck], options)).toEqual([
      { title: 'deck.pdf', kind: 'file', url: '', text: 'Slide 1.', readByAi: true },
    ]);
  });

  it('uploads a file with its context tags, type and privacy, and refuses other files', async () => {
    upload.mockResolvedValue({ id: 'stored-1' });
    const file = new File(['# Notes'], 'notes.md', { type: '' });
    expect(await uploadContextFile({ file, adminsOnly: true }, options)).toBe('stored-1');
    const [sent, , settings] = upload.mock.calls[0] as [File, unknown, Record<string, unknown>];
    expect(sent.type).toBe('text/markdown');
    expect(settings).toMatchObject({
      resource: 'docsContext',
      contentType: 'text/markdown',
      accessConditions: { match: 'all', conditions: [{ kind: 'worker_role', role: 'admin' }] },
    });
    expect(settings.tags).toEqual(
      expect.arrayContaining([
        { name: 'CE-DocRole', value: 'context' },
        { name: 'CE-DocKind', value: 'file' },
        { name: 'CE-DocName', value: 'notes.md' },
      ]),
    );
    await uploadContextFile({ file: new File(['x'], 'deck.pdf', { type: 'application/pdf' }) }, options);
    expect(upload.mock.calls[1][2]).not.toHaveProperty('accessConditions');
    await uploadContextFile(
      { file: new File(['x'], 'notes.txt', { type: 'text/plain' }), groupIds: ['Salon', 'hosts', 'salon'] },
      options,
    );
    expect(upload.mock.calls[2][2]).toMatchObject({
      accessConditions: {
        match: 'any',
        conditions: [
          { kind: 'worker_role', role: 'admin' },
          { kind: 'worker_group', groupIds: ['hosts', 'salon'] },
        ],
      },
    });
    const cardsOn = { images: true };
    expect(checkContextFile({ name: 'slides.ppt', type: 'application/vnd.ms-powerpoint' }, cardsOn)).toMatch(
      /Add a PDF, a Word or PowerPoint file, a PNG/,
    );
    // Word and PowerPoint files are taken up to a PDF's size, and stored as their text.
    expect(checkContextFile({ name: 'slides.pptx', type: '', size: 20 * 1024 * 1024 }, cardsOn)).toBe('');
    expect(checkContextFile({ name: 'report.docx', type: '', size: 20 * 1024 * 1024 + 1 }, { images: false })).toBe(
      'report.docx is larger than 20 MB, the most for a Word or PowerPoint file.',
    );
    expect(checkContextFile({ name: 'big.pdf', type: 'application/pdf', size: 21 * 1024 * 1024 }, cardsOn)).toMatch(
      /20 MB/,
    );
    // With cards on an image is context too, up to its own size; SVG and animated images are not.
    expect(checkContextFile({ name: 'chart.png', type: 'image/png', size: 5 * 1024 * 1024 }, cardsOn)).toBe('');
    expect(checkContextFile({ name: 'photo.JPG', type: '', size: 1 }, cardsOn)).toBe('');
    expect(checkContextFile({ name: 'big.webp', type: 'image/webp', size: 5 * 1024 * 1024 + 1 }, cardsOn)).toMatch(
      /5 MB, the most for an image/,
    );
    expect(checkContextFile({ name: 'logo.svg', type: 'image/svg+xml' }, cardsOn)).toMatch(/Add a PDF, a Word/);
    expect(contextFileAccept(cardsOn).split(',')).toEqual(
      expect.arrayContaining(['.pdf', '.md', '.png', '.jpg', '.webp', 'image/jpeg', 'application/pdf']),
    );
    // With cards off, as a session starts, it takes no image and its pickers offer none.
    const cardsOff = { images: false };
    expect(checkContextFile({ name: 'chart.png', type: 'image/png', size: 1 }, cardsOff)).toBe(
      'A session takes images only once Context cards are on in its settings.',
    );
    expect(checkContextFile({ name: 'notes.md', type: '', size: 1 }, cardsOff)).toBe('');
    expect(checkContextFile({ name: 'logo.svg', type: 'image/svg+xml' }, cardsOff)).toBe(
      'Add a PDF, a Word or PowerPoint file, or a Markdown, plain text, CSV or JSON file.',
    );
    expect(contextFileAccept(cardsOff).split(',').sort()).toEqual(
      [
        '.csv',
        '.docx',
        '.json',
        '.markdown',
        '.md',
        '.pdf',
        '.pptx',
        '.txt',
        'application/json',
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'text/csv',
        'text/markdown',
        'text/plain',
      ].sort(),
    );
    await expect(
      uploadContextFile({ file: new File(['x'], 'clip.mp4', { type: 'video/mp4' }) }, options),
    ).rejects.toThrow('Add a PDF, a Word or PowerPoint file, or a Markdown, plain text, CSV or JSON file.');
    await expect(
      uploadContextFile({ file: new File(['png'], 'chart.png', { type: 'image/png' }) }, options),
    ).rejects.toThrow(/only once Context cards are on/);
    expect(upload).toHaveBeenCalledTimes(3);
    // Where cards are on, the image goes up as itself.
    const withCards = { ...options, sessionConfig: { ...options.sessionConfig, contextCardsEnabled: true } };
    await uploadContextFile({ file: new File(['png'], 'chart.png', { type: 'image/png' }) }, withCards);
    expect(upload).toHaveBeenCalledTimes(4);
    expect(upload.mock.calls[3][2]).toMatchObject({ contentType: 'image/png' });
  });

  it('reads as someone signed in without asking, unless the caller allows it', async () => {
    listPage.mockResolvedValue({ items: [], cursor: null, listComplete: true });
    const lastList = () => listPage.mock.calls[listPage.mock.calls.length - 1]?.[0];
    // As themselves with a sign-in the tab holds or one that asks nothing; whether there is one is for workerAuth.
    await listContextSources(options);
    expect(lastList()).toEqual(expect.objectContaining({ preferAnonymous: false, prompt: false }));
    await listContextSources({ ...options, prompt: true });
    expect(lastList()).toEqual(expect.objectContaining({ preferAnonymous: false, prompt: true }));
    // Nobody is signed in to ask.
    await listContextSources({ ...options, context: { account: '' }, prompt: true });
    expect(lastList()).toEqual(expect.objectContaining({ preferAnonymous: true, prompt: false }));
    await listContextSources({ ...options, context: { account: '' }, asAdmin: true });
    expect(lastList()).toEqual(expect.objectContaining({ preferAnonymous: false, prompt: false }));
    await listContextSources({ ...options, asAdmin: true, prompt: true });
    expect(lastList()).toEqual(expect.objectContaining({ preferAnonymous: false, prompt: true }));
  });

  it('shows a reader what a signed-out visitor sees when a quiet sign-in can’t be made, and tells an admin', async () => {
    listPage
      .mockRejectedValueOnce(new WorkerSignInNeededError())
      .mockResolvedValueOnce({ items: [pdf], cursor: null, listComplete: true });
    expect((await listContextSources(options)).map(({ id }) => id)).toEqual(['pdf-1']);
    expect(listPage.mock.calls.map(([call]) => [call?.preferAnonymous, call?.prompt])).toEqual([
      [false, false],
      [true, false],
    ]);
    listPage.mockReset().mockRejectedValueOnce(new WorkerSignInNeededError());
    await expect(listContextSources({ ...options, asAdmin: true })).rejects.toBeInstanceOf(WorkerSignInNeededError);
    expect(listPage).toHaveBeenCalledTimes(1);
  });

  it('lists what a signed-out visitor sees once a sign-in is declined or the Worker refuses a held one', async () => {
    listPage
      .mockRejectedValueOnce(new Error('Invalid token.'))
      .mockResolvedValueOnce({ items: [pdf], cursor: null, listComplete: true });
    expect((await listContextSources(options)).map(({ id }) => id)).toEqual(['pdf-1']);
    expect(listPage.mock.calls.map(([call]) => call?.preferAnonymous)).toEqual([false, true]);
    listPage
      .mockReset()
      .mockRejectedValueOnce(new Error('The passkey prompt was dismissed.'))
      .mockResolvedValueOnce({ items: [pdf], cursor: null, listComplete: true });
    expect((await listContextSources({ ...options, prompt: true })).map(({ id }) => id)).toEqual(['pdf-1']);
    expect(listPage.mock.calls.map(([call]) => [call?.preferAnonymous, call?.prompt])).toEqual([
      [false, true],
      [true, false],
    ]);
    // An admin's own view reports the refusal instead.
    listPage.mockReset().mockRejectedValueOnce(new Error('Invalid token.'));
    await expect(listContextSources({ ...options, asAdmin: true })).rejects.toThrow('Invalid token.');
  });

  it('keeps a group’s file narrow in a template, since groups don’t travel between sessions', () => {
    const source = (overrides: Partial<ContextSource>) =>
      ({ kind: 'file', title: 'x', adminsOnly: false, lockedGroupIds: [], ...overrides }) as ContextSource;
    expect(
      templateContextFiles([
        source({ title: 'open.txt' }),
        source({ title: 'admins.txt', adminsOnly: true }),
        source({ title: 'group.txt', lockedGroupIds: ['salon', 'hosts'] }),
        source({ title: 'page', kind: 'link' }),
      ]),
    ).toEqual([
      { name: 'open.txt', adminsOnly: false },
      { name: 'admins.txt', adminsOnly: true },
      { name: 'group.txt', adminsOnly: true },
    ]);
  });

  it('reads the groups a source is locked to, and says who added it', async () => {
    const locked = item('group-1', [tag('CE-DocRole', 'context'), tag('CE-DocKind', 'file')], {
      lockedGroupIds: ['Salon', 'hosts'],
      addedBy: '0xAbCd00000000000000000000000000000000Ef01',
    });
    listPage.mockResolvedValueOnce({ items: [locked], cursor: null, listComplete: true });
    const [source] = await listContextSources(options);
    expect(source).toMatchObject({
      lockedGroupIds: ['salon', 'hosts'],
      addedBy: '0xabcd00000000000000000000000000000000ef01',
    });
    const config = { adminAddress: '0x1111111111111111111111111111111111111111' };
    expect(contextAdderLabel(source, config, '0xABCD00000000000000000000000000000000EF01')).toBe('you');
    expect(contextAdderLabel(source, config, '')).toBe('0xabcd…ef01');
    expect(contextAdderLabel({ addedBy: config.adminAddress }, config, '')).toBe('an admin');
    expect(contextAdderLabel({ addedBy: '' }, config, '')).toBe('');
    // An agent's name is shown as it gives it; lists mark it as an agent's apart from the name.
    const agent = { addedBy: source.addedBy, addedByAgent: true };
    expect(contextAdderLabel({ ...agent, adderName: 'Wren’s agent (trial)' }, config, '')).toBe('Wren’s agent (trial)');
    expect(contextAdderLabel({ ...agent, adderName: 'an admin' }, config, '')).toBe('an admin');
  });

  it('names an agent’s item by the name the agent goes by, marked as an agent’s', async () => {
    const agent = `0x${'2'.repeat(40)}`;
    const base = [tag('CE-DocRole', 'context'), tag('CE-DocKind', 'file')];
    listPage.mockResolvedValueOnce({
      items: [
        item('named', [...base, tag('CE-AdderKind', 'agent'), tag('CE-AdderName', 'Test Kami')], { addedBy: agent }),
        item('unnamed', [...base, tag('CE-AdderKind', 'agent')], { addedBy: agent }),
        // A name counts only beside the agent's mark, and no other mark counts.
        item('unmarked', [...base, tag('CE-AdderName', 'an admin')], { addedBy: agent }),
        item('other mark', [...base, tag('CE-AdderKind', 'person'), tag('CE-AdderName', 'Someone')], {
          addedBy: agent,
        }),
      ],
      cursor: null,
      listComplete: true,
    });
    const sources = await listContextSources(options);
    expect(sources.map(({ addedByAgent, adderName }) => [addedByAgent, adderName])).toEqual([
      [true, 'Test Kami'],
      [true, ''],
      [false, ''],
      [false, ''],
    ]);
    const config = { adminAddress: `0x${'1'.repeat(40)}` };
    expect(sources.map((source) => contextAdderLabel(source, config, ''))).toEqual([
      'Test Kami',
      '0x2222…2222',
      '0x2222…2222',
      '0x2222…2222',
    ]);
    // Even an admin's agent shows as the agent, and the reader's own item stays "you".
    expect(contextAdderLabel(sources[0], { adminAddress: agent }, '')).toBe('Test Kami');
    expect(contextAdderLabel(sources[0], config, agent)).toBe('you');
  });

  it('asks the Worker to read links and PDFs and to remove items, with the person’s sign-in', async () => {
    const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    workerFetch
      .mockResolvedValueOnce(respond({ ok: true, source: { id: 'link-2', title: 'Post' } }))
      .mockResolvedValueOnce(respond({ ok: true, text: { id: 'text-2', model: 'gpt-5.6-terra' } }))
      .mockResolvedValueOnce(respond({ ok: true, removed: ['pdf-1'] }))
      .mockResolvedValueOnce(respond({ error: 'Only session admins can change context.' }, 403));
    expect(
      await addContextLink({ url: 'https://example.org/post', adminsOnly: true, replaces: 'link-1' }, options),
    ).toEqual({
      id: 'link-2',
      title: 'Post',
    });
    expect(await readContextPdf('pdf-1', options)).toEqual({ id: 'text-2', model: 'gpt-5.6-terra' });
    await removeContextSource({ id: 'pdf-1', reading: { id: 'text-1', model: 'm', at: '' } }, options);
    await expect(removeContextSource({ id: 'pdf-1', reading: null }, options)).rejects.toThrow(
      'Only session admins can change context.',
    );
    const [url, init] = workerFetch.mock.calls[0];
    expect(url).toBe('https://worker.example/storage/context');
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      action: 'add-link',
      url: 'https://example.org/post',
      adminsOnly: true,
      replaces: 'link-1',
    });
    expect(JSON.parse(String((workerFetch.mock.calls[1][1] as RequestInit).body))).toEqual({
      action: 'read-pdf',
      id: 'pdf-1',
    });
    expect(JSON.parse(String((workerFetch.mock.calls[2][1] as RequestInit).body))).toEqual({
      action: 'remove',
      id: 'pdf-1',
      readingIds: ['text-1'],
    });
  });
});

const source = (overrides: Partial<ContextSource>): ContextSource => ({
  id: 'id',
  kind: 'file',
  title: 'notes.md',
  url: '',
  mime: 'text/markdown',
  size: 10,
  createdAt: '',
  adminsOnly: false,
  lockedGroupIds: [],
  addedBy: '',
  addedByAgent: false,
  adderName: '',
  fetchedAt: '',
  reading: null,
  ...overrides,
});

describe('how the Context section names and sizes sources', () => {
  it('names a file without the extension its kind gives, and a link by its title or address', () => {
    expect(contextSourceDisplayTitle(source({ title: 'Typed note (test).md' }))).toBe('Typed note (test)');
    expect(contextSourceDisplayTitle(source({ title: 'deck.PDF' }))).toBe('deck');
    expect(contextSourceDisplayTitle(source({ title: 'data.tar.json' }))).toBe('data.tar');
    expect(contextSourceDisplayTitle(source({ title: '.md' }))).toBe('.md');
    expect(contextSourceDisplayTitle(source({ title: 'report.docx' }))).toBe('report.docx');
    expect(contextSourceDisplayTitle(source({ kind: 'link', title: 'page.md', url: 'https://a.example' }))).toBe(
      'page.md',
    );
    expect(contextSourceDisplayTitle(source({ kind: 'link', title: '', url: 'https://a.example' }))).toBe(
      'https://a.example',
    );
  });

  it('gives each kind in a word, from its type or else its name', () => {
    const kinds = [
      source({ mime: 'application/pdf' }),
      source({ mime: 'text/markdown' }),
      source({ mime: 'text/plain' }),
      source({ mime: 'text/csv' }),
      source({ mime: 'application/json' }),
      source({ mime: 'image/png' }),
      source({ mime: '', title: 'town-hall.jpeg' }),
      source({ mime: '', title: 'pilots.csv' }),
      source({ mime: '', title: 'odd' }),
      source({ kind: 'link', mime: 'application/json' }),
    ].map(contextSourceKindLabel);
    expect(kinds).toEqual(['PDF', 'Markdown', 'Text', 'CSV', 'JSON', 'Image', 'Image', 'CSV', 'File', 'Link']);
  });

  it('gives sizes as the limits do', () => {
    expect([0, 750, 1023, 1024, 2048, 1536 * 1024, 20 * 1024 * 1024].map(formatContextSize)).toEqual([
      '',
      '750 bytes',
      '1023 bytes',
      '1 KB',
      '2 KB',
      '1.5 MB',
      '20.0 MB',
    ]);
  });

  it('marks a later file of the same name, kind and size, or a later link to the same page, as a repeat', () => {
    const repeats = contextDuplicateIds([
      source({ id: 'a', title: 'Why lotteries.md', size: 300 }),
      source({ id: 'b', title: 'why lotteries.md', size: 300 }),
      source({ id: 'c', title: 'Why lotteries.md', size: 301 }),
      source({ id: 'd', title: 'Why lotteries.txt', mime: 'text/plain', size: 300 }),
      source({ id: 'e', kind: 'link', url: 'https://a.example', title: 'A' }),
      source({ id: 'f', kind: 'link', url: 'https://a.example', title: 'Another title' }),
    ]);
    expect([...repeats]).toEqual(['b', 'f']);
  });
});

describe('a typed note', () => {
  const read = (file: File) =>
    new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsText(file);
    });

  it('is a Markdown file named by its title, or else its first line, as an agent’s note is', async () => {
    const titled = buildContextNote({ text: '  # Evening sessions\n\nResidents asked.  ', title: ' On\nnames.md ' });
    expect([titled.name, titled.type]).toEqual(['On names.md', 'text/markdown']);
    expect(await read(titled)).toBe('# Evening sessions\n\nResidents asked.');
    expect(buildContextNote({ text: '## Evening sessions\nMore' }).name).toBe('Evening sessions.md');
    expect(buildContextNote({ text: '###' }).name).toBe('Note.md');
  });

  it('keeps a file’s limits and refuses an empty note or a long title', () => {
    expect(() => buildContextNote({ text: '   ' })).toThrow('Write the text to add.');
    expect(() => buildContextNote({ text: 'Body', title: 'x'.repeat(121) })).toThrow('120 characters or fewer');
    expect(buildContextNote({ text: 'Body', title: 'x'.repeat(120) }).name).toBe(`${'x'.repeat(120)}.md`);
    expect(() => buildContextNote({ text: 'é'.repeat(512 * 1024 + 1) })).toThrow('larger than 1 MB');
    expect(buildContextNote({ text: 'a'.repeat(1024 * 1024) }).size).toBe(1024 * 1024);
  });
});

describe('a file source’s bytes for a viewer', () => {
  it('is read from the session’s storage and typed as its list says', async () => {
    readBlob.mockResolvedValueOnce({ blob: async () => new Blob(['%PDF-1.4']) } as unknown as Response);
    const blob = await readContextSourceBlob({ id: 'pdf-9', mime: 'application/pdf' }, options);
    expect(blob.type).toBe('application/pdf');
    expect(blob.size).toBe(8);
    expect(readBlob).toHaveBeenLastCalledWith(
      expect.objectContaining({ storageRef: { backend: 'cloudflare', id: 'pdf-9' }, prompt: false }),
    );
  });
});

describe('Word and PowerPoint files', () => {
  // jsdom's File has neither arrayBuffer() nor text(), which every browser the site supports has.
  const officeFile = (bytes: Uint8Array, name: string) =>
    Object.assign(new File([bytes], name, { type: '' }), { arrayBuffer: async () => bytes.slice().buffer });
  const textOf = (file: Blob) =>
    new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(file);
    });
  beforeEach(() => {
    upload.mockReset();
    upload.mockResolvedValue({ id: 'stored-office' });
  });

  it('stores a Word or PowerPoint file as the Markdown file of its text', async () => {
    officeText.mockResolvedValue({ ok: true, text: '## Slide 1\n\nGrants rose.' });
    const deck = officeFile(new Uint8Array([0x50, 0x4b, 3, 4]), 'deck.pptx');
    expect(await uploadContextFile({ file: deck, groupIds: ['hosts'] }, options)).toBe('stored-office');
    expect(officeText).toHaveBeenCalledWith(new Uint8Array([0x50, 0x4b, 3, 4]), 'pptx');
    const [sent, , settings] = upload.mock.calls[0] as [File, unknown, Record<string, unknown>];
    expect([sent.name, sent.type, await textOf(sent)]).toEqual([
      'deck.pptx.md',
      'text/markdown',
      '## Slide 1\n\nGrants rose.',
    ]);
    expect(settings).toMatchObject({ contentType: 'text/markdown' });
    expect(settings.tags).toEqual(expect.arrayContaining([{ name: 'CE-DocName', value: 'deck.pptx.md' }]));
    expect(contextSourceDisplayTitle({ kind: 'file', title: 'deck.pptx.md', url: '' })).toBe('deck.pptx');
  });

  it('says why a Word or PowerPoint file was not added, and uploads nothing', async () => {
    const report = () => officeFile(new Uint8Array([0x50, 0x4b]), 'report.docx');
    for (const [reason, message] of [
      ['encrypted', 'report.docx is protected with a password. Save a copy without one to add it.'],
      ['empty', 'report.docx has no text to add.'],
      ['unreadable', 'report.docx could not be read as a Word or PowerPoint file.'],
      ['too_large', 'report.docx could not be read as a Word or PowerPoint file.'],
    ] as const) {
      officeText.mockResolvedValueOnce({ ok: false, reason });
      await expect(uploadContextFile({ file: report() }, options)).rejects.toThrow(message);
    }
    officeText.mockResolvedValueOnce({ ok: true, text: 'x'.repeat(1024 * 1024 + 1) });
    await expect(uploadContextFile({ file: report() }, options)).rejects.toThrow(
      'The text of report.docx is larger than 1 MB, the most for a text file.',
    );
    expect(upload).not.toHaveBeenCalled();
  });
});

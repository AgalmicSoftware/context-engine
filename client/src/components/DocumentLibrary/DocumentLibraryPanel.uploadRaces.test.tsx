import {
  React,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  E2E_TESTIDS,
  mockListArweaveTransactionsByTags,
  mockResolveDocLibraryProvider,
  mockUploadDocLibraryFile,
  mockUploadDocLibraryUrlRecord,
  mockListSessionStorageRefs,
  createDeferred,
  getDocumentLibraryStateUpdateWarnings,
  DocumentLibraryPanel,
  TEST_SESSION_CONFIG,
  setupDocumentLibraryPanelTestLifecycle,
} from './DocumentLibraryPanel.testUtils';

describe('DocumentLibraryPanel upload and list race guards', () => {
  setupDocumentLibraryPanelTestLifecycle();

  const sessionProps = {
    network: { id: 84532 },
    account: '0x123',
    loginComplete: true,
    sessionConfig: TEST_SESSION_CONFIG,
    mode: 'session',
    sessionSlug: 'edge-a',
    sessionIdHex: '0x' + 'a'.repeat(32),
  };
  const uploadLink = () => {
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.DOC_URL_INPUT), {
      target: { value: 'https://docs.example.test/a' },
    });
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.DOC_URL_ADD_BUTTON));
  };
  const uploaded = {
    txId: 'N'.repeat(43),
    tagMap: { 'CE-DocKind': 'link', 'CE-DocName': 'New document' },
  };

  it('keeps the current page on equivalent config renders, but reads a changed query', async () => {
    const { rerender } = render(<DocumentLibraryPanel {...sessionProps} />);
    for (let i = 0; i < 5; ++i) {
      await act(async () => {
        rerender(<DocumentLibraryPanel {...sessionProps} sessionConfig={{ ...TEST_SESSION_CONFIG }} />);
      });
    }
    expect(mockListArweaveTransactionsByTags).toHaveBeenCalledTimes(1);
    await act(async () => {
      rerender(<DocumentLibraryPanel {...sessionProps} pageSize={8} />);
    });
    expect(mockListArweaveTransactionsByTags).toHaveBeenCalledTimes(2);
    expect(mockListArweaveTransactionsByTags).toHaveBeenLastCalledWith(expect.objectContaining({ first: 8 }));
  });

  it('keeps uploads completed while the opening list was in flight', async () => {
    const slowList = createDeferred<unknown[]>();
    mockListArweaveTransactionsByTags.mockReturnValueOnce(slowList.promise);
    mockUploadDocLibraryUrlRecord.mockResolvedValueOnce(uploaded);
    render(<DocumentLibraryPanel {...sessionProps} />);
    await act(async () => uploadLink());
    expect(screen.getByText('New document')).toBeInTheDocument();
    await act(async () => slowList.resolve([]));
    expect(screen.getByText('New document')).toBeInTheDocument();
  });

  it('ignores a previous visit’s late link upload when the same session reopens', async () => {
    const first = createDeferred<typeof uploaded>();
    mockUploadDocLibraryUrlRecord.mockReturnValueOnce(first.promise);
    const { rerender } = render(<DocumentLibraryPanel {...sessionProps} />);
    uploadLink();
    rerender(<DocumentLibraryPanel {...sessionProps} sessionSlug="edge-b" />);
    rerender(<DocumentLibraryPanel {...sessionProps} />);
    const link = screen.getByTestId(E2E_TESTIDS.DOC_URL_INPUT);
    fireEvent.change(link, { target: { value: 'https://docs.example.test/a' } });
    await act(async () => first.resolve(uploaded));
    expect(link).toHaveValue('https://docs.example.test/a');
    expect(screen.queryByText('New document')).not.toBeInTheDocument();
  });

  it('keeps upload inputs when the reply contains no document id', async () => {
    mockUploadDocLibraryUrlRecord.mockResolvedValueOnce({ txId: ' ' });
    mockUploadDocLibraryFile.mockResolvedValueOnce({});
    render(<DocumentLibraryPanel {...sessionProps} />);
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_INPUT), {
      target: { files: [new File(['text'], 'note.txt')] },
    });
    await act(async () => {
      uploadLink();
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_BUTTON));
    });
    expect(screen.getByTestId(E2E_TESTIDS.DOC_URL_INPUT)).toHaveValue('https://docs.example.test/a');
    expect(screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_BUTTON)).toBeEnabled();
    expect(screen.getByText('Upload failed.')).toBeInTheDocument();
  });

  it('does not duplicate a document listed before its upload reply arrives', async () => {
    mockListArweaveTransactionsByTags.mockResolvedValueOnce([{ ...uploaded, cursor: 'end' }]);
    mockUploadDocLibraryUrlRecord.mockResolvedValueOnce(uploaded);
    render(<DocumentLibraryPanel {...sessionProps} />);
    await screen.findByText('New document');
    await act(async () => uploadLink());
    expect(screen.getAllByText('New document')).toHaveLength(1);
  });

  it('requires a fresh file and link after switching sessions in the mounted panel', async () => {
    const props = {
      provider: {},
      network: { id: 84532 },
      account: '0x123',
      loginComplete: true,
      sessionConfig: TEST_SESSION_CONFIG,
      mode: 'session' as const,
    };
    const { rerender } = render(
      <DocumentLibraryPanel {...props} sessionSlug="edge-a" sessionIdHex={'0x' + 'a'.repeat(32)} />,
    );
    const fileInput = () => screen.getByTestId<HTMLInputElement>(E2E_TESTIDS.DOC_UPLOAD_FILE_INPUT);
    const fileButton = () => screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_BUTTON);
    const linkButton = () => screen.getByTestId(E2E_TESTIDS.DOC_URL_ADD_BUTTON);
    fireEvent.change(fileInput(), { target: { files: [new File(['old'], 'old.txt')] } });
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.DOC_URL_INPUT), {
      target: { value: 'https://docs.example.test/a' },
    });
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.DOC_URL_TITLE_INPUT), { target: { value: 'Session A' } });
    expect(fileButton()).toBeEnabled();
    expect(linkButton()).toBeEnabled();
    rerender(<DocumentLibraryPanel {...props} sessionSlug="edge-b" sessionIdHex={'0x' + 'b'.repeat(32)} />);
    expect(fileInput().files).toHaveLength(0);
    expect(screen.getByTestId(E2E_TESTIDS.DOC_URL_INPUT)).toHaveValue('');
    expect(screen.getByTestId(E2E_TESTIDS.DOC_URL_TITLE_INPUT)).toHaveValue('');
    fireEvent.click(fileButton());
    fireEvent.click(linkButton());
    expect(mockUploadDocLibraryFile).not.toHaveBeenCalled();
    expect(mockUploadDocLibraryUrlRecord).not.toHaveBeenCalled();
    const next = new File(['next'], 'next.txt', { type: 'text/plain' });
    fireEvent.change(fileInput(), { target: { files: [next] } });
    await act(async () => {
      fireEvent.click(fileButton());
    });
    expect(mockUploadDocLibraryFile).toHaveBeenCalledTimes(1);
    expect(mockUploadDocLibraryFile).toHaveBeenCalledWith(
      expect.objectContaining({ file: next, sessionSlug: 'edge-b' }),
    );
  });

  it('does not prepend completed uploads after the panel context changes', async () => {
    const slowUpload = createDeferred<any>();
    mockUploadDocLibraryFile.mockReturnValueOnce(slowUpload.promise);
    const panelProps = {
      provider: {},
      network: { id: 84532 },
      account: '0x123',
      loginComplete: true,
      toggleLoginModal: jest.fn(),
      sessionSlug: 'edge-a',
      sessionConfig: TEST_SESSION_CONFIG,
      mode: 'session',
      sessionIdHex: `0x${'a'.repeat(32)}`,
    };

    const { rerender } = render(<DocumentLibraryPanel {...panelProps} />);

    const file = new File(['old context'], 'old-context.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_INPUT), {
      target: { files: [file] },
    });
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_BUTTON));

    await waitFor(() => {
      expect(mockUploadDocLibraryFile).toHaveBeenCalledWith(
        expect.objectContaining({
          file,
          sessionSlug: 'edge-a',
        }),
      );
    });

    rerender(<DocumentLibraryPanel {...panelProps} sessionSlug="edge-b" sessionIdHex={`0x${'b'.repeat(32)}`} />);

    await act(async () => {
      slowUpload.resolve({
        txId: 'O'.repeat(43),
        tagMap: {
          'CE-DocStorage': 'arweave',
          'CE-DocKind': 'file',
          'CE-DocName': 'old-context.txt',
        },
        data: { size: 11, type: 'text/plain' },
      });
      await slowUpload.promise;
    });

    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.queryByText('old-context.txt')).not.toBeInTheDocument();
  });

  it('does not prepend completed uploads after a same-slug session id refresh', async () => {
    const slowUpload = createDeferred<any>();
    mockUploadDocLibraryFile.mockReturnValueOnce(slowUpload.promise);
    const panelProps = {
      provider: {},
      network: { id: 84532 },
      account: '0x123',
      loginComplete: true,
      toggleLoginModal: jest.fn(),
      sessionSlug: 'edge',
      sessionConfig: TEST_SESSION_CONFIG,
      mode: 'session',
      sessionIdHex: `0x${'1'.repeat(32)}`,
    };

    const { rerender } = render(<DocumentLibraryPanel {...panelProps} />);

    const file = new File(['old session'], 'old-session.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_INPUT), {
      target: { files: [file] },
    });
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_BUTTON));

    await waitFor(() => {
      expect(mockUploadDocLibraryFile).toHaveBeenCalledWith(
        expect.objectContaining({
          file,
          tags: expect.arrayContaining([
            expect.objectContaining({ name: 'CE-SessionId', value: `0x${'1'.repeat(32)}` }),
          ]),
        }),
      );
    });

    rerender(<DocumentLibraryPanel {...panelProps} sessionIdHex={`0x${'2'.repeat(32)}`} />);

    await act(async () => {
      slowUpload.resolve({
        txId: 'I'.repeat(43),
        tagMap: {
          'CE-DocStorage': 'arweave',
          'CE-DocKind': 'file',
          'CE-DocName': 'old-session.txt',
          'CE-SessionId': `0x${'1'.repeat(32)}`,
        },
        data: { size: 11, type: 'text/plain' },
      });
      await slowUpload.promise;
      await Promise.resolve();
    });

    expect(screen.queryByText('old-session.txt')).not.toBeInTheDocument();
  });

  it('does not prepend completed uploads after the storage config changes', async () => {
    mockResolveDocLibraryProvider.mockImplementation(
      (config: any) => config?.storageProfile?.backend || config?.docLibrary?.provider || 'arweave',
    );
    const slowUpload = createDeferred<any>();
    mockUploadDocLibraryFile.mockReturnValueOnce(slowUpload.promise);
    const panelProps = {
      provider: {},
      network: { id: 84532 },
      account: '0x123',
      loginComplete: true,
      toggleLoginModal: jest.fn(),
      sessionSlug: 'edge',
      sessionConfig: TEST_SESSION_CONFIG,
      mode: 'session',
      sessionIdHex: `0x${'e'.repeat(32)}`,
    };

    const { rerender } = render(<DocumentLibraryPanel {...panelProps} />);

    const file = new File(['old storage'], 'old-storage.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_INPUT), {
      target: { files: [file] },
    });
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_BUTTON));

    await waitFor(() => {
      expect(mockUploadDocLibraryFile).toHaveBeenCalledWith(
        expect.objectContaining({
          file,
          sessionSlug: 'edge',
        }),
      );
    });

    rerender(
      <DocumentLibraryPanel
        {...panelProps}
        sessionConfig={{ storageProfile: { backend: 'cloudflare', namespace: 'next-docs' } }}
      />,
    );

    await act(async () => {
      slowUpload.resolve({
        txId: 'W'.repeat(43),
        tagMap: {
          'CE-DocStorage': 'arweave',
          'CE-DocKind': 'file',
          'CE-DocName': 'old-storage.txt',
        },
        data: { size: 11, type: 'text/plain' },
      });
      await slowUpload.promise;
    });

    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.queryByText('old-storage.txt')).not.toBeInTheDocument();
  });

  it('does not apply document list completions after unmount', async () => {
    const slowList = createDeferred<any[]>();
    mockListArweaveTransactionsByTags.mockReturnValueOnce(slowList.promise);
    const { unmount } = render(
      <DocumentLibraryPanel
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
        sessionSlug="edge"
        sessionConfig={TEST_SESSION_CONFIG}
        mode="session"
        sessionIdHex={`0x${'c'.repeat(32)}`}
      />,
    );

    await waitFor(() => {
      expect(mockListArweaveTransactionsByTags).toHaveBeenCalled();
    });

    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      unmount();
      slowList.resolve([
        {
          cursor: 'cursor-unmounted',
          txId: 'U'.repeat(43),
          owner: 'owner',
          tags: [],
          tagMap: {
            'CE-DocStorage': 'arweave',
            'CE-DocKind': 'file',
            'CE-DocName': 'unmounted-list.txt',
          },
          data: { size: 11, type: 'text/plain' },
        },
      ]);

      await Promise.resolve();
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(getDocumentLibraryStateUpdateWarnings(consoleErrorSpy)).toEqual([]);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('does not apply stale Cloudflare list completions after an immediate context rerender', async () => {
    mockResolveDocLibraryProvider.mockReturnValue('cloudflare');
    const slowList = createDeferred<any[]>();
    mockListSessionStorageRefs.mockReturnValueOnce(slowList.promise).mockResolvedValueOnce([]);
    const panelProps = {
      provider: {},
      network: { id: 84532 },
      account: '0x123',
      loginComplete: true,
      toggleLoginModal: jest.fn(),
      sessionSlug: 'edge-a',
      sessionConfig: { storageProfile: { backend: 'cloudflare' } },
      mode: 'session',
      sessionIdHex: `0x${'a'.repeat(32)}`,
    };

    const { rerender } = render(<DocumentLibraryPanel {...panelProps} />);
    await waitFor(() => {
      expect(mockListSessionStorageRefs).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionSlug: 'edge-a',
        }),
      );
    });

    rerender(<DocumentLibraryPanel {...panelProps} sessionSlug="edge-b" sessionIdHex={`0x${'b'.repeat(32)}`} />);
    await act(async () => {
      slowList.resolve([
        {
          storageRef: {
            backend: 'cloudflare',
            id: 'cf_stale_list',
            uri: '/storage/read?id=cf_stale_list',
            contentType: 'text/plain',
            resource: 'docsContext',
          },
          metadata: {
            size: 15,
            tags: [
              { name: 'CE-DocKind', value: 'file' },
              { name: 'CE-DocName', value: 'Stale list note' },
            ],
          },
        },
      ]);
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.queryByText('Stale list note')).not.toBeInTheDocument();
  });

  it('does not apply upload completions after unmount', async () => {
    const slowUpload = createDeferred<any>();
    mockUploadDocLibraryFile.mockReturnValueOnce(slowUpload.promise);
    const { unmount } = render(
      <DocumentLibraryPanel
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
        sessionSlug="edge"
        sessionConfig={TEST_SESSION_CONFIG}
        mode="session"
        sessionIdHex={`0x${'d'.repeat(32)}`}
      />,
    );

    const file = new File(['unmounted'], 'unmounted-upload.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_INPUT), {
      target: { files: [file] },
    });
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_BUTTON));

    await waitFor(() => {
      expect(mockUploadDocLibraryFile).toHaveBeenCalledWith(
        expect.objectContaining({
          file,
          sessionSlug: 'edge',
        }),
      );
    });

    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      unmount();
      slowUpload.resolve({
        txId: 'V'.repeat(43),
        tagMap: {
          'CE-DocStorage': 'arweave',
          'CE-DocKind': 'file',
          'CE-DocName': 'unmounted-upload.txt',
        },
        data: { size: 9, type: 'text/plain' },
      });

      await Promise.resolve();
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(getDocumentLibraryStateUpdateWarnings(consoleErrorSpy)).toEqual([]);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('ignores repeated file upload clicks while the first upload is pending', async () => {
    const slowUpload = createDeferred<any>();
    mockUploadDocLibraryFile.mockReturnValueOnce(slowUpload.promise);
    render(
      <DocumentLibraryPanel
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
        sessionSlug="edge"
        sessionConfig={TEST_SESSION_CONFIG}
        mode="session"
        sessionIdHex={`0x${'f'.repeat(32)}`}
      />,
    );

    const file = new File(['duplicate'], 'duplicate-upload.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_INPUT), {
      target: { files: [file] },
    });

    const uploadButton = screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_BUTTON);
    fireEvent.click(uploadButton);
    fireEvent.click(uploadButton);

    expect(mockUploadDocLibraryFile).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(uploadButton).toBeDisabled();
      expect(uploadButton).toHaveTextContent('Uploading');
    });

    await act(async () => {
      slowUpload.resolve({
        txId: 'F'.repeat(43),
        tagMap: {
          'CE-DocStorage': 'arweave',
          'CE-DocKind': 'file',
          'CE-DocName': 'duplicate-upload.txt',
        },
        data: { size: 9, type: 'text/plain' },
      });
      await slowUpload.promise;
      await Promise.resolve();
    });

    expect(mockUploadDocLibraryFile).toHaveBeenCalledTimes(1);
  });

  it('does not let an older file upload completion unlock a newer context upload', async () => {
    const oldUpload = createDeferred<any>();
    const newUpload = createDeferred<any>();
    mockUploadDocLibraryFile.mockReturnValueOnce(oldUpload.promise).mockReturnValueOnce(newUpload.promise);
    const panelProps = {
      provider: {},
      network: { id: 84532 },
      account: '0x123',
      loginComplete: true,
      toggleLoginModal: jest.fn(),
      sessionSlug: 'edge-a',
      sessionConfig: TEST_SESSION_CONFIG,
      mode: 'session',
      sessionIdHex: `0x${'a'.repeat(32)}`,
    };

    const { rerender } = render(<DocumentLibraryPanel {...panelProps} />);
    const fileInput = screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_INPUT);
    fireEvent.change(fileInput, {
      target: { files: [new File(['old'], 'old-context.txt', { type: 'text/plain' })] },
    });
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_BUTTON));

    await waitFor(() => {
      expect(mockUploadDocLibraryFile).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionSlug: 'edge-a',
        }),
      );
    });

    rerender(<DocumentLibraryPanel {...panelProps} sessionSlug="edge-b" sessionIdHex={`0x${'b'.repeat(32)}`} />);

    fireEvent.change(screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_INPUT), {
      target: { files: [new File(['new'], 'new-context.txt', { type: 'text/plain' })] },
    });
    const uploadButton = screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_BUTTON);
    fireEvent.click(uploadButton);

    await waitFor(() => {
      expect(mockUploadDocLibraryFile).toHaveBeenCalledTimes(2);
      expect(mockUploadDocLibraryFile).toHaveBeenLastCalledWith(
        expect.objectContaining({
          sessionSlug: 'edge-b',
        }),
      );
      expect(uploadButton).toBeDisabled();
      expect(uploadButton).toHaveTextContent('Uploading');
    });

    await act(async () => {
      oldUpload.resolve({
        txId: 'A'.repeat(43),
        tagMap: {
          'CE-DocStorage': 'arweave',
          'CE-DocKind': 'file',
          'CE-DocName': 'old-context.txt',
        },
        data: { size: 3, type: 'text/plain' },
      });
      await oldUpload.promise;
      await Promise.resolve();
    });

    expect(uploadButton).toBeDisabled();
    fireEvent.click(uploadButton);
    expect(mockUploadDocLibraryFile).toHaveBeenCalledTimes(2);

    await act(async () => {
      newUpload.resolve({
        txId: 'B'.repeat(43),
        tagMap: {
          'CE-DocStorage': 'arweave',
          'CE-DocKind': 'file',
          'CE-DocName': 'new-context.txt',
        },
        data: { size: 3, type: 'text/plain' },
      });
      await newUpload.promise;
      await Promise.resolve();
    });
  });

  it('ignores repeated URL upload clicks while the first upload is pending', async () => {
    const slowUpload = createDeferred<any>();
    mockUploadDocLibraryUrlRecord.mockReturnValueOnce(slowUpload.promise);
    render(
      <DocumentLibraryPanel
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
        sessionSlug="edge"
        sessionConfig={TEST_SESSION_CONFIG}
        mode="session"
        sessionIdHex={`0x${'a'.repeat(32)}`}
      />,
    );

    fireEvent.change(screen.getByTestId(E2E_TESTIDS.DOC_URL_INPUT), {
      target: { value: 'https://docs.example.test/duplicate' },
    });
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.DOC_URL_TITLE_INPUT), {
      target: { value: 'Duplicate link' },
    });

    const addButton = screen.getByTestId(E2E_TESTIDS.DOC_URL_ADD_BUTTON);
    fireEvent.click(addButton);
    fireEvent.click(addButton);

    expect(mockUploadDocLibraryUrlRecord).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(addButton).toBeDisabled();
      expect(addButton).toHaveTextContent('Adding');
    });

    await act(async () => {
      slowUpload.resolve({
        txId: 'U'.repeat(43),
        tagMap: {
          'CE-DocStorage': 'arweave',
          'CE-DocKind': 'link',
          'CE-DocName': 'Duplicate link',
        },
        data: { size: null, type: 'application/json' },
      });
      await slowUpload.promise;
      await Promise.resolve();
    });

    expect(mockUploadDocLibraryUrlRecord).toHaveBeenCalledTimes(1);
  });

  it('does not let an older URL upload completion unlock a newer context upload', async () => {
    const oldUpload = createDeferred<any>();
    const newUpload = createDeferred<any>();
    mockUploadDocLibraryUrlRecord.mockReturnValueOnce(oldUpload.promise).mockReturnValueOnce(newUpload.promise);
    const panelProps = {
      provider: {},
      network: { id: 84532 },
      account: '0x123',
      loginComplete: true,
      toggleLoginModal: jest.fn(),
      sessionSlug: 'edge-a',
      sessionConfig: TEST_SESSION_CONFIG,
      mode: 'session',
      sessionIdHex: `0x${'c'.repeat(32)}`,
    };

    const { rerender } = render(<DocumentLibraryPanel {...panelProps} />);
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.DOC_URL_INPUT), {
      target: { value: 'https://docs.example.test/old-context' },
    });
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.DOC_URL_ADD_BUTTON));

    await waitFor(() => {
      expect(mockUploadDocLibraryUrlRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionSlug: 'edge-a',
        }),
      );
    });

    rerender(<DocumentLibraryPanel {...panelProps} sessionSlug="edge-b" sessionIdHex={`0x${'d'.repeat(32)}`} />);

    fireEvent.change(screen.getByTestId(E2E_TESTIDS.DOC_URL_INPUT), {
      target: { value: 'https://docs.example.test/new-context' },
    });
    const addButton = screen.getByTestId(E2E_TESTIDS.DOC_URL_ADD_BUTTON);
    fireEvent.click(addButton);

    await waitFor(() => {
      expect(mockUploadDocLibraryUrlRecord).toHaveBeenCalledTimes(2);
      expect(mockUploadDocLibraryUrlRecord).toHaveBeenLastCalledWith(
        expect.objectContaining({
          sessionSlug: 'edge-b',
        }),
      );
      expect(addButton).toBeDisabled();
      expect(addButton).toHaveTextContent('Adding');
    });

    await act(async () => {
      oldUpload.resolve({
        txId: 'C'.repeat(43),
        tagMap: {
          'CE-DocStorage': 'arweave',
          'CE-DocKind': 'link',
          'CE-DocName': 'Old link',
        },
        data: { size: null, type: 'application/json' },
      });
      await oldUpload.promise;
      await Promise.resolve();
    });

    expect(addButton).toBeDisabled();
    fireEvent.click(addButton);
    expect(mockUploadDocLibraryUrlRecord).toHaveBeenCalledTimes(2);

    await act(async () => {
      newUpload.resolve({
        txId: 'D'.repeat(43),
        tagMap: {
          'CE-DocStorage': 'arweave',
          'CE-DocKind': 'link',
          'CE-DocName': 'New link',
        },
        data: { size: null, type: 'application/json' },
      });
      await newUpload.promise;
      await Promise.resolve();
    });
  });

  it('does not clear a newer selected file when an earlier upload completes', async () => {
    const slowUpload = createDeferred<any>();
    mockUploadDocLibraryFile.mockReturnValueOnce(slowUpload.promise);
    render(
      <DocumentLibraryPanel
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
        sessionSlug="edge"
        sessionConfig={TEST_SESSION_CONFIG}
        mode="session"
        sessionIdHex={`0x${'d'.repeat(32)}`}
      />,
    );

    const firstFile = new File(['first'], 'first-upload.txt', { type: 'text/plain' });
    const nextFile = new File(['next'], 'next-upload.txt', { type: 'text/plain' });
    const fileInput = screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_INPUT);
    fireEvent.change(fileInput, {
      target: { files: [firstFile] },
    });
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_BUTTON));

    await waitFor(() => {
      expect(mockUploadDocLibraryFile).toHaveBeenCalledWith(
        expect.objectContaining({
          file: firstFile,
        }),
      );
    });

    fireEvent.change(fileInput, {
      target: { files: [nextFile] },
    });

    await act(async () => {
      slowUpload.resolve({
        txId: 'N'.repeat(43),
        tagMap: {
          'CE-DocStorage': 'arweave',
          'CE-DocKind': 'file',
          'CE-DocName': 'first-upload.txt',
        },
        data: { size: 5, type: 'text/plain' },
      });
      await slowUpload.promise;
      await Promise.resolve();
    });

    expect(screen.getByTestId(E2E_TESTIDS.DOC_UPLOAD_FILE_BUTTON)).not.toBeDisabled();
  });

  it('does not clear newer URL fields when an earlier URL upload completes', async () => {
    const slowUpload = createDeferred<any>();
    mockUploadDocLibraryUrlRecord.mockReturnValueOnce(slowUpload.promise);
    render(
      <DocumentLibraryPanel
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
        sessionSlug="edge"
        sessionConfig={TEST_SESSION_CONFIG}
        mode="session"
        sessionIdHex={`0x${'e'.repeat(32)}`}
      />,
    );

    fireEvent.change(screen.getByTestId(E2E_TESTIDS.DOC_URL_INPUT), {
      target: { value: 'https://docs.example.test/first' },
    });
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.DOC_URL_TITLE_INPUT), {
      target: { value: 'First link' },
    });
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.DOC_URL_ADD_BUTTON));

    await waitFor(() => {
      expect(mockUploadDocLibraryUrlRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://docs.example.test/first',
          title: 'First link',
        }),
      );
    });

    fireEvent.change(screen.getByTestId(E2E_TESTIDS.DOC_URL_INPUT), {
      target: { value: 'https://docs.example.test/next' },
    });
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.DOC_URL_TITLE_INPUT), {
      target: { value: 'Next link' },
    });

    await act(async () => {
      slowUpload.resolve({
        txId: 'L'.repeat(43),
        tagMap: {
          'CE-DocStorage': 'arweave',
          'CE-DocKind': 'link',
          'CE-DocName': 'First link',
        },
        data: { size: null, type: 'application/json' },
      });
      await slowUpload.promise;
      await Promise.resolve();
    });

    expect(screen.getByTestId(E2E_TESTIDS.DOC_URL_INPUT)).toHaveValue('https://docs.example.test/next');
    expect(screen.getByTestId(E2E_TESTIDS.DOC_URL_TITLE_INPUT)).toHaveValue('Next link');
  });
});

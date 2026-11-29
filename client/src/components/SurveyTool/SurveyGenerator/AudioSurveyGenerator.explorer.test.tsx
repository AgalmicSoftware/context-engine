import { htmlFixture } from './AudioSurveyGenerator.dom.testUtils';
import { fixtureRecord, fixtureString, presentFixture } from '../../../utilities/web3/web3.testUtils';
import {
  React,
  act,
  AudioSurveyGenerator,
  E2E_TESTIDS,
  container,
  root,
  toggleCheckbox,
  renderSubject,
  makeSessionConfig,
  mockDocumentLibraryPanel,
  mockCorpusViewer,
  mockAudioInput,
  mockGetSessionConfigBySlug,
  setAudioInputValue,
  getMockCorpusViewerModuleLoadCount,
  setupAudioSurveyGeneratorTestLifecycle,
} from './AudioSurveyGenerator.testUtils';

describe('AudioSurveyGenerator explorer view and session selector', () => {
  setupAudioSurveyGeneratorTestLifecycle();

  it('routes voice input through the selected Context session and restores the global Worker on reset', async () => {
    const provider = {};
    const globalConfig = makeSessionConfig({ slug: 'edge', corsWorkerUrl: 'https://global.example' });
    const localConfig = makeSessionConfig({ slug: 'rxc', corsWorkerUrl: 'https://context.example' });
    mockGetSessionConfigBySlug.mockImplementation((slug) => (slug === 'rxc' ? localConfig : {}));
    const renderContext = (sessionOverrideSlug: string | null, sessionOverrideTouched: boolean) =>
      renderSubject(
        <AudioSurveyGenerator
          provider={provider}
          account="0x123"
          network={{ id: 11155420 }}
          activeSessionSlug="edge"
          sessionConfig={globalConfig}
          sessionOverrideSlug={sessionOverrideSlug}
          sessionOverrideTouched={sessionOverrideTouched}
          hideInternalSessionSelector
        />,
      );
    const expectVoiceSession = (slug: string, corsWorkerUrl: string | undefined) => {
      expect(mockAudioInput).toHaveBeenLastCalledWith(
        expect.objectContaining({
          sessionSlug: slug,
          sessionConfig: expect.objectContaining({ slug, ...(corsWorkerUrl ? { corsWorkerUrl } : {}) }),
          context: { account: '0x123', providerLike: provider, chainId: 11155420 },
        }),
      );
      expect(fixtureRecord(presentFixture(mockAudioInput.mock.calls.at(-1))[0].sessionConfig).corsWorkerUrl).toBe(
        corsWorkerUrl,
      );
    };

    await renderContext(null, false);
    expectVoiceSession('edge', 'https://global.example');
    setAudioInputValue('Keep this draft while switching sessions.');
    await renderContext('rxc', true);
    expectVoiceSession('rxc', 'https://context.example');
    expect(presentFixture(presentFixture(container).querySelector<HTMLTextAreaElement>('textarea')).value).toBe(
      'Keep this draft while switching sessions.',
    );
    await renderContext('no-worker', true);
    expectVoiceSession('no-worker', undefined);
    await renderContext(null, false);
    expectVoiceSession('edge', 'https://global.example');
  });

  it('updates voice input when the standalone session selector changes', async () => {
    mockGetSessionConfigBySlug.mockImplementation((slug) =>
      makeSessionConfig({
        slug: fixtureString(slug),
        corsWorkerUrl: `https://${slug}.example`,
      }),
    );
    await renderSubject(
      <AudioSurveyGenerator
        activeSessionSlug="edge"
        sessionConfig={makeSessionConfig({ slug: 'edge', corsWorkerUrl: 'https://edge.example' })}
      />,
    );
    toggleCheckbox(
      htmlFixture(
        presentFixture(presentFixture(container).querySelector('[data-testid="ce-database-session-selector-toggle"]')),
      ),
    );
    toggleCheckbox(
      htmlFixture(
        presentFixture(presentFixture(container).querySelector('[data-testid="ce-database-session-chip-rxc"]')),
      ),
    );
    expect(mockAudioInput).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sessionSlug: 'rxc',
        sessionConfig: expect.objectContaining({ slug: 'rxc', corsWorkerUrl: 'https://rxc.example' }),
      }),
    );
  });

  it('never loads the demo corpus module, in add or view mode', async () => {
    expect(getMockCorpusViewerModuleLoadCount()).toBe(0);

    await renderSubject(
      <AudioSurveyGenerator
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
      />,
    );

    expect(getMockCorpusViewerModuleLoadCount()).toBe(0);
    expect(mockCorpusViewer).not.toHaveBeenCalled();

    await renderSubject(
      <AudioSurveyGenerator
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
        activeSessionSlug="edge"
        sessionConfig={{
          slug: 'edge',
          sessionName: 'Edge Session',
          __registry: {
            sessionIdHex: `0x${'9'.repeat(32)}`,
          },
        }}
        explorerMode="view"
      />,
    );

    expect(getMockCorpusViewerModuleLoadCount()).toBe(0);
    expect(mockCorpusViewer).not.toHaveBeenCalled();
    expect(presentFixture(container).querySelector('[data-testid="mock-corpus-viewer"]')).toBeNull();
    expect(presentFixture(container).querySelector('[data-testid="mock-document-library-panel"]')).toBeTruthy();
  });

  it('does not render the removed open-full-page link in view mode', async () => {
    await renderSubject(
      <AudioSurveyGenerator
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
        activeSessionSlug="DEBATE"
        sessionConfig={makeSessionConfig({
          slug: 'DEBATE',
          sessionName: 'Debate Session',
          sessionId: '0xSessionToken',
          sessionIdHex: `0x${'1'.repeat(32)}`,
        })}
        explorerMode="view"
      />,
    );

    expect(presentFixture(container).textContent).not.toContain('Open full page');
    expect(
      Array.from(presentFixture(container).querySelectorAll('a')).some((node) => node.textContent === 'Open full page'),
    ).toBe(false);
  });

  it('shows the session doc library in explorer view mode, with no demo corpus switch', async () => {
    await renderSubject(
      <AudioSurveyGenerator
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
        activeSessionSlug="edge"
        sessionConfig={{
          slug: 'edge',
          sessionName: 'Edge Session',
          __registry: {
            sessionIdHex: `0x${'3'.repeat(32)}`,
          },
        }}
        explorerMode="view"
        // A Demo Mode setting passed by an older caller changes nothing.
        demoSurfaceMode
      />,
    );

    expect(presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_VIEW_PANEL}"]`)).toBeTruthy();
    expect(presentFixture(container).querySelector<HTMLInputElement>('input[type="checkbox"]')).toBeNull();
    expect(presentFixture(container).textContent).not.toContain('Demo corpus');
    expect(presentFixture(container).querySelector('[data-testid="mock-corpus-viewer"]')).toBeNull();
    expect(presentFixture(container).querySelector('[data-testid="mock-document-library-panel"]')).toBeTruthy();
    expect(mockDocumentLibraryPanel).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sessionSlug: 'edge',
        mode: 'session',
        compact: false,
        pageSize: 10,
        showUploadControls: false,
      }),
    );
  });

  it('shows an empty state instead of the doc library when explorer view mode has no resolved session docs context', async () => {
    await renderSubject(
      <AudioSurveyGenerator
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
        explorerMode="view"
      />,
    );

    expect(presentFixture(container).textContent).toContain(
      'Select a session with docs to view the session library here.',
    );
    expect(presentFixture(container).querySelector('[data-testid="mock-document-library-panel"]')).toBeNull();
  });

  it('keeps Tool Explorer view controls out of minified mode', () => {
    act(() => {
      presentFixture(root).render(
        <AudioSurveyGenerator
          provider={{}}
          network={{ id: 84532 }}
          account="0x123"
          loginComplete
          toggleLoginModal={jest.fn()}
          minified
          explorerMode="view"
        />,
      );
    });

    expect(presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_VIEW_PANEL}"]`)).toBeNull();
    expect(presentFixture(container).querySelector('[data-testid="mock-document-library-panel"]')).toBeNull();
  });

  it('keeps the standalone AudioSurveyGenerator session selector behind a gear toggle and can locally override/reset', () => {
    act(() => {
      presentFixture(root).render(
        <AudioSurveyGenerator
          provider={{}}
          network={{ id: 84532 }}
          account="0x123"
          loginComplete
          toggleLoginModal={jest.fn()}
          activeSessionSlug="edge"
          sessionConfig={{ slug: 'edge', sessionName: 'Edge Session' }}
        />,
      );
    });

    expect(presentFixture(container).querySelector('[data-testid="ce-database-session-selector"]')).toBeTruthy();
    expect(presentFixture(container).querySelector('[data-testid="ce-database-session-selector-toggle"]')).toBeTruthy();
    expect(presentFixture(container).querySelector('[data-testid="ce-database-session-selector-panel"]')).toBeNull();

    act(() => {
      presentFixture(
        presentFixture(container).querySelector('[data-testid="ce-database-session-selector-toggle"]'),
      ).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(presentFixture(container).querySelector('[data-testid="ce-database-session-selector-panel"]')).toBeTruthy();
    expect(presentFixture(container).querySelector('[data-testid="ce-database-session-chip-edge"]')).toHaveAttribute(
      'data-session-selected',
      'true',
    );

    act(() => {
      presentFixture(
        presentFixture(container).querySelector('[data-testid="ce-database-session-chip-rxc"]'),
      ).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(presentFixture(container).querySelector('[data-testid="ce-database-session-chip-rxc"]')).toHaveAttribute(
      'data-session-selected',
      'true',
    );
    expect(presentFixture(container).textContent).toContain('Using a local AudioSurveyGenerator override.');

    act(() => {
      const resetButton = Array.from(presentFixture(container).querySelectorAll<HTMLButtonElement>('button')).find(
        (node) => presentFixture(node.textContent).includes('Use global default'),
      );
      presentFixture(resetButton).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(presentFixture(container).querySelector('[data-testid="ce-database-session-chip-edge"]')).toHaveAttribute(
      'data-session-selected',
      'true',
    );
    expect(presentFixture(container).textContent).toContain('Using the global primary session by default.');
  });

  it('suppresses the internal selector when a parent controls the session override and uses that session in view mode', async () => {
    await renderSubject(
      <AudioSurveyGenerator
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
        activeSessionSlug="edge"
        sessionConfig={makeSessionConfig({
          slug: 'edge',
          sessionName: 'Edge Session',
          sessionIdHex: `0x${'2'.repeat(32)}`,
        })}
        explorerMode="view"
        sessionOverrideSlug="rxc"
        sessionOverrideTouched={true}
        hideInternalSessionSelector
      />,
    );

    expect(presentFixture(container).querySelector('[data-testid="ce-database-session-selector"]')).toBeNull();
    expect(presentFixture(container).querySelector('[data-testid="mock-document-library-panel"]')).toBeTruthy();
    expect(mockDocumentLibraryPanel).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sessionSlug: 'rxc',
        mode: 'session',
        sessionIdHex: `0x${'3'.repeat(32)}`,
        showUploadControls: false,
      }),
    );
  });
});

import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import fs from 'fs';
import path from 'path';
import { TestMemoryRouter as MemoryRouter } from 'testUtils/TestMemoryRouter';
import { normalizeScssContract } from 'testUtils/scssContractAssertions';

import agentVillageBadge from '../../assets/img/about/agent-village-badge.jpg';
import AboutPage, { getAboutDemoSessionPath } from './AboutPage';
import { ABOUT_DEMO_SESSION_SLUG, PRACTICE_ENTRIES } from './AboutPageContent';
import { KNOWN_SESSIONS } from '../../utilities/session/knownSessionsFile';

const mutableEnv = process.env as Record<string, string | undefined>;
const ORIGINAL_PUBLIC_URL = process.env.PUBLIC_URL;
const ABOUT_DEMO_VIDEO_MEDIA_URL = '/about-demo.mp4';

beforeEach(() => {
  if (typeof ORIGINAL_PUBLIC_URL === 'undefined') {
    delete mutableEnv.PUBLIC_URL;
  } else {
    mutableEnv.PUBLIC_URL = ORIGINAL_PUBLIC_URL;
  }
  window.localStorage.clear();
});

const renderAboutPage = () =>
  render(
    <MemoryRouter>
      <AboutPage />
    </MemoryRouter>,
  );

describe('AboutPage', () => {
  it('only offers Uses for medium layouts with categories below the initial viewport', () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    const rect = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ bottom: 900 } as DOMRect);
    const resize = (width: number, height: number) =>
      act(() => {
        window.innerWidth = width;
        window.innerHeight = height;
        window.dispatchEvent(new Event('resize'));
      });
    try {
      window.innerWidth = 754;
      window.innerHeight = 803;
      renderAboutPage();
      const categories = screen.getByTestId('ce-about-use-cases');
      const scrollIntoView = jest.fn();
      categories.scrollIntoView = scrollIntoView;
      fireEvent.click(screen.getByRole('button', { name: /^Uses$/ }));
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
      resize(754, 1000);
      expect(screen.queryByRole('button', { name: /^Uses$/ })).not.toBeInTheDocument();
      resize(474, 803);
      expect(screen.queryByRole('button', { name: /^Uses$/ })).not.toBeInTheDocument();
      resize(1280, 803);
      expect(screen.queryByRole('button', { name: /^Uses$/ })).not.toBeInTheDocument();
      resize(754, 803);
      expect(screen.getByRole('button', { name: /^Uses$/ })).toBeVisible();
    } finally {
      rect.mockRestore();
      window.innerWidth = originalWidth;
      window.innerHeight = originalHeight;
    }
  });
  it('briefly reveals title-link labels on hover, keyboard focus, and press', () => {
    jest.useFakeTimers();
    try {
      const { unmount } = renderAboutPage();
      const github = screen.getByTestId('ce-about-link-github');
      const mail = screen.getByTestId('ce-about-link-email');
      const whitepaper = screen.getByTestId('ce-about-link-whitepaper');
      fireEvent.mouseEnter(github);
      expect(github).toHaveAttribute('data-label-visible', 'true');
      act(() => jest.advanceTimersByTime(600));
      fireEvent.focus(mail);
      expect(github).toHaveAttribute('data-label-visible', 'false');
      expect(mail).toHaveAttribute('data-label-visible', 'true');
      act(() => jest.advanceTimersByTime(600));
      expect(mail).toHaveAttribute('data-label-visible', 'true');
      fireEvent.pointerDown(whitepaper, { pointerType: 'touch' });
      expect(mail).toHaveAttribute('data-label-visible', 'false');
      expect(whitepaper).toHaveAttribute('data-label-visible', 'true');
      act(() => jest.advanceTimersByTime(1000));
      expect(whitepaper).toHaveAttribute('data-label-visible', 'false');
      fireEvent.mouseEnter(github);
      unmount();
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('renders the hero with the expected primary and external links', () => {
    renderAboutPage();

    const hero = screen.getByTestId('ce-about-hero');
    const demoLink = within(hero).getByRole('link', { name: /^Demo$/i });
    const newSessionLink = within(hero).getByRole('link', { name: /New Session/i });
    const desktopDemoVideo = within(hero).getByTestId('ce-about-demo-video-desktop');
    const mobileDemoVideo = within(hero).getByTestId('ce-about-demo-video-mobile');
    const mobileVideoPlayer = within(hero).getByTestId('ce-about-demo-video-player');

    expect(hero).toBeInTheDocument();
    expect(
      within(hero).getByText(
        'An open toolkit for deliberation, decision-making, and negotiation (for humans and AI agents)',
      ),
    ).toBeVisible();
    expect(demoLink).toHaveAttribute('href', getAboutDemoSessionPath());
    expect(newSessionLink).toHaveAttribute('href', '/new');
    expect(within(hero).getByTestId('ce-about-link-whitepaper')).toBeVisible();
    expect(within(hero).getByTestId('ce-about-link-whitepaper')).toHaveAttribute(
      'href',
      'https://github.com/AgalmicSoftware/context-engine/blob/main/whitepaper/whitepaper.md',
    );
    const titleRow = within(screen.getByTestId('ce-about-title-row'));
    expect(titleRow.getByRole('link', { name: 'Whitepaper' })).toBeVisible();
    expect(titleRow.getByRole('link', { name: 'Email Context Engine' })).toBeVisible();
    expect(titleRow.getByRole('link', { name: /GitHub/ })).toBeVisible();
    expect(within(hero).queryByText(/^Email$/)).not.toBeInTheDocument();
    expect(within(hero).queryByRole('link', { name: /^Posts$/i })).not.toBeInTheDocument();
    expect(within(hero).queryByTestId('ce-about-link-posts')).not.toBeInTheDocument();
    expect(within(hero).getByLabelText(/view context engine on github/i)).toBeVisible();
    expect(within(hero).getByTestId('ce-about-link-github')).toHaveAttribute(
      'href',
      'https://github.com/AgalmicSoftware/context-engine',
    );
    expect(within(hero).queryByTestId('ce-about-link-contributing')).not.toBeInTheDocument();
    expect(within(hero).queryByTestId('ce-about-link-license')).not.toBeInTheDocument();
    expect(within(hero).queryByTestId('ce-about-link-slides')).not.toBeInTheDocument();
    expect(within(hero).getByRole('link', { name: /Email/i })).toHaveAttribute(
      'href',
      'mailto:contextengine@protonmail.com',
    );
    expect(desktopDemoVideo.tagName.toLowerCase()).toBe('video');
    expect(desktopDemoVideo).toHaveAttribute('controls');
    expect(desktopDemoVideo).toHaveAttribute('playsinline');
    expect(desktopDemoVideo).toHaveAttribute('preload', 'metadata');
    expect(desktopDemoVideo).toHaveAttribute('src', ABOUT_DEMO_VIDEO_MEDIA_URL);
    expect(desktopDemoVideo).toHaveAccessibleName('Context Engine demo video player');
    expect(mobileDemoVideo).toBeInTheDocument();
    expect(mobileVideoPlayer.tagName.toLowerCase()).toBe('video');
    expect(mobileVideoPlayer).toHaveAttribute('controls');
    expect(mobileVideoPlayer).toHaveAttribute('playsinline');
    expect(mobileVideoPlayer).toHaveAttribute('preload', 'none');
    expect(mobileVideoPlayer).not.toHaveAttribute('poster');
    expect(mobileVideoPlayer).toHaveAttribute('src', ABOUT_DEMO_VIDEO_MEDIA_URL);
    expect(hero.querySelectorAll('iframe')).toHaveLength(0);
    expect(hero.querySelectorAll('[src*="drive.google.com"]')).toHaveLength(0);
    expect(within(hero).getByRole('button', { name: /play context engine demo video/i })).toBeInTheDocument();
    expect(within(hero).queryByTestId('ce-about-demo-video-open')).not.toBeInTheDocument();
  });

  it('starts the mobile demo video inline without opening a modal', async () => {
    const loadMock = jest.spyOn(window.HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    const playMock = jest.spyOn(window.HTMLMediaElement.prototype, 'play').mockResolvedValue();

    try {
      renderAboutPage();

      const hero = screen.getByTestId('ce-about-hero');
      const videoPlayer = within(hero).getByTestId('ce-about-demo-video-player');
      const inlinePlayButton = within(hero).getByRole('button', { name: /play context engine demo video/i });

      expect(videoPlayer.tagName.toLowerCase()).toBe('video');
      expect(videoPlayer).toHaveAttribute('controls');
      expect(videoPlayer).toHaveAttribute('playsinline');
      expect(videoPlayer).toHaveAttribute('preload', 'none');
      expect(videoPlayer).not.toHaveAttribute('poster');
      expect(videoPlayer).toHaveAttribute('src', ABOUT_DEMO_VIDEO_MEDIA_URL);
      expect(inlinePlayButton).toBeVisible();
      expect(within(hero).queryByTestId('ce-about-demo-video-drive-link')).not.toBeInTheDocument();
      expect(within(hero).queryByRole('link', { name: /google drive/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      fireEvent.click(inlinePlayButton);

      await waitFor(() => {
        expect(loadMock).toHaveBeenCalledTimes(1);
        expect(playMock).toHaveBeenCalledTimes(1);
      });
      await waitFor(() => {
        expect(within(hero).queryByRole('button', { name: /play context engine demo video/i })).not.toBeInTheDocument();
      });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    } finally {
      playMock.mockRestore();
      loadMock.mockRestore();
    }
  });

  it('uses the first concrete list-scoped session for the demo CTA when list scope is active', () => {
    window.localStorage.setItem('ce:selectedSessionScope', 'list');
    window.localStorage.setItem('ce:selectedSessionSlugs', JSON.stringify(['general', 'edge', 'rxc']));

    renderAboutPage();

    expect(screen.getByRole('link', { name: /^Demo$/i })).toHaveAttribute('href', '/session/edge');
  });

  it('prepends PUBLIC_URL to the new-session CTA for subpath deployments', () => {
    mutableEnv.PUBLIC_URL = '/ce/';

    renderAboutPage();

    expect(screen.getByRole('link', { name: /New Session/i })).toHaveAttribute('href', '/ce/new');
  });

  it('shows a use case\u2019s loop only once it is opened, silent and looping, and still for reduced motion', () => {
    renderAboutPage();
    // Nothing is fetched for a loop until a person opens its use case.
    expect(screen.queryByTestId('ce-about-use-case-loop')).toBeNull();

    fireEvent.click(screen.getByTestId('ce-about-usecase-cities'));
    const loop = screen.getByTestId('ce-about-use-case-loop') as HTMLVideoElement;
    expect(loop).toHaveAttribute('src', '/about/use-cases/cities-720p.mp4');
    expect(loop).toHaveAttribute('poster', '/about/use-cases/cities-poster.jpg');
    expect(loop.muted).toBe(true);
    expect(loop.loop).toBe(true);
    expect(loop.autoplay).toBe(true);
    expect(loop).not.toHaveAttribute('controls');

    // The words come first in the page, so a screen reader reads them before the caption.
    const words = screen.getByRole('article').querySelector('[class*="useCaseDetailText"]') as HTMLElement;
    expect(words.compareDocumentPosition(loop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // A loop that can't be loaded leaves no empty frame; the next use case still gets its own.
    fireEvent.error(loop);
    expect(screen.queryByTestId('ce-about-use-case-loop')).toBeNull();

    // No button carries an asterisk and no footnote sits under the buttons.
    expect(screen.getByTestId('ce-about-usecase-corporate')).toHaveTextContent(/^For Companies$/);
    expect(screen.getByTestId('ce-about-usecase-digital-groups')).toHaveTextContent(/^For Groups$/);
    expect(screen.queryByText(/Animations marked/)).toBeNull();
    // A loop that shows built features has no note, and none says "illustration".
    expect(screen.queryByText('This animation shows future features.')).toBeNull();
    expect(screen.queryByText(/An illustration, not a real deployment/)).toBeNull();

    // Every use case has its own files.
    fireEvent.click(screen.getByTestId('ce-about-usecase-corporate'));
    expect(screen.getByTestId('ce-about-use-case-loop')).toHaveAttribute('src', '/about/use-cases/corporate-720p.mp4');
    // Companies and Groups say, above the video, that it shows future features.
    const notice = screen.getByText('This animation shows future features.');
    expect(
      notice.compareDocumentPosition(screen.getByTestId('ce-about-use-case-loop')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(screen.getByTestId('ce-about-usecase-digital-groups'));
    expect(screen.getByText('This animation shows future features.')).toBeInTheDocument();

    const matchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('reduce'),
    })) as unknown as typeof window.matchMedia;
    try {
      fireEvent.click(screen.getByTestId('ce-about-usecase-conferences'));
      const still = screen.getByTestId('ce-about-use-case-loop') as HTMLVideoElement;
      expect(still.autoplay).toBe(false);
      expect(still).toHaveAttribute('controls');
      expect(still).toHaveAttribute('preload', 'none');
    } finally {
      window.matchMedia = matchMedia;
    }
  });

  it('shows one use-case detail panel at a time', () => {
    renderAboutPage();

    expect(screen.queryByText(/durable public map/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ce-about-usecase-ai-discourse'));

    expect(within(screen.getByRole('article')).getByText(/^for ai discourse$/i)).toBeInTheDocument();
    expect(screen.getByText(/low-dimensional debate/i)).toBeInTheDocument();
    expect(screen.getByText(/durable public map/i)).toBeInTheDocument();
    expect(
      screen.getByText(/public ai discourse gets flattened into slogans like "accelerate" vs\. "pause,"/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/create a structured public map of ai questions, preferences, and predictions in durable form/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/how ce helps/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('ce-about-usecase-ai-discourse')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByTestId('ce-about-usecase-corporate'));

    expect(screen.queryByText(/durable public map/i)).not.toBeInTheDocument();
    expect(within(screen.getByRole('article')).getByText(/^for companies$/i)).toBeInTheDocument();
    expect(
      screen.getByText(/record predictions, assumptions, and confidence before outcomes are known/i),
    ).toBeInTheDocument();
    expect(screen.getByTestId('ce-about-usecase-corporate')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('ce-about-usecase-ai-discourse')).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByTestId('ce-about-usecase-cities'));

    expect(
      screen.getByText(/gather input that is more nuanced than a poll and more durable than a hearing/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ce-about-usecase-conferences'));

    expect(
      screen.getByText(/leave with a durable map of consensus, subgroup differences, and unresolved questions/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ce-about-usecase-digital-groups'));

    expect(
      screen.getByText(
        /keep community data attributable, licensable, and revocable\. training representative ai models from it is planned\./i,
      ),
    ).toBeInTheDocument();
  });

  it('scrolls the selected use-case detail into view on compact screens', async () => {
    const originalInnerWidth = window.innerWidth;
    const originalRequestAnimationFrame = window.requestAnimationFrame;
    const originalCancelAnimationFrame = window.cancelAnimationFrame;
    const originalScrollIntoView = window.HTMLElement.prototype.scrollIntoView;
    const scrollIntoViewMock = jest.fn();

    try {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value: 480,
      });
      window.requestAnimationFrame = (callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      };
      window.cancelAnimationFrame = jest.fn();
      Object.defineProperty(window.HTMLElement.prototype, 'scrollIntoView', {
        configurable: true,
        value: scrollIntoViewMock,
      });

      renderAboutPage();

      fireEvent.click(screen.getByTestId('ce-about-usecase-cities'));

      await waitFor(() => {
        expect(scrollIntoViewMock).toHaveBeenCalledWith({
          behavior: 'smooth',
          block: 'start',
        });
      });
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value: originalInnerWidth,
      });
      window.requestAnimationFrame = originalRequestAnimationFrame;
      window.cancelAnimationFrame = originalCancelAnimationFrame;
      if (typeof originalScrollIntoView === 'function') {
        Object.defineProperty(window.HTMLElement.prototype, 'scrollIntoView', {
          configurable: true,
          value: originalScrollIntoView,
        });
      } else {
        delete (window.HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
      }
    }
  });

  it('renders the live roadmap foundations and specific planned capabilities', () => {
    renderAboutPage();
    const roadmapToggle = screen.getByRole('button', { name: /roadmap/i });
    expect(roadmapToggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(roadmapToggle);
    expect(roadmapToggle).toHaveAttribute('aria-expanded', 'true');
    const foundations = screen.getByRole('heading', { name: 'Current Foundations' }).closest('li')!;
    expect(within(foundations).getAllByText('Complete:')).toHaveLength(11);
    expect(within(foundations).getByText(/quadratic allocation/)).toBeVisible();
    expect(within(foundations).getByText(/Use Worker Groups or Soulbound Token groups/)).toBeVisible();
    expect(within(foundations).getByText(/Persist responses and documents in Cloudflare or on Arweave/)).toBeVisible();
    expect(screen.getAllByText('Planned:')).toHaveLength(9);
    // Work that has shipped in part carries its own marker.
    expect(screen.getAllByText('In progress:')).toHaveLength(5);
    expect(screen.getByText(/Agent-first UX so people can point an assistant/).closest('li')?.className).toContain(
      'roadmapChecklistItemInProgress',
    );
    expect(screen.getByText(/unlinkable per-response and per-SBT accounts, ZK\/FHE aggregation/)).toBeVisible();
    expect(screen.getByText(/affiliation proofs, encrypted claims, and conditional timelocks/)).toBeVisible();
    expect(screen.getByText(/Turnkey deployment bundles for Arweave, Lit, EVM gas, and AI API access/)).toBeVisible();
    expect(screen.getByText(/Group prompting and backcasting from result clusters/)).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Interfaces and Inputs' })).toBeVisible();
    fireEvent.keyDown(roadmapToggle, { key: 'Enter' });
    expect(screen.queryByRole('heading', { name: 'Current Foundations' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /functionality/i }));
    const groupsLink = screen.getByRole('link', { name: 'Soulbound Token groups' });
    expect(groupsLink).toHaveAttribute('href', '/groups');
    expect(groupsLink.parentElement).toHaveTextContent(
      'Uses Worker Groups on the Cloudflare Worker, or on-chain Soulbound Token groups, for gated participation and ' +
        'gated content. Soulbound Token groups can also unlock sponsored resources like RPC, AI,',
    );
    expect(
      screen.getByText(/Worker encryption on the Cloudflare Worker, or with Lit in on-chain sessions/),
    ).toBeVisible();
    expect(screen.getByText(/Stores responses and documents in Cloudflare or on Arweave/)).toBeVisible();
  });

  it('links related research and documented uses and includes the media entry', () => {
    renderAboutPage();
    fireEvent.click(screen.getByRole('button', { name: 'Related Work' }));
    fireEvent.click(screen.getByRole('button', { name: 'Recognition' }));
    const related = within(screen.getByTestId('ce-about-related-work'));
    expect(related.getByRole('link', { name: 'AI Opinions Benchmark' })).toHaveAttribute('href', '/benchmarks');
    expect(related.getByRole('link', { name: 'The Agent Mirror Test' })).toHaveAttribute(
      'href',
      '/posts/agent-village-wrapped-2026',
    );
    expect(related.getByRole('heading', { name: 'Ladders Made of Numbers' })).toBeVisible();
    expect(related.getByRole('link', { name: 'CommonGround Predict' })).toHaveAttribute(
      'href',
      'https://app.primeintellect.ai/dashboard/environments/charliethompson/commonground-predict',
    );
    expect(related.getByRole('link', { name: 'CommonGround Elicit' })).toHaveAttribute(
      'href',
      'https://app.primeintellect.ai/dashboard/environments/charliethompson/commonground-elicit',
    );
    const practice = within(screen.getByTestId('ce-about-used-by'));
    expect(PRACTICE_ENTRIES.find((entry) => entry.id === 'agent-village')?.image).toBe(agentVillageBadge);
    expect(fs.statSync(path.join(__dirname, '../../assets/img/about/agent-village-badge.jpg')).size).toBeLessThan(
      16_384,
    );
    expect(practice.getByRole('link', { name: 'Reverse Alignment salon · RadicalxChange 2026' })).toHaveAttribute(
      'href',
      'https://www.radicalxchange.org/updates/blog/a-call-for-civic-tech-stewards/',
    );
    expect(practice.getByText(/RadicalxChange hosted its second Reverse Alignment salon/)).toBeVisible();
    expect(practice.getByRole('heading', { name: 'Cosmos × FIRE grants' })).toBeVisible();
    expect(practice.getByRole('link', { name: 'Cosmos' })).toHaveAttribute(
      'href',
      'https://blog.cosmos-institute.org/p/announcing-80-new-cosmos-grantees',
    );
    expect(practice.getByText(/Context Engine was selected for a Cosmos × FIRE/)).toBeVisible();
    const fireProgram = practice.getByRole('link', { name: 'FIRE' });
    expect(fireProgram).toHaveAttribute(
      'href',
      'https://www.fire.org/news/fire-and-cosmos-institute-launch-1-million-grant-program-ai-advances-truth-seeking',
    );
    expect(fireProgram).toHaveAttribute('target', '_blank');
    expect(fireProgram).toHaveAttribute('rel', 'noopener noreferrer');
    expect(practice.getByRole('link', { name: 'Foresight Institute grant · 2026' })).toHaveAttribute(
      'href',
      'https://foresight.org/grants/ai-science-safety-nodes-rfp/',
    );
    expect(practice.getByText(/Context Engine received a grant through Foresight Institute/)).toBeVisible();
    expect(practice.getByRole('link', { name: 'Agent Village 2026' })).toHaveAttribute(
      'href',
      '/posts/agent-village-wrapped-2026',
    );
    expect(practice.getByRole('link', { name: 'EDDY 2026 demo' })).toHaveAttribute(
      'href',
      'https://www.eddy-network.eu/in-person-events/eddy-2026-vienna/program',
    );
    expect(practice.getByRole('link', { name: /d\/acc residency/ })).toHaveAttribute(
      'href',
      'https://www.edgecity.live/blog/the-d-acc-residency-at-edge-city-patagonia-2025',
    );
    expect(
      practice.getByText(
        'Context Engine was advanced and tested during Edge City’s d/acc residency in Patagonia, sponsored by Protocol Labs.',
      ),
    ).toBeVisible();
    const artwork = practice.getAllByRole('presentation', { hidden: true });
    expect(artwork).toHaveLength(7);
    expect(artwork[0].parentElement).toHaveClass('practiceWordmarkDark');
    artwork.forEach((img) => fireEvent.error(img));
    expect(practice.queryAllByRole('presentation', { hidden: true })).toHaveLength(0);
    expect(practice.getAllByRole('link')).toHaveLength(7);
    expect(screen.queryByRole('heading', { name: /^Media$/ })).not.toBeInTheDocument();
  });

  it('expands the new sections independently with mouse and keyboard controls', () => {
    renderAboutPage();
    const related = screen.getByRole('button', { name: 'Related Work' });
    const practice = screen.getByRole('button', { name: 'Recognition' });
    expect(related).toHaveAttribute('aria-expanded', 'false');
    expect(practice).toHaveAttribute('aria-expanded', 'false');
    const preview = screen.getByTestId('ce-about-related-summary');
    ['benchmark', 'eval', 'media'].forEach((category) => expect(within(preview).getByText(category)).toBeVisible());
    expect(screen.getByTestId('ce-about-practice-summary')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'AI Opinions Benchmark' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Cosmos × FIRE grants' })).not.toBeInTheDocument();

    fireEvent.click(related);
    expect(related).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByTestId('ce-about-related-summary')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'AI Opinions Benchmark' })).toBeVisible();
    expect(practice).toHaveAttribute('aria-expanded', 'false');
    fireEvent.keyDown(practice, { key: 'Enter' });
    expect(practice).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByTestId('ce-about-practice-summary')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Cosmos × FIRE grants' })).toBeVisible();
    fireEvent.keyDown(related, { key: ' ' });
    expect(related).toHaveAttribute('aria-expanded', 'false');
    expect(practice).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(practice);
    expect(screen.queryByRole('heading', { name: 'Cosmos × FIRE grants' })).not.toBeInTheDocument();
  });

  it('keeps the recognition section visible', () => {
    renderAboutPage();

    const recognitionSection = screen.getByTestId('ce-about-in-practice');
    const recognitionToggle = within(recognitionSection).getByRole('button', { name: /^recognition$/i });

    expect(recognitionSection).toBeInTheDocument();
    expect(recognitionToggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(recognitionSection).getByTestId('ce-about-practice-summary')).toBeInTheDocument();
    fireEvent.click(recognitionToggle);
    expect(recognitionToggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(recognitionSection).getByRole('heading', { name: 'Recognized & Used By' })).toBeVisible();
    expect(within(recognitionSection).getByRole('heading', { name: 'Acknowledgements' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Acknowledgements' })).not.toBeInTheDocument();
    expect(screen.getByTestId('ce-about-recognition-radicalxchange')).toBeInTheDocument();
    expect(screen.queryByText(/No recognized individuals yet/i)).not.toBeInTheDocument();

    fireEvent.click(recognitionToggle);

    expect(recognitionToggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(recognitionSection).getByTestId('ce-about-practice-summary')).toBeInTheDocument();
    expect(screen.queryByTestId('ce-about-recognition-radicalxchange')).not.toBeInTheDocument();
  });

  it('links to the privacy policy from the storage information', () => {
    mutableEnv.PUBLIC_URL = '/ce-base';
    renderAboutPage();
    fireEvent.click(screen.getByRole('button', { name: 'Functionality' }));
    const privacy = screen.getByRole('link', { name: 'Privacy' });
    expect(privacy).toHaveAttribute('href', '/ce-base/privacy/');
    expect(privacy).toHaveAttribute('target', '_blank');
    expect(privacy).toHaveAttribute('rel', 'noopener noreferrer');
    expect(privacy.closest('li')).toHaveTextContent('Storage:');
  });

  it('keeps every collapsible section header frameless', () => {
    renderAboutPage();

    ['Functionality', 'Roadmap', 'Related Work', 'Recognition'].forEach((name) => {
      expect(screen.getByRole('button', { name })).toHaveAttribute('data-ce-control-appearance', 'frameless');
    });
  });

  it('opens the listed demo session when list scope has no concrete session slug', () => {
    expect(
      getAboutDemoSessionPath({
        selectedSessionScope: 'list',
        selectedSessionSlugs: ['general'],
      } as any),
    ).toBe('/session/rxc-ra-2');
  });

  it('opens a demo session the site can open from a normal link', () => {
    expect(KNOWN_SESSIONS[ABOUT_DEMO_SESSION_SLUG]).toBeDefined();
  });

  it.each([
    ['ethereum', /^Ethereum is an open, decentralized network/, /^Context Engine uses Ethereum-compatible accounts/],
    ['radicalxchange', /^RadicalxChange is a movement/, /^Context Engine draws on these ideas/],
    ['pol-is', /^Pol.is is an open-source tool/, /^Context Engine builds on this approach/],
    [
      'collective-intelligence-project',
      /^The Collective Intelligence Project studies/,
      /^Context Engine shares this focus/,
    ],
    ['edge-city', /^Edge City brings people together/, /^Context Engine was advanced and tested/],
  ])(
    'introduces %s before explaining its connection to Context Engine',
    async (slug: string, introduction: RegExp, relationship: RegExp) => {
      renderAboutPage();
      fireEvent.click(screen.getByRole('button', { name: 'Recognition' }));
      fireEvent.click(screen.getByTestId(`ce-about-recognition-${slug}`));
      const dialog = screen.getByRole('dialog');
      const first = within(dialog).getByText(introduction);
      const second = within(dialog).getByText(relationship);
      expect(first.tagName).toBe('P');
      expect(second.tagName).toBe('P');
      expect(first.nextElementSibling).toBe(second);
      if (slug === 'edge-city') {
        expect(first).toHaveTextContent('pop-up communities');
        expect(second).toHaveTextContent('(Sponsored by Protocol Labs).');
        expect(second).not.toHaveTextContent('Feedback');
        expect(within(dialog).getByRole('link', { name: 'Residency blog post' })).toHaveAttribute(
          'href',
          'https://www.edgecity.live/blog/the-d-acc-residency-at-edge-city-patagonia-2025',
        );
      }
      fireEvent.click(within(dialog).getByRole('button', { name: /close acknowledgement details/i }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    },
  );

  it('uses large muted OnePageSession-style section headings on the about page', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'AboutPage.module.scss'), 'utf8');
    const normalizedScss = normalizeScssContract(scss);

    expect(scss).toMatch(
      /\.sectionTitle\s*{[\s\S]*?font-family:\s*var\(--ce-font-body\);[\s\S]*?font-size:\s*clamp\(1\.6rem,\s*4vw,\s*2\.1rem\);[\s\S]*?color:\s*var\(--ce-panel-text-muted\);/,
    );
    expect(scss).not.toMatch(/&:hover\s+\.sectionTitle\s*{[\s\S]*?#4dffa4;/);
    expect(scss).toMatch(
      /\.useCaseLabel\s*{[\s\S]*?font-family:\s*var\(--ce-font-body\);[\s\S]*?color:\s*var\(--ce-control-text\);/,
    );
    expect(scss).toMatch(
      /\.featureLabel\s*{[\s\S]*?font-size:\s*clamp\(1\.08rem,\s*1\.6vw,\s*1\.22rem\);[\s\S]*?font-weight:\s*700;/,
    );
    expect(scss).toMatch(
      /\.featureItem\s*{[\s\S]*?border-radius:\s*var\(--ce-radius-16\);[\s\S]*?background:\s*\$card-bg;/,
    );
    expect(scss).toMatch(
      /\.roadmapChecklistItem\s*{[\s\S]*?grid-template-columns:\s*auto minmax\(0,\s*1fr\);[\s\S]*?font-size:\s*0\.98rem;/,
    );
    expect(normalizedScss).toMatch(
      /\.roadmapCheck\s*{[\s\S]*?border-radius:\s*var\(--ce-radius-pill\);[\s\S]*?content:\s*'\\2713';/,
    );
    expect(scss).toMatch(/\.roadmapChecklistItemPlanned\s*{[\s\S]*?color:\s*var\(--ce-panel-text-muted\);/);
    expect(scss).toMatch(/\.roadmapChecklistItemPlanned\s+\.roadmapCheck\s*{[\s\S]*?background:\s*transparent;/);
    expect(scss).toMatch(/\.heroPrimaryButton\s*{[\s\S]*?font-size:\s*1\.14rem;[\s\S]*?font-weight:\s*700;/);
  });

  it('separates the About hero from the navbar at desktop and mobile widths', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'AboutPage.module.scss'), 'utf8');

    expect(scss).toMatch(/\.aboutPageContainer\s*{[\s\S]*?padding:\s*16px 20px 56px;/);
    expect(scss).toMatch(
      /@media \(max-width:\s*640px\)\s*{[\s\S]*?\.aboutPageContainer\s*{[\s\S]*?padding:\s*16px 14px 40px;/,
    );
  });

  it('uses bundled Tahoma and distinct Windows 95 controls only for the desktop-window profile', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'AboutPage.module.scss'), 'utf8');

    expect(scss).toContain('@container ce-theme style(--ce-layout-profile: desktop-window)');
    expect(scss).toMatch(
      /@container ce-theme style\(--ce-layout-profile:\s*desktop-window\)\s*{[\s\S]*?\.aboutPageContainer\s*{[\s\S]*?font-family:\s*var\(--ce-font-body\);/,
    );
    expect(scss).toMatch(
      /@container ce-theme style\(--ce-layout-profile:\s*desktop-window\)\s*{[\s\S]*?\.recognitionModalTitle\s*{[\s\S]*?color:\s*var\(--ce-titlebar-text\);/,
    );
    expect(scss).toMatch(
      /@container ce-theme style\(--ce-layout-profile:\s*desktop-window\)\s*{[\s\S]*?\.heroPrimaryButton,\s*\.titleRepoLink\s*{[\s\S]*?border:\s*2px solid;[\s\S]*?box-shadow:\s*var\(--ce-shadow-raised\);[\s\S]*?font-family:\s*var\(--ce-font-body\);/,
    );
    expect(scss).toMatch(/\.heroPrimaryButton\s*{[\s\S]*?min-width:\s*148px;[\s\S]*?min-height:\s*48px;/);
    expect(scss).toMatch(
      /\.titleRepoLink\s*{[\s\S]*?width:\s*64px;[\s\S]*?height:\s*44px;[\s\S]*?background:\s*var\(--ce-control-face\);/,
    );
    expect(scss).toMatch(
      /\.heroPrimaryButton:active,[\s\S]*?\.titleRepoLink:active\s*{[\s\S]*?box-shadow:\s*var\(--ce-shadow-pressed\);/,
    );
  });

  it('keeps mobile recognition rows and section headers aligned', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'AboutPage.module.scss'), 'utf8');

    expect(scss).toMatch(
      /@media \(max-width:\s*640px\)\s*{[\s\S]*?\.useCaseDetailRow\s*{[\s\S]*?flex-direction:\s*column;/,
    );
    expect(scss).toMatch(
      /@media \(max-width:\s*640px\)\s*{[\s\S]*?\.toggleHeader\s*{[\s\S]*?flex-wrap:\s*nowrap;[\s\S]*?justify-content:\s*flex-start;/,
    );
    expect(scss).toMatch(
      /@media \(max-width:\s*640px\)\s*{[\s\S]*?\.toggleHeaderAside\s*{[\s\S]*?display:\s*flex;[\s\S]*?flex:\s*1 1 auto;[\s\S]*?margin-left:\s*0;/,
    );
    expect(scss).toMatch(
      /\.recognitionItem\s*{[\s\S]*?box-sizing:\s*border-box;[\s\S]*?min-width:\s*0;[\s\S]*?max-width:\s*100%;/,
    );
    expect(scss).toMatch(
      /@media \(max-width:\s*640px\)\s*{[\s\S]*?\.recognitionStrip\s*{[\s\S]*?flex-direction:\s*column;[\s\S]*?align-items:\s*stretch;/,
    );
    expect(scss).toMatch(
      /@media \(max-width:\s*640px\)\s*{[\s\S]*?\.recognitionItem\s*{[\s\S]*?grid-template-columns:\s*46px minmax\(0,\s*1fr\);/,
    );
    expect(scss).toMatch(/\.recognitionModalLogo\.recognitionLogoRxc\s*{[\s\S]*?background:\s*linear-gradient/);
    expect(scss).toMatch(/\.mobileDemoVideo\s*{[\s\S]*?display:\s*none;/);
    expect(scss).toMatch(/\.mobileDemoVideoPlayer\s*{[\s\S]*?object-fit:\s*contain;/);
    expect(scss).toMatch(/\.mobileDemoVideoPlayButton\s*{[\s\S]*?touch-action:\s*manipulation;/);
    expect(scss).toMatch(/@media \(max-width:\s*1023px\)\s*{[\s\S]*?\.hero\s*{[\s\S]*?grid-template-columns:\s*1fr;/);
    expect(scss).toMatch(
      /@media \(max-width:\s*1023px\)\s*{[\s\S]*?\.heroVideo\s*{[\s\S]*?width:\s*min\(620px,\s*100%\);[\s\S]*?order:\s*-1;/,
    );
    expect(scss).toMatch(
      /@media \(min-width:\s*641px\) and \(max-width:\s*1023px\)\s*{[\s\S]*?\.mainTitle\s*{[\s\S]*?font-size:\s*clamp\(3rem,\s*7vw,\s*4\.4rem\);/,
    );
    expect(scss).toMatch(
      /@media \(min-width:\s*641px\) and \(max-width:\s*1023px\)\s*{[\s\S]*?\.tagline\s*{[\s\S]*?font-size:\s*1\.05rem;/,
    );
    expect(scss).toMatch(
      /@media \(min-width:\s*641px\) and \(max-width:\s*1023px\)\s*{[\s\S]*?\.heroPrimaryButton\s*{[\s\S]*?font-size:\s*1\.08rem;/,
    );
    expect(scss).toMatch(/@media \(max-width:\s*640px\)\s*{[\s\S]*?\.demoVideo\s*{[\s\S]*?display:\s*none;/);
    expect(scss).toMatch(/@media \(max-width:\s*640px\)\s*{[\s\S]*?\.mobileDemoVideo\s*{[\s\S]*?display:\s*grid;/);
    expect(scss).toMatch(
      /@media \(max-width:\s*640px\)\s*{[\s\S]*?\.mobileDemoVideoPlayer\s*{[\s\S]*?min-height:\s*clamp\(220px,\s*62vw,\s*300px\);/,
    );
  });

  it('uses a theme-owned backing so classic recognition logos can remain transparent', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'AboutPage.module.scss'), 'utf8');
    const themeContract = fs.readFileSync(path.resolve(__dirname, '../../scss/themes/_contract.scss'), 'utf8');
    const contextTheme = fs.readFileSync(path.resolve(__dirname, '../../scss/themes/_context-engine.scss'), 'utf8');
    const classicTheme = fs.readFileSync(path.resolve(__dirname, '../../scss/themes/_classic-95.scss'), 'utf8');

    expect(scss).toMatch(
      /\.recognitionLogoEthereum,[\s\S]*?\.recognitionLogoEdge\s*{[\s\S]*?background:\s*color-mix\(in srgb, var\(--ce-recognition-logo-backing\) 96%, transparent\);[\s\S]*?border-color:\s*color-mix\(in srgb, var\(--ce-recognition-logo-border\) 24%, transparent\);/,
    );
    expect(scss).toMatch(
      /\.recognitionLogoPolis\s*{[\s\S]*?background:\s*color-mix\(in srgb, var\(--ce-recognition-logo-backing\) 98%, transparent\);/,
    );
    expect(themeContract).toContain('recognition-logo-backing,');
    expect(themeContract).toContain('recognition-logo-border,');
    expect(contextTheme).toContain('recognition-logo-backing: var(--ce-status-info-text),');
    expect(contextTheme).toContain('recognition-logo-border: var(--ce-status-info),');
    expect(classicTheme).toContain('recognition-logo-backing: transparent,');
    expect(classicTheme).toContain('recognition-logo-border: transparent,');
  });
});

describe('About title links in other languages', () => {
  // PracticeTitle finds each linked name in the translated title, so a translation that respells one loses its link.
  it('keeps every linked organisation name in each language', () => {
    const folder = path.join(__dirname, '../../locales');
    const linked = PRACTICE_ENTRIES.filter((entry) => entry.titleLinks?.length);
    expect(linked.length).toBeGreaterThan(0);
    for (const name of fs.readdirSync(folder).filter((file) => file.endsWith('.json'))) {
      const catalogue = JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8')) as Record<string, unknown>;
      for (const entry of linked) {
        for (const link of entry.titleLinks ?? []) {
          expect({ name, text: String(catalogue[entry.title]).includes(link.text) }).toEqual({ name, text: true });
        }
      }
    }
  });
});

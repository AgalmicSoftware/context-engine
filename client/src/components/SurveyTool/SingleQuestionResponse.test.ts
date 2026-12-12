import SingleQuestionResponse from './SingleQuestionResponse';
import {
  SINGLE_QUESTION_IMPORTANCE_SLIDER_STYLE,
  buildSingleQuestionMiniPromptButtonClassName,
  buildSingleQuestionReadOnlyBinaryClassName,
  resolveSingleQuestionBookmarkIconStyle,
  resolveSingleQuestionRatingBarStyle,
} from './singleQuestionResponseDisplay';
import styles from './SingleQuestionResponse.module.scss';
import GateTooltip from '../Gates/GateTooltip';
import * as cacheScripts from '../../utilities/cache/cacheScripts.js';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'fs';
import path from 'path';

type TreeNode = any;
type TreePredicate = (node: TreeNode) => boolean;
type SingleQuestionResponseProps = Record<string, any>;
const asCacheEntries = (entries: any[]): any => entries;

const createSubject = (props: SingleQuestionResponseProps = {}) =>
  new SingleQuestionResponse({
    network: { id: 84532 },
    questionsCacheNonce: 1,
    questionResponsesNonce: 1,
    sessionSlug: 'edge',
    ...props,
  });

const findElement = (node: TreeNode, predicate: TreePredicate): TreeNode | null => {
  const stack: TreeNode[] = [node];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    if (Array.isArray(current)) {
      for (let i = current.length - 1; i >= 0; i -= 1) {
        stack.push(current[i]);
      }
      continue;
    }
    if (typeof current !== 'object') continue;
    if (predicate(current)) return current;
    const children = current?.props?.children;
    if (children !== undefined) stack.push(children);
  }
  return null;
};

const nodeHasClassName = (node: TreeNode, className: string): boolean => {
  const value = node?.props?.className;
  if (typeof value !== 'string') return false;
  return value.split(/\s+/).includes(className);
};

describe('SingleQuestionResponse style contracts', () => {
  it('builds response display classes and inline styles', () => {
    expect(resolveSingleQuestionBookmarkIconStyle(true, false)).toEqual({ color: 'var(--ce-status-success-text)' });
    expect(resolveSingleQuestionBookmarkIconStyle(false, true)).toEqual({ color: 'var(--ce-status-warning)' });
    expect(resolveSingleQuestionBookmarkIconStyle(false, false)).toEqual({ color: 'var(--ce-panel-text)' });
    expect(buildSingleQuestionMiniPromptButtonClassName(styles)).toBe(
      `${styles.miniPromptAbbrev} ${styles.maskedPromptActionButton}`,
    );
    expect(buildSingleQuestionReadOnlyBinaryClassName(styles, 'agree')).toBe(
      `${styles.readOnlyBinary} ${styles.agree}`,
    );
    expect(SINGLE_QUESTION_IMPORTANCE_SLIDER_STYLE).toEqual({ width: '200px' });
    expect(resolveSingleQuestionRatingBarStyle(60)).toEqual({ width: '60%' });
  });

  it('keeps fullscreen response cards on the prior inherited font treatment', () => {
    const scssPath = path.join(__dirname, 'SingleQuestionResponse.module.scss');
    const scss = fs.readFileSync(scssPath, 'utf8');

    expect(scss).toMatch(/\.fullscreenQuestionContainer\s*{[\s\S]*?font-family:\s*inherit;/);
    expect(scss).toMatch(
      /\.fullscreenQuestionContainer\s*{[\s\S]*?background:\s*color-mix\(in srgb, var\(--ce-text-inverse\) 6%, transparent\);/,
    );
    expect(scss).toMatch(/\.questionTitle\s*{[\s\S]*?font-family:\s*inherit;/);
    expect(scss).toMatch(
      /\.encryptedResponseText\s*{[\s\S]*?display:\s*inline-flex;[\s\S]*?border-radius:\s*var\(--ce-radius-pill\);[\s\S]*?background:\s*color-mix\(in srgb, var\(--ce-text-inverse\) 8%, transparent\);/,
    );
    expect(scss).not.toMatch(/\.freeformAnswer\s*{[\s\S]*?font-family:\s*var\(--ce-font-mono\);/);
    expect(scss).not.toMatch(/\.encryptedResponseText\s*{[\s\S]*?font-family:\s*var\(--ce-font-mono\);/);
  });

  it('keeps mini cards on the older compact icon spacing used by UserPage', () => {
    const scssPath = path.join(__dirname, 'SingleQuestionResponse.module.scss');
    const scss = fs.readFileSync(scssPath, 'utf8');

    expect(scss).toMatch(
      /\.miniQuestionContainer \.questionTitleBody\s*{[\s\S]*?padding:\s*15px;[\s\S]*?padding-right:\s*88px;/,
    );
    expect(scss).toMatch(/\.miniQuestionContainer \.cardLinksContainer\s*{[\s\S]*?top:\s*10px;[\s\S]*?right:\s*10px;/);
    expect(scss).toMatch(
      /\.miniQuestionContainer \.cardLinkButton\s*{[\s\S]*?width:\s*auto;[\s\S]*?height:\s*auto;[\s\S]*?font-size:\s*0\.9em;/,
    );
  });

  it('gives Classic 95 readable answer boxes on any card, and readable text on the compact row', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'SingleQuestionResponse.module.scss'), 'utf8');
    const classic = scss.match(
      /@container ce-theme style\(--ce-layout-profile: desktop-window\) \{\n([\s\S]*?)\n\}\n/,
    )?.[1];

    expect(classic).toBeDefined();
    // The answer boxes bring their own face, so dark text on them reads whatever the card's colour.
    expect(classic).toMatch(
      /\.freeformAnswer,[\s\S]*?\.readOnlyMultichoice \.choiceItem \{\s*background:\s*var\(--ce-control-face\);[\s\S]*?color:\s*var\(--ce-panel-text\);/,
    );
    expect(classic).toMatch(
      /\.additionalCommentsContent,\s*\.encryptedResponseText \{\s*background:\s*var\(--ce-control-face\);[\s\S]*?color:\s*var\(--ce-panel-text\) !important;/,
    );
    // Text that sits on the card itself is recoloured only in the compact row, which is always on a
    // grey card; a full-size card can sit on a teal panel in this theme.
    const onCard = [...String(classic).matchAll(/^ {2}(\.[^{]+?)\s*\{\s*color:/gm)].map((match) => match[1]);
    expect(onCard.length).toBeGreaterThan(0);
    onCard
      .flatMap((selectors) => selectors.split(','))
      .forEach((selector) => expect(selector.trim()).toMatch(/^\.miniQuestionContainer \./));
    expect(classic).not.toMatch(/\.questionTitle|\.ratingTrack/);
    // Show more takes the answer's colour, so it reads wherever the answer does.
    expect(scss).toMatch(/\.answerToggle\s*\{[^}]*color:\s*inherit;/);
  });

  it('restores prompt width when a response card has no top-right actions to show', () => {
    const scssPath = path.join(__dirname, 'SingleQuestionResponse.module.scss');
    const scss = fs.readFileSync(scssPath, 'utf8');

    expect(scss).toMatch(/\.questionTitleBodyNoLinks\s*{[\s\S]*?padding-right:\s*28px;/);
    expect(scss).toMatch(/\.miniQuestionContainer \.questionTitleBodyNoLinks\s*{[\s\S]*?padding-right:\s*15px;/);
  });
});

describe('SingleQuestionResponse render guard', () => {
  it('renders raw rating aggregates using the question scale', () => {
    const subject = createSubject({
      question: {
        id: 'probability',
        type: 'rating',
        ratingScale: { min: 0, max: 100, minLabel: 'Impossible', maxLabel: 'Certain' },
      },
    });
    const html = renderToStaticMarkup(
      subject.renderRatingAggregator([{ answer: { value: 50 } }, { answer: { value: 100 } }]),
    );
    expect(html).toContain('2 total rating responses.');
    expect(html).toContain('Average: 75.00, Median: 75.00');
  });

  it('skips updates when top-level props and state values are unchanged', () => {
    const question = { id: 'q1', prompt: 'Question?', type: 'freeform' };
    const response = { answer: { value: 'Answer' } };
    const subject = createSubject({ question, response });

    expect(subject.shouldComponentUpdate({ ...subject.props }, { ...subject.state })).toBe(false);
  });

  it('updates when render-relevant prop or state references change', () => {
    const question = { id: 'q1', prompt: 'Question?', type: 'freeform' };
    const response = { answer: { value: 'Answer' } };
    const subject = createSubject({ question, response });

    expect(
      subject.shouldComponentUpdate({ ...subject.props, response: { answer: { value: 'Updated' } } }, subject.state),
    ).toBe(true);
    expect(subject.shouldComponentUpdate(subject.props, { ...subject.state, miniExpanded: true })).toBe(true);
  });
});

describe('SingleQuestionResponse card actions', () => {
  it('can hide the mini expansion control without changing its default behavior', () => {
    const question = {
      prompt: 'Simulated question prompt',
      type: 'freeform',
    };
    const response = {
      answer: {
        value: 'Simulated answer value',
        encrypted: false,
      },
    };

    const defaultTree = createSubject({ mode: 'mini', question, response }).render();
    const staticTree = createSubject({ mode: 'mini', question, response, showMiniExpand: false }).render();

    expect(findElement(defaultTree, (node) => nodeHasClassName(node, styles.miniExpandButton))).not.toBeNull();
    expect(findElement(staticTree, (node) => nodeHasClassName(node, styles.miniExpandButton))).toBeNull();
  });

  it('omits dead bookmark and page-link controls for synthetic questions without ids', () => {
    const subject = createSubject({
      mode: 'mini',
      question: {
        prompt: 'Simulated question prompt',
        type: 'freeform',
      },
      response: {
        answer: {
          value: 'Simulated answer value',
          encrypted: false,
        },
      },
    });

    const tree = subject.render();

    expect(findElement(tree, (node) => node?.props?.title === 'Bookmark Question')).toBeNull();
    expect(findElement(tree, (node) => node?.props?.title === 'View question page')).toBeNull();
    expect(findElement(tree, (node) => nodeHasClassName(node, styles.questionTitleBodyNoLinks))).not.toBeNull();
  });

  it('keeps arweave and question-page links available for question-only mini cards', () => {
    const subject = createSubject({
      mode: 'mini',
      questionOnly: true,
      question: {
        id: 'q-created',
        prompt: 'Created question prompt',
        type: 'freeform',
        arweaveTxId: 'a'.repeat(43),
      },
      response: null,
    });

    const tree = subject.render();

    expect(findElement(tree, (node) => node?.props?.title === 'View on Arweave')).not.toBeNull();
    expect(findElement(tree, (node) => node?.props?.title === 'View question page')).not.toBeNull();
  });

  it('uses storageRef before stale arweaveTxId for Arweave question links', () => {
    const preferredTxId = 'b'.repeat(43);
    const subject = createSubject({
      mode: 'mini',
      questionOnly: true,
      question: {
        id: 'q-created',
        prompt: 'Created question prompt',
        type: 'freeform',
        arweaveTxId: 'a'.repeat(43),
        storageRef: { backend: 'arweave', id: preferredTxId },
      },
      response: null,
    });

    const tree = subject.render();

    expect(findElement(tree, (node) => node?.props?.title === 'View on Arweave')?.props?.href).toContain(preferredTxId);
  });

  it('never turns unsafe Arweave ids from uploaded questions or responses into links', () => {
    const unsafe = 'javascript:alert(document.domain)';
    const hostile = () => JSON.parse('{"toString":1}');
    const responseWith = (fields: Record<string, unknown>) =>
      createSubject({
        mode: 'fullscreen',
        question: { id: 'q-unsafe', prompt: 'Prompt', type: 'freeform' },
        response: {
          ...fields,
          answer: { value: 'yes', encrypted: false },
          additional: { value: '', encrypted: false },
        },
      }).render();
    const trees = [
      // Other web links are not Arweave transactions, whatever the link says.
      responseWith({ arweaveTxId: 'https://arweave-net.example/login?next=wallet' }),
      // Fields whose text conversion throws must not break the card.
      responseWith({ txId: hostile() }),
      responseWith({ storageRef: { backend: 'arweave', id: hostile() } }),
      createSubject({
        aggregatorResponseMode: true,
        question: {
          id: 'q-unsafe',
          type: 'binary',
          storageRef: { backend: 'arweave', id: '/session/demo?worker=https://worker.attacker.example' },
        },
        allResponses: [],
      }).render(),
      createSubject({
        mode: 'mini',
        questionOnly: true,
        question: { id: 'q-unsafe', prompt: 'Prompt', type: 'freeform', arweaveTxId: unsafe },
        response: null,
      }).render(),
      createSubject({
        mode: 'fullscreen',
        question: { id: 'q-unsafe', prompt: 'Prompt', type: 'freeform' },
        response: {
          arweaveTxId: unsafe,
          answer: { value: 'yes', encrypted: false },
          additional: { value: '', encrypted: false },
        },
      }).render(),
      createSubject({
        aggregatorResponseMode: true,
        question: { id: 'q-unsafe', type: 'binary', storageRef: { backend: 'arweave', id: '//evil.example/x' } },
        allResponses: [],
      }).render(),
    ];

    trees.forEach((tree) => {
      expect(findElement(tree, (node) => node?.props?.title === 'View on Arweave')).toBeNull();
      expect(findElement(tree, (node) => node?.props?.title === 'View question page')).not.toBeNull();
    });
  });

  it('does not render an Arweave link for Cloudflare-only question storage refs', () => {
    const subject = createSubject({
      mode: 'mini',
      questionOnly: true,
      question: {
        id: 'q-created',
        prompt: 'Created question prompt',
        type: 'freeform',
        storageRef: { backend: 'cloudflare', id: 'cf_questionopaque01' },
      },
      response: null,
    });

    const tree = subject.render();

    expect(findElement(tree, (node) => node?.props?.title === 'View on Arweave')).toBeNull();
    expect(findElement(tree, (node) => node?.props?.title === 'View question page')).not.toBeNull();
  });

  it('supports a fullscreen question-only card without the mini click-through wrapper', () => {
    const subject = createSubject({
      mode: 'fullscreen',
      questionOnly: true,
      questionPromptClassName: 'heroPrompt',
      questionPromptTestId: 'hero-question-prompt',
      question: {
        id: 'q-hero',
        prompt: 'Hero question prompt',
        type: 'binary',
      },
      response: null,
    });

    const tree = subject.render();
    const outerCard = findElement(tree, (node) => nodeHasClassName(node, styles.fullscreenQuestionContainer));
    const prompt = findElement(tree, (node) => node?.props?.['data-testid'] === 'hero-question-prompt');

    expect(outerCard).not.toBeNull();
    expect(outerCard.props.role).toBeUndefined();
    expect(prompt).not.toBeNull();
    expect(nodeHasClassName(prompt, 'heroPrompt')).toBe(true);
    expect(renderToStaticMarkup(tree)).not.toContain('aria-label="Open question"');
  });

  it('canonicalizes reserved session aliases in question-page links', () => {
    const debateSubject = createSubject({
      mode: 'mini',
      questionOnly: true,
      sessionSlug: 'DEBATE',
      question: {
        id: 'Q-CREATED',
        prompt: 'Created question prompt',
        type: 'freeform',
      },
      response: null,
    });

    const debateTree = debateSubject.render();
    expect(findElement(debateTree, (node) => node?.props?.title === 'View question page')?.props?.href).toBe(
      '/question/q-created?session=DEBATE',
    );

    const generalSubject = createSubject({
      mode: 'mini',
      questionOnly: true,
      sessionSlug: 'general',
      question: {
        id: 'Q-GENERAL',
        prompt: 'General question prompt',
        type: 'freeform',
      },
      response: null,
    });

    const generalTree = generalSubject.render();
    expect(findElement(generalTree, (node) => node?.props?.title === 'View question page')?.props?.href).toBe(
      '/question/q-general?session=general',
    );
  });

  it.each(['mini', 'fullscreen'])('shows quadratic options and the custom budget in %s question previews', (mode) => {
    const subject = createSubject({
      mode,
      questionOnly: true,
      question: {
        id: 'q-allocation',
        type: 'quadratic',
        prompt: 'Allocate support',
        options: ['Parks', 'Transit'],
        voiceCredits: 25,
      },
    });
    const preview = findElement(
      subject.render(),
      (node) => node?.props?.['data-testid'] === 'ce-quadratic-question-preview',
    );
    expect(preview).not.toBeNull();
    const html = renderToStaticMarkup(preview);
    expect(html).toContain('25 voice credits');
    expect(html).toContain('Parks');
    expect(html).toContain('Transit');
    expect(html).not.toMatch(/<(button|input)/);
  });
});

describe('SingleQuestionResponse masked prompt copy', () => {
  it('uses neutral gated prompt wording for manual prompt decrypt buttons', () => {
    const subject = createSubject({
      mode: 'fullscreen',
      question: {
        id: 'q1',
        prompt: '[encrypted]',
        type: 'freeform',
      },
      response: {
        answer: { value: 'Visible answer', encrypted: false },
        additional: { value: '', encrypted: false },
        conviction: null,
      },
      onReloadQuestionPrompt: jest.fn(),
    });

    const tree = subject.renderSinglePersonView();
    const button = findElement(tree, (node) => node?.props?.title === 'Decrypt gated prompt');

    expect(button).toBeTruthy();
  });

  it('hides visible response values while the prompt is still masked', () => {
    const subject = createSubject({
      mode: 'fullscreen',
      question: {
        id: 'q1',
        prompt: '[encrypted]',
        type: 'binary',
      },
      response: {
        answer: { value: 'Agree', encrypted: false },
        additional: { value: 'private note', encrypted: false },
        conviction: null,
      },
    });

    const tree = subject.renderSinglePersonView();
    const notice = findElement(tree, (node) => node?.props?.['data-testid'] === 'ce-encrypted-answer-notice');
    const visibleAgree = findElement(tree, (node) => node?.props?.children === 'Agree');
    const visibleNote = findElement(tree, (node) => node?.props?.children === 'private note');

    expect(notice).toBeTruthy();
    expect(notice?.props?.children).toBe('This response is gated with the question.');
    expect(visibleAgree).toBeNull();
    expect(visibleNote).toBeNull();
  });
});

describe('SingleQuestionResponse option lookup memoization', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('memoizes multichoice fallback resolution for the same cache context', () => {
    const listSpy = jest.spyOn(cacheScripts, 'listNamespaceEntriesSync').mockReturnValue(
      asCacheEntries([
        { slug: '', value: { '84532': { questions: {} } } },
        { slug: 'alpha', value: { '84532': { questions: { q1: { options: ['Yes', 'No'] } } } } },
      ]),
    );
    jest.spyOn(cacheScripts, 'peekCacheSync').mockReturnValue(null);

    const subject = createSubject();

    const first = subject.getMultichoiceOptions({ id: 'q1', type: 'multichoice' });
    const second = subject.getMultichoiceOptions({ id: 'q1', type: 'multichoice' });

    expect(first).toEqual(['Yes', 'No']);
    expect(second).toBe(first);
    expect(listSpy).toHaveBeenCalledTimes(2);
  });

  it('invalidates option memo when cache nonce props change', () => {
    const listSpy = jest.spyOn(cacheScripts, 'listNamespaceEntriesSync').mockReturnValue(
      asCacheEntries([
        { slug: '', value: { '84532': { questions: {} } } },
        { slug: 'alpha', value: { '84532': { questions: { q1: { options: ['A', 'B'] } } } } },
      ]),
    );
    jest.spyOn(cacheScripts, 'peekCacheSync').mockReturnValue(null);

    const subject = createSubject({ questionsCacheNonce: 2 });
    subject.getMultichoiceOptions({ id: 'q1', type: 'multichoice' });

    const prevProps = { ...subject.props };
    (subject as any).props = { ...subject.props, questionsCacheNonce: 3 };
    subject.componentDidUpdate(prevProps, subject.state);
    subject.getMultichoiceOptions({ id: 'q1', type: 'multichoice' });

    expect(listSpy).toHaveBeenCalledTimes(4);
  });

  it('keeps option memo warm when only response nonce changes', () => {
    const listSpy = jest.spyOn(cacheScripts, 'listNamespaceEntriesSync').mockReturnValue(
      asCacheEntries([
        { slug: '', value: { '84532': { questions: {} } } },
        { slug: 'alpha', value: { '84532': { questions: { q1: { options: ['A', 'B'] } } } } },
      ]),
    );
    jest.spyOn(cacheScripts, 'peekCacheSync').mockReturnValue(null);

    const subject = createSubject({ questionResponsesNonce: 7 });
    const first = subject.getMultichoiceOptions({ id: 'q1', type: 'multichoice' });

    const prevProps = { ...subject.props };
    (subject as any).props = { ...subject.props, questionResponsesNonce: 8 };
    subject.componentDidUpdate(prevProps, subject.state);
    const second = subject.getMultichoiceOptions({ id: 'q1', type: 'multichoice' });

    expect(second).toBe(first);
    expect(listSpy).toHaveBeenCalledTimes(2);
  });

  it('memoizes group-cache map discovery within the same lookup context', () => {
    const listSpy = jest
      .spyOn(cacheScripts, 'listNamespaceEntriesSync')
      .mockReturnValue(asCacheEntries([{ slug: '', value: { '84532': { questions: { q1: { id: 'q1' } } } } }]));
    jest.spyOn(cacheScripts, 'peekCacheSync').mockReturnValue(null);

    const subject = createSubject();

    const first = subject.readQuestionsMapFromGroupCache();
    const second = subject.readQuestionsMapFromGroupCache();

    expect(first).toEqual({ q1: { id: 'q1' } });
    expect(second).toBe(first);
    expect(listSpy).toHaveBeenCalledTimes(1);
  });

  it('does not rerun cross-group scan after memo warmup in the same context', () => {
    const listSpy = jest.spyOn(cacheScripts, 'listNamespaceEntriesSync').mockReturnValue(
      asCacheEntries([
        { slug: '', value: { '84532': { questions: {} } } },
        { slug: 'alpha', value: { '84532': { questions: { q1: { options: ['Yes', 'No'] } } } } },
      ]),
    );
    jest.spyOn(cacheScripts, 'peekCacheSync').mockReturnValue(null);

    const subject = createSubject();
    const first = subject.getMultichoiceOptions({ id: 'q1', type: 'multichoice' });
    const second = subject.getMultichoiceOptions({ id: 'q1', type: 'multichoice' });

    expect(second).toBe(first);
    expect(listSpy).toHaveBeenCalledTimes(2);
  });
});

describe('SingleQuestionResponse aggregator memoization', () => {
  it('reuses normalized latest-response input when allResponses are unchanged', () => {
    const allResponses = [
      { responder: '0xa', timestamp: '1', response: { answer: { value: 'older' } } },
      { responder: '0xa', timestamp: '2', response: { answer: { value: 'latest-a' } } },
      { responder: '0xb', timestamp: '1', response: { answer: { value: 'latest-b' } } },
    ];
    const subject = createSubject({
      question: { id: 'q1', type: 'freeform' },
      allResponses,
    });
    const freeformSpy = jest.fn((responses: any[]) => null);
    subject.renderFreeformAggregator = freeformSpy;

    subject.renderAggregatorByType();
    subject.renderAggregatorByType();

    expect(freeformSpy).toHaveBeenCalledTimes(2);
    expect(freeformSpy.mock.calls[1][0]).toBe(freeformSpy.mock.calls[0][0]);
    expect(freeformSpy.mock.calls[0][0]).toHaveLength(2);
  });

  it('preserves freeform aggregator display output', () => {
    const allResponses = [
      { responder: '0xa', timestamp: '1', response: { answer: { value: 'old visible', encrypted: false } } },
      { responder: '0xa', timestamp: '2', response: { answer: { value: '*', encrypted: true } } },
      { responder: '0xb', timestamp: '1', response: { answer: { value: '', encrypted: false } } },
      { responder: '0xc', timestamp: '1', response: { answer: { value: 'Visible response', encrypted: false } } },
    ];
    const subject = createSubject({
      question: { id: 'q1', type: 'freeform' },
      allResponses,
    });

    const markup = renderToStaticMarkup(subject.renderAggregatorByType());
    expect(markup).toContain('2 total responses. 1 encrypted responses not shown. 1 blank not shown.');
    expect(markup).toContain('Visible response');
    expect(markup).not.toContain('old visible');
  });

  it('standardizes the freeform aggregator empty state copy', () => {
    const subject = createSubject({
      question: { id: 'q1', type: 'freeform' },
      allResponses: [],
    });

    const markup = renderToStaticMarkup(subject.renderAggregatorByType());
    expect(markup).toContain('No freeform responses available.');
  });

  it('aggregates latest quadratic allocations and counts neutral, masked, and invalid answers correctly', () => {
    const record = (responder: string, timestamp: number, value: unknown, encrypted = false) => ({
      responder,
      timestamp,
      response: { answer: { value, encrypted } },
    });
    const subject = createSubject({
      question: { id: 'q-allocation', type: 'quadratic', options: ['Parks', 'Transit'], voiceCredits: 25 },
      allResponses: [
        record('a', 1, [5, 0]),
        record('a', 2, [3, -4]),
        record('b', 1, [-2, 4], true), // Decrypted values retain their encryption flag.
        record('c', 1, [0, 0]),
        record('d', 1, [5, 0]),
        record('d', 2, '*', true),
        record('e', 1, [4, 4]),
      ],
    });
    const markup = renderToStaticMarkup(subject.renderAggregatorByType());
    expect(markup).toContain('2 encrypted or invalid responses excluded.');
    expect(markup).toContain('>Parks: support 3, oppose 2, net +1<');
    expect(markup).toContain('>Transit: support 4, oppose 4, net 0<');
  });

  it('draws each multiple choice option as its own bar with the count under it, and says pick one or pick any', () => {
    const record = (responder: string, value: unknown) => ({
      responder,
      timestamp: 1,
      response: { answer: { value } },
    });
    const allResponses = [
      record('a', ['Parks']),
      record('b', ['Parks', 'Transit']),
      record('c', ['Transit']),
      record('d', ['Parks']),
    ];
    const any = renderToStaticMarkup(
      createSubject({
        question: { id: 'q-any', type: 'multichoice', options: ['Parks', 'Transit', 'Housing'] },
        allResponses,
      }).renderAggregatorByType(),
    );
    expect(any).toContain('>Pick any<');
    // The share of the four responders who chose each: picks of several options may pass 100% together.
    expect(any).toMatch(/Parks<\/span><span[^>]*><i style="width:75%"><\/i><\/span><span[^>]*>3\/4</);
    expect(any).toMatch(/Transit<\/span><span[^>]*><i style="width:50%"><\/i><\/span><span[^>]*>2\/4</);
    expect(any).toMatch(/Housing<\/span><span[^>]*><i style="width:0%"><\/i><\/span><span[^>]*>0\/4</);
    expect(any).not.toContain('%)');
    const one = renderToStaticMarkup(
      createSubject({
        question: { id: 'q-one', type: 'multichoice', options: ['Parks', 'Transit'], singleSelect: true },
        allResponses: [record('a', ['Parks'])],
      }).renderAggregatorByType(),
    );
    expect(one).toContain('>Pick one<');
    const capped = renderToStaticMarkup(
      createSubject({
        question: { id: 'q-limit', type: 'multichoice', options: ['Parks', 'Transit', 'Housing'], maxSelections: 2 },
        allResponses,
      }).renderAggregatorByType(),
    );
    expect(capped).toContain('>up to 2<');
  });

  it('applies custom SurveyResults aggregator card classes without affecting the default component styles', () => {
    const subject = createSubject({
      aggregatorResponseMode: true,
      question: { id: 'q1', type: 'binary' },
      allResponses: [],
      containerClassName: 'surveyResultsResponseCard',
      bodyClassName: 'surveyResultsResponseCardBody',
      linksContainerClassName: 'surveyResultsResponseCardLinks',
      iconButtonClassName: 'surveyResultsResponseCardLinkButton',
      aggregatorContainerClassName: 'surveyResultsAggregatorPanel',
      aggregatorTextClassName: 'surveyResultsAggregatorText',
      aggregatorParagraphClassName: 'surveyResultsAggregatorParagraph',
    });

    const tree = subject.render();
    const outerCard = findElement(tree, (element) => nodeHasClassName(element, 'surveyResultsResponseCard'));
    const innerPanel = findElement(tree, (element) => nodeHasClassName(element, 'surveyResultsAggregatorPanel'));

    expect(outerCard).toBeTruthy();
    expect(innerPanel).toBeTruthy();
    expect(renderToStaticMarkup(tree)).toContain('No binary responses available.');
    expect(findElement(tree, (node) => node?.props?.title === 'Bookmark Question')).not.toBeNull();
    const embeddedTree = createSubject({ ...subject.props, showAggregatorBookmark: false }).render();
    expect(findElement(embeddedTree, (node) => node?.props?.title === 'Bookmark Question')).toBeNull();
    expect(findElement(embeddedTree, (node) => node?.props?.title === 'View question page')).not.toBeNull();
  });
});

describe('SingleQuestionResponse rating rendering', () => {
  it('clamps read-only rating bars and keeps the value label outside the fill track', () => {
    const subject = createSubject({
      mode: 'fullscreen',
      question: { id: 'q1', type: 'rating', prompt: 'Rate this' },
      response: {
        answer: { value: '12', encrypted: false },
        additional: { value: '', encrypted: false },
      },
    });

    const tree = subject.renderSinglePersonView();
    const track = findElement(tree, (node) => nodeHasClassName(node, styles.ratingTrack));
    const bar = findElement(tree, (node) => nodeHasClassName(node, styles.ratingBar));
    const label = findElement(tree, (node) => nodeHasClassName(node, styles.ratingValueLabel));

    expect(track).not.toBeNull();
    expect(bar).not.toBeNull();
    expect(label).not.toBeNull();
    expect(bar.props.style.width).toBe('100%');
    expect(renderToStaticMarkup(label)).toContain('10/10');
  });

  it('treats invalid read-only rating payloads as unanswered instead of rendering broken widths', () => {
    const subject = createSubject({
      mode: 'fullscreen',
      question: { id: 'q1', type: 'rating', prompt: 'Rate this' },
      response: {
        answer: { value: 'abc', encrypted: false },
        additional: { value: '', encrypted: false },
      },
    });

    const tree = subject.renderSinglePersonView();

    expect(findElement(tree, (node) => nodeHasClassName(node, styles.ratingBar))).toBeNull();
    expect(renderToStaticMarkup(tree)).toContain('No answer provided.');
  });

  it('shows a cleared allocation, every vote at 0, as no answer', () => {
    const render = (value: number[]) =>
      renderToStaticMarkup(
        createSubject({
          mode: 'fullscreen',
          question: { id: 'q1', type: 'quadratic', prompt: 'Allocate', options: ['Parks', 'Transit'] },
          response: { answer: { value, encrypted: false }, additional: { value: '', encrypted: false } },
        }).renderSinglePersonView(),
      );
    expect(render([0, 0])).toContain('No answer provided.');
    expect(render([3, 0])).not.toContain('No answer provided.');
    expect(render([3, 0])).toContain('Parks');
  });

  it('renders read-only ratings against per-question scale metadata', () => {
    const subject = createSubject({
      mode: 'fullscreen',
      question: {
        id: 'q1',
        type: 'rating',
        prompt: 'Rate this',
        scale: { min: 1, max: 10, minLabel: 'Strongly oppose', maxLabel: 'Strongly support' },
      },
      response: {
        answer: { value: '1', encrypted: false },
        additional: { value: '', encrypted: false },
      },
    });

    const tree = subject.renderSinglePersonView();
    const bar = findElement(tree, (node) => nodeHasClassName(node, styles.ratingBar));
    const label = findElement(tree, (node) => nodeHasClassName(node, styles.ratingValueLabel));

    expect(bar).not.toBeNull();
    expect(bar.props.style.width).toBe('0%');
    expect(renderToStaticMarkup(label)).toContain('1/10');
    expect(renderToStaticMarkup(tree)).toContain('Strongly oppose');
    expect(renderToStaticMarkup(tree)).toContain('Strongly support');
  });
});

describe('SingleQuestionResponse conviction display', () => {
  it('shows legacy 0-100 interview conviction on the 0-10 scale', () => {
    const subject = createSubject({
      mode: 'fullscreen',
      showImportance: true,
      question: { id: 'q1', type: 'binary', prompt: 'Agree?' },
      response: {
        answer: { value: 'Agree', encrypted: false },
        additional: { value: '', encrypted: false },
        conviction: 75,
      },
    });

    expect(renderToStaticMarkup(subject.renderSinglePersonView())).toContain('Conviction: 7.5');
  });
});

describe('SingleQuestionResponse encrypted answer CTA variants', () => {
  const litEncryptedPortion = JSON.stringify({
    v: 1,
    cipher: 'aes-gcm-256',
    recipients: [{ type: 'self-eip712-v1' }, { type: 'lit-sbt-v1', lit: { chain: 'optimismSepolia' } }],
  });

  it('renders only the decrypt button for compact encrypted-answer CTA mode', () => {
    const subject = createSubject({
      question: { id: 'q1', type: 'freeform', prompt: 'Prompt' },
      response: {
        answer: { value: '*', encrypted: true },
        additional: { value: '', encrypted: false },
        conviction: null,
      },
      isOwnResponse: true,
      mode: 'fullscreen',
      showImportance: false,
      onDecryptQuestion: jest.fn(),
      compactEncryptedAnswerCta: true,
    });

    const markup = renderToStaticMarkup(subject.renderSinglePersonView());
    expect(markup).toContain('Decrypt Answer');
    expect(markup).not.toContain('This answer is encrypted.');
    expect(markup).toContain('decryptCta');
  });

  it('hides encrypted-answer notice text when decrypt is available even outside compact mode', () => {
    const subject = createSubject({
      question: { id: 'q1', type: 'freeform', prompt: 'Prompt' },
      response: {
        answer: { value: '*', encrypted: true },
        additional: { value: '', encrypted: false },
        conviction: null,
      },
      isOwnResponse: true,
      mode: 'fullscreen',
      showImportance: false,
      onDecryptQuestion: jest.fn(),
    });

    const markup = renderToStaticMarkup(subject.renderSinglePersonView());
    expect(markup).toContain('Decrypt Answer');
    expect(markup).not.toContain('This answer is encrypted.');
  });

  it('keeps encrypted-answer notice text when decrypt is not available', () => {
    const subject = createSubject({
      question: { id: 'q1', type: 'freeform', prompt: 'Prompt' },
      response: {
        answer: { value: '*', encrypted: true },
        additional: { value: '', encrypted: false },
        conviction: null,
      },
      isOwnResponse: false,
      mode: 'fullscreen',
      showImportance: false,
      onDecryptQuestion: jest.fn(),
      canDecryptOtherResponses: false,
    });

    const markup = renderToStaticMarkup(subject.renderSinglePersonView());
    expect(markup).toContain('This answer is encrypted.');
    expect(markup).not.toContain('Decrypt Answer');
  });

  it('renders decrypt for viewed Lit-gated responses even before session gate context resolves', () => {
    const onDecryptQuestion = jest.fn();
    const subject = createSubject({
      question: { id: 'q1', type: 'freeform', prompt: 'Prompt' },
      response: {
        answer: { value: '*', encrypted: true, encryptedPortion: litEncryptedPortion },
        additional: { value: '', encrypted: false },
        conviction: null,
      },
      isOwnResponse: false,
      mode: 'fullscreen',
      showImportance: false,
      onDecryptQuestion,
      canDecryptOtherResponses: false,
    });

    const tree = subject.renderSinglePersonView();
    const decryptButton = findElement(tree, (node) => node?.props?.children === 'Decrypt Answer');

    expect(renderToStaticMarkup(tree)).toContain('Decrypt Answer');
    expect(decryptButton).not.toBeNull();
    decryptButton.props.onClick();

    expect(onDecryptQuestion).toHaveBeenCalledWith(
      'q1',
      'answer',
      expect.objectContaining({
        answer: expect.objectContaining({ encryptedPortion: litEncryptedPortion }),
      }),
    );
  });
});

describe('profile response decryption', () => {
  it.each(['answer', 'additional'])('decrypts the encrypted %s in place through the profile handler', (field) => {
    const onDecryptQuestion = jest.fn();
    const response = { [field]: { value: '*', encrypted: true, encryptedPortion: 'encrypted-fixture' } };
    const subject = createSubject({
      question: { id: 'q1', type: 'freeform' },
      response,
      mode: 'mini',
      canDecryptOtherResponses: true,
      onDecryptQuestion,
    });
    subject.handleDecryptClick(field);
    expect(onDecryptQuestion).toHaveBeenCalledWith('q1', field, response);
  });
});

describe('SingleQuestionResponse encrypted additional CTA variants', () => {
  it('renders compact encrypted-additional CTA with the same green button style', () => {
    const subject = createSubject({
      question: { id: 'q1', type: 'freeform', prompt: 'Prompt' },
      response: {
        answer: { value: 'visible answer', encrypted: false },
        additional: { value: '*', encrypted: true },
        conviction: null,
      },
      isOwnResponse: true,
      mode: 'fullscreen',
      showImportance: false,
      onDecryptQuestion: jest.fn(),
      compactEncryptedAnswerCta: true,
    });

    const markup = renderToStaticMarkup(subject.renderSinglePersonView());
    expect(markup).toContain('Decrypt Additional Comments');
    expect(markup).not.toContain('Additional comments are encrypted.');
    expect(markup).toContain('decryptCta');
  });

  it('keeps encrypted-additional notice text when decrypt is not available', () => {
    const subject = createSubject({
      question: { id: 'q1', type: 'freeform', prompt: 'Prompt' },
      response: {
        answer: { value: 'visible answer', encrypted: false },
        additional: { value: '*', encrypted: true },
        conviction: null,
      },
      isOwnResponse: false,
      mode: 'fullscreen',
      showImportance: false,
      onDecryptQuestion: jest.fn(),
      canDecryptOtherResponses: false,
    });

    const markup = renderToStaticMarkup(subject.renderSinglePersonView());
    expect(markup).toContain('Additional comments are encrypted.');
    expect(markup).not.toContain('Decrypt Additional Comments');
  });

  it('stacks compact decrypt CTA in a dedicated block when requested', () => {
    const subject = createSubject({
      question: { id: 'q1', type: 'freeform', prompt: 'Prompt' },
      response: {
        answer: { value: 'visible answer', encrypted: false },
        additional: { value: '*', encrypted: true },
        conviction: null,
      },
      isOwnResponse: true,
      mode: 'fullscreen',
      showImportance: false,
      onDecryptQuestion: jest.fn(),
      compactEncryptedAnswerCta: true,
      stackCompactDecryptCta: true,
    });

    const markup = renderToStaticMarkup(subject.renderSinglePersonView());
    expect(markup).toContain('compactDecryptCtaStack');
    expect(markup).toContain('Decrypt Additional Comments');
  });
});

describe('SingleQuestionResponse group slug resolution', () => {
  it('prefers /session/:slug pathname over stale slug props', () => {
    const restorePath = `${window.location.pathname}${window.location.search}${window.location.hash}` || '/';
    window.history.replaceState({}, '', '/session/test-10');
    const subject = createSubject({
      sessionSlug: 'test-1',
      activeSessionSlug: 'test-1',
    });

    expect(subject.resolveGroupSlug()).toBe('test-10');
    window.history.replaceState({}, '', restorePath);
  });

  it('prefers question-specific source slug over stale profile page props', () => {
    const restorePath = `${window.location.pathname}${window.location.search}${window.location.hash}` || '/';
    window.history.replaceState({}, '', '/u/0x00000000000000000000000000000000000000aa');
    const subject = createSubject({
      sessionSlug: 'demo',
      activeSessionSlug: 'demo',
      question: {
        id: 'q-demo-4',
        sessionSlug: 'demo-4',
      },
    });

    expect(subject.resolveGroupSlug()).toBe('demo-4');
    window.history.replaceState({}, '', restorePath);
  });
});

describe('SingleQuestionResponse gate tooltip integration', () => {
  it('wraps masked prompts with gate tooltip props derived from question encryption gates', () => {
    const gateSbt = '0x1111111111111111111111111111111111111111';
    const subject = createSubject({
      question: {
        id: 'q1',
        type: 'freeform',
        prompt: '[encrypted]',
        encryption: {
          gates: [
            {
              gateId: 'vip_access',
              label: 'VIP Gate',
              mode: 'all',
              sbtAddresses: [gateSbt],
            },
          ],
        },
      },
      response: {
        answer: { value: 'Visible answer', encrypted: false },
        additional: { value: '', encrypted: false },
        conviction: null,
      },
      mode: 'fullscreen',
      showImportance: false,
    });

    const tree = subject.renderSinglePersonView();
    const tooltip = findElement(
      tree,
      (element) => element?.type === GateTooltip && element?.props?.gateId === 'vip_access',
    );

    expect(tooltip).toBeTruthy();
    expect(tooltip.props.gateConfig).toMatchObject({
      label: 'VIP Gate',
      mode: 'all',
    });
    expect(tooltip.props.sbtAddresses).toEqual([gateSbt]);
    expect(tooltip.props.children).toBe('Encrypted');
  });
});

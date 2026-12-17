import { MAIN_SITE_ROUTE_DEFINITIONS, resolveMainSiteRouteMatch } from './routeTable.js';

const ADDRESS = '0x00000000000000000000000000000000000000f1';
const SURVEY_ID = `0x${'a'.repeat(64)}`;
const QUESTION_ID = `0x${'b'.repeat(64)}`;

const isAddress = (value: string) => /^0x[0-9a-fA-F]{40}$/.test(value);

describe('MainSite route table', () => {
  it('publishes a stable ordered set of route keys', () => {
    expect(MAIN_SITE_ROUTE_DEFINITIONS.map((entry) => entry.key)).toEqual([
      'wizard',
      'surveyId',
      'home',
      'atlas',
      'tag',
      'bookmarks',
      'compare',
      'surveysOrQuestionsList',
      'questionDetail',
      'sbtCreate',
      'sbtsList',
      'sbtDetail',
      'simUser',
      'userProfile',
      'about',
      'posts',
      'benchmarks',
      'docs',
      'admin',
      'sponsor',
      'agent',
      'session',
    ]);
  });

  it.each([
    ['/atlas', 'atlas', {}],
    ['/atlas/scenario?demo=1', 'atlas', {}],
    ['/su/ExampleProfile', 'simUser', {}],
    ['/session/demo', 'session', { sessionToken: 'demo' }],
    ['/session/demo/questions/results', 'session', { sessionToken: 'demo' }],
    ['/session/demo-sh', 'session', { sessionToken: 'demo-sh' }],
    ['/session/debate', 'session', { sessionToken: 'debate' }],
    ['/session/beta', 'session', { sessionToken: 'beta' }],
    ['/about', 'about', {}],
    ['/session/edge', 'session', { sessionToken: 'edge' }],
    ['/session/edge/questions', 'session', { sessionToken: 'edge' }],
    ['/session/edge/docs', 'session', { sessionToken: 'edge' }],
    [`/survey/${SURVEY_ID}/results`, 'surveyId', { surveyIDFromPath: SURVEY_ID }],
    [`/question/${QUESTION_ID}?session=edge`, 'questionDetail', { questionId: QUESTION_ID }],
    ['/sbts/new', 'sbtCreate', {}],
    ['/groups/new/', 'sbtCreate', {}],
    [`/sbt/${ADDRESS}`, 'sbtDetail', { sbtAddress: ADDRESS }],
    ['/group/public-reviewers', 'sbtsList', { sbtAddress: null }],
    ['/compare?subject=sim%3AFranklin&subject=sim%3AFDR', 'compare', {}],
    [`/compare/${ADDRESS}&0x${'2'.repeat(40)}?session=edge`, 'compare', {}],
    [`/u/${ADDRESS}`, 'userProfile', {}],
    ['/session/room/admin', 'admin', { shouldBypassCacheHydrationWait: true }],
    ['/session/room/admin/?part=settings', 'admin', { shouldBypassCacheHydrationWait: true }],
    ['/session/room/admin-tools', 'session', {}],
    ['/group/volunteers/admin?sessionSlug=room', 'sbtsList', { shouldBypassCacheHydrationWait: true }],
    ['/group/volunteers/extra', 'notFound', {}],
    ['/admin', 'admin', {}],
    ['/sponsor', 'sponsor', {}],
    ['/posts', 'posts', {}],
    ['/posts/first-post', 'posts', {}],
    ['/benchmark', 'benchmarks', {}],
    ['/benchmark/', 'benchmarks', {}],
    ['/benchmarks', 'benchmarks', {}],
    ['/benchmarks/', 'benchmarks', {}],
    ['/docs', 'docs', { canonicalPath: undefined }],
    ['/docs/pe4', 'docs', { canonicalPath: undefined }],
    ['/contracts', 'docs', { canonicalPath: '/docs' }],
    ['/contracts/pe4', 'docs', { canonicalPath: '/docs/pe4' }],
  ])('classifies %s as %s', (fullPath, key, expected) => {
    expect(resolveMainSiteRouteMatch({ fullPath, isAddress })).toEqual(
      expect.objectContaining({
        key,
        ...expected,
      }),
    );
  });

  it.each(
    ['/debate', '/beta', '/contributors', '/matrix', '/demos'].flatMap((path) =>
      ['', '/', '?demo=1', '#details', '/nested'].map((suffix) => `${path}${suffix}`),
    ),
  )('treats removed standalone path %s like any unknown route', (fullPath) => {
    expect(resolveMainSiteRouteMatch({ fullPath, isAddress })).toMatchObject({
      key: 'notFound',
      isKnownRoutePrefix: false,
      shouldBypassCacheHydrationWait: false,
      canonicalPath: undefined,
    });
  });

  it('keeps alias and canonicalization decisions visible to the caller', () => {
    expect(resolveMainSiteRouteMatch({ fullPath: '/new', isAddress })).toEqual(
      expect.objectContaining({
        key: 'wizard',
        canonicalPath: '/session/new',
      }),
    );
    expect(resolveMainSiteRouteMatch({ fullPath: '/session/new', isAddress })).toEqual(
      expect.objectContaining({
        key: 'wizard',
        canonicalPath: undefined,
      }),
    );
    expect(resolveMainSiteRouteMatch({ fullPath: '/contracts', isAddress })).toEqual(
      expect.objectContaining({
        key: 'docs',
        canonicalPath: '/docs',
      }),
    );
    expect(resolveMainSiteRouteMatch({ fullPath: '/contracts/pe4', isAddress })).toEqual(
      expect.objectContaining({
        key: 'docs',
        canonicalPath: '/docs/pe4',
      }),
    );
    expect(resolveMainSiteRouteMatch({ fullPath: '/docs', isAddress })).toEqual(
      expect.objectContaining({
        key: 'docs',
        canonicalPath: undefined,
      }),
    );
    expect(resolveMainSiteRouteMatch({ fullPath: '/groups/edge', isAddress })).toEqual(
      expect.objectContaining({
        key: 'sbtsList',
        sbtAddress: null,
      }),
    );
    expect(resolveMainSiteRouteMatch({ fullPath: `/group/${ADDRESS}`, isAddress })).toEqual(
      expect.objectContaining({
        key: 'sbtDetail',
        sbtAddress: ADDRESS,
      }),
    );
    expect(resolveMainSiteRouteMatch({ fullPath: '/group/public-reviewers', isAddress })).toEqual(
      expect.objectContaining({
        key: 'sbtsList',
        sbtAddress: null,
      }),
    );
  });

  it('limits canonical path rewrites to the wizard and docs definitions', () => {
    expect(MAIN_SITE_ROUTE_DEFINITIONS.filter((entry) => entry.hasCanonicalPath).map((entry) => entry.key)).toEqual([
      'wizard',
      'docs',
    ]);
  });

  it('keeps accepted double-slash SBT address paths on the SBT detail route', () => {
    // The route contract accepts this degenerate path family as SBT detail.
    expect(resolveMainSiteRouteMatch({ fullPath: `//sbt/${ADDRESS}`, isAddress })).toEqual(
      expect.objectContaining({
        key: 'sbtDetail',
        sbtAddress: ADDRESS,
      }),
    );
    expect(resolveMainSiteRouteMatch({ fullPath: `//group/${ADDRESS}`, isAddress })).toEqual(
      expect.objectContaining({
        key: 'sbtDetail',
        sbtAddress: ADDRESS,
      }),
    );
  });

  it('exposes cache-wait metadata without rendering anything', () => {
    expect(resolveMainSiteRouteMatch({ fullPath: '/admin', isAddress })).toEqual(
      expect.objectContaining({
        isKnownRoutePrefix: true,
        shouldBypassCacheHydrationWait: true,
      }),
    );
    expect(resolveMainSiteRouteMatch({ fullPath: '/posts', isAddress })).toEqual(
      expect.objectContaining({
        isKnownRoutePrefix: true,
        shouldBypassCacheHydrationWait: true,
      }),
    );
    expect(resolveMainSiteRouteMatch({ fullPath: '/posts/first-post', isAddress })).toEqual(
      expect.objectContaining({
        key: 'posts',
        isKnownRoutePrefix: true,
        shouldBypassCacheHydrationWait: true,
      }),
    );
    expect(resolveMainSiteRouteMatch({ fullPath: '/benchmarks', isAddress })).toEqual(
      expect.objectContaining({
        key: 'benchmarks',
        isKnownRoutePrefix: true,
        shouldBypassCacheHydrationWait: true,
      }),
    );
    expect(resolveMainSiteRouteMatch({ fullPath: '/groups/demo-sh', isAddress })).toEqual(
      expect.objectContaining({
        key: 'sbtsList',
        isKnownRoutePrefix: true,
        shouldBypassCacheHydrationWait: true,
      }),
    );
    expect(resolveMainSiteRouteMatch({ fullPath: '/group/public-reviewers', isAddress })).toEqual(
      expect.objectContaining({
        key: 'sbtsList',
        isKnownRoutePrefix: true,
        shouldBypassCacheHydrationWait: true,
      }),
    );
    expect(resolveMainSiteRouteMatch({ fullPath: '/groups/new', isAddress })).toEqual(
      expect.objectContaining({
        key: 'sbtCreate',
        isKnownRoutePrefix: true,
        shouldBypassCacheHydrationWait: true,
      }),
    );
    expect(resolveMainSiteRouteMatch({ fullPath: '/sbts/demo-sh', isAddress })).toEqual(
      expect.objectContaining({
        key: 'sbtsList',
        isKnownRoutePrefix: true,
        shouldBypassCacheHydrationWait: false,
      }),
    );
    expect(resolveMainSiteRouteMatch({ fullPath: '/not-a-route', isAddress })).toEqual(
      expect.objectContaining({
        key: 'notFound',
        isKnownRoutePrefix: false,
        shouldBypassCacheHydrationWait: false,
      }),
    );
  });
});

describe('exact user profile routing', () => {
  it.each([`/u/${ADDRESS}`, `/u/${ADDRESS}/?tab=responses`, `/${ADDRESS}#stats`])('accepts %s', (fullPath) => {
    expect(resolveMainSiteRouteMatch({ fullPath, isAddress }).key).toBe('userProfile');
  });
  it.each([
    `/unrelated/${ADDRESS}`,
    `/unrelated?user=${ADDRESS}`,
    `/unrelated#${ADDRESS}`,
    `/u/${ADDRESS}/extra`,
    `/${ADDRESS}/extra`,
    `/u/0xinvalid`,
    `//u/${ADDRESS}`,
    `/u//${ADDRESS}`,
    `/u/${ADDRESS}//`,
  ])('rejects %s', (fullPath) => {
    const route = resolveMainSiteRouteMatch({ fullPath, isAddress });
    expect(route.key).toBe('notFound');
    if (fullPath.startsWith('/unrelated')) expect(route.isKnownRoutePrefix).toBe(false);
  });
});

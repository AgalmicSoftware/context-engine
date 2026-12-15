import {
  SESSION_AGENT_LIMITS, buildSessionAgentMessages, groupAgentsCeiling, sessionAgentAskersMustHaveAnswered, sessionAgentContextLimits,
  sessionAgentMinAnswers, sessionAgentOpenToAnyone, sessionAgentSettingOf, sessionAgentStoresChats,
} from '../../shared/sessionAgent.mjs';
import { namesSomeone } from '../../shared/sessionAgentExport.mjs';
import { buildSessionEndedResponse } from '../shared/sessionLifecycle.mjs';
import { AI_MODEL_NOT_ALLOWED } from './aiRequestPolicy.js';
import { proxyWorkersAi } from './aiProviderExecution.js';
import { WORKERS_AI_PROVIDER } from '../../shared/workersAiModels.mjs';
import { isModelAllowed, normalizeAiRequestPayload } from './aiRequestNormalization.js';
import { forEveryone, loadParticipantContextSources } from './contextSourceLoader.js';
import {
  evaluateResultsAnalysisViewerEligibility,
  loadWorkerCanonicalResultsAnalysisSource,
  readPublishedResultsAnalysisArtifact,
} from './resultsAnalysisGeneration.js';
import { blockedQuestionIds } from './blockedQuestionIds.js';
import { getStorageIndexBinding } from './storageKvBindings.js';
import { listHiddenStorageResourceIds } from './storageResourceOwnership.js';
import { groupLockedIds } from '../../shared/sessionContextSources.mjs';
import { sessionContextNotes } from '../../shared/sessionContextText.mjs';
import { canOptOut } from './sessionAgentOptOuts.js';
import { isListedResultsBuilder } from './resultsBuild.js';
import { callSessionConfigCoordinator } from './sessionConfigAuthority.js';
import { resolveCanonicalWorkerSessionIdHex } from './sessionConfigMutation.js';
import { readResponderHasAnswered } from './sessionWriteCoordinator.js';
import { resolveAiDailyLimit } from './aiRateLimitPolicy.js';
import { resolveAnonymousIpDailyLimit } from './anonymousRateLimitPolicy.js';
import { RESULTS_ANALYSIS_SCAN_LIMITS } from './storageScanBudget.js';
import { COUNTED_TYPES, memberAnswer, memberAnswersFromTally } from './resultsTally.js';
import {
  authorizeCloudflareStorageResourceRead,
  createRequesterAccessChecks,
} from './storageRouteExecution.js';
import { resolveSessionAdminAddresses } from './sessionAdmins.js';
import { MAX_WORKER_GROUP_MEMBER_PAGE_SIZE, listWorkerGroupMembers, normalizeWorkerGroupId, readWorkerGroupAgent } from './workerGroups.js';

// POST /session-agent/status says how this person would be answered,
// POST /session-agent/ask answers one question, and POST /session-agent/opt-out
// turns the agent's use of their answers and files off or on. Each question
// judges who may ask afresh and gathers what the person's answer style may
// read; the page sends the question and, where the session stores chats,
// whether to store this one, with the asker's address or without, and a name.
//
// A group's own agent answers on POST /group-agent/status and
// POST /group-agent/ask, whose body names the group (`groupId`). It is the same
// agent with one more rule, held in the places marked "group" below: only that
// group's members and admins may ask, and it reads only the session's shared
// context, what is locked to that group, and that group's members' answers.
const GROUP_AGENT_PATHS = Object.freeze(['/group-agent/status', '/group-agent/ask']);
export const SESSION_AGENT_PATHS = Object.freeze([
  '/session-agent/status', '/session-agent/ask', '/session-agent/opt-out', '/session-agent/attribution', ...GROUP_AGENT_PATHS,
]);
const OPT_OUTS_UNAVAILABLE = 'Who turned the Session Agent off couldn’t be read just now. Try again shortly.';

const callOptOutStore = (env, slug, operation, payload = {}) =>
  callSessionConfigCoordinator({ env, slug, path: `session-agent/${operation}`, ...payload });

/** The session's stored chats, in its coordinator: `add`, `list`, `all` and `delete`. A `groupId` in the payload names a group's agent's chats. */
export const callSessionAgentHistoryStore = (env, slug, operation, payload = {}) =>
  callSessionConfigCoordinator({ env, slug, path: `session-agent-history/${operation}`, ...payload });

// A group as a request names it: its ID, trimmed and in lower case, or '' for anything that is not one.
const groupIdOf = (value) => (typeof value === 'string' ? normalizeWorkerGroupId(value) : '');

/** What names one group's agent's chats to that store. An ID that is no group's is sent as '', which the store refuses. */
export const groupAgentChatsOf = (groupId) => ({ groupId: groupIdOf(groupId) });

const trim = (value) => (typeof value === 'string' ? value.trim() : '');
const lower = (value) => trim(value).toLowerCase();
const clip = (value, max) => (value.length <= max ? value : `${value.slice(0, Math.max(0, max - 1)).trimEnd()}…`);

const NOT_ADMITTED = {
  ok: false, status: 403, error: 'The Session Agent isn’t open to you in this session.', reason: 'session_agent_not_admitted',
};

const GROUP_NOT_ADMITTED = { ...NOT_ADMITTED, error: 'This group’s agent isn’t open to you.' };

const UNCHECKED = { ok: false, status: 503, error: 'Who may ask could not be checked just now. Try again shortly.' };

const ANSWER_FIRST = {
  ok: false, status: 403, error: 'Answer at least one question to ask the Session Agent.', reason: 'session_agent_answer_first',
};

// Asking without signing in spends the session's AI for people it can't
// name, so it is bounded twice a day: by network address, and for the session
// as a whole whatever addresses the questions come from.
export const SESSION_AGENT_SIGNED_OUT = Object.freeze({ perNetworkPerDay: 10, perSessionPerDay: 300, bodyBytes: 4096 });
const SIGN_IN_TO_ASK = { error: 'Sign in to ask the Session Agent.', reason: 'session_agent_sign_in_required' };
const SIGNED_OUT_LIMIT = {
  error: 'The Session Agent has answered all it can today for people who aren’t signed in. Sign in to ask, or try again tomorrow.',
  reason: 'session_agent_signed_out_limit',
};

// Counts one signed-out question against both limits; a response when either
// is used up or can't be counted, otherwise nothing. Both are the Session
// Agent's own counts, apart from the session's other signed-out AI use, so
// neither can use up the other. The session's own daily limit for a network
// address that isn't signed in, when it sets one, lowers the ten.
const countSignedOutQuestion = async ({ env, slug, config, identity, deps, json }) => {
  const own = resolveAnonymousIpDailyLimit(config);
  for (const [address, limit, route] of [
    [identity, own > 0 ? Math.min(own, SESSION_AGENT_SIGNED_OUT.perNetworkPerDay) : SESSION_AGENT_SIGNED_OUT.perNetworkPerDay, 'session-agent-signed-out'],
    ['anon:everyone', SESSION_AGENT_SIGNED_OUT.perSessionPerDay, 'session-agent-signed-out-all'],
  ]) {
    const allowed = await deps.checkRateLimit({ env, slug, address, limit, route });
    if (allowed === null) return json({ error: UNCHECKED.error }, 503);
    if (!allowed) return json(SIGNED_OUT_LIMIT, 429);
  }
  return null;
};

// Everyone who asks needs the session's AI access, as on the /ai route.
// Admins, as the config names them now, then get Detailed answers. Anyone
// else must pass the session's own gate, so the agent is never open to
// someone the session keeps out, whatever the audiences say; then the first
// audience that admits them sets their answers. An outage before a match
// leaves the answer unknown, so it refuses. A group's agent has one gate more:
// whatever its audiences say, they only choose among that group's members. And
// one limit: no one but a session admin gets more from it than the session's
// `groupAgents` setting allows.
//
// `outsider` marks someone a group's agent refuses before its audiences are
// read: they are told what they would be told of a group with no agent, so no
// reply says which groups exist.
const resolveAsker = async ({ setting, config, address, aiScope, access, groupId }) => {
  const refused = groupId ? GROUP_NOT_ADMITTED : NOT_ADMITTED;
  const outsider = groupId ? { ...refused, outsider: true } : refused;
  if (!aiScope) return outsider;
  if (resolveSessionAdminAddresses(config).has(lower(address))) {
    return { ok: true, answers: 'detailed', audience: 'admin' };
  }
  const gate = await access.sessionGate();
  if (!gate.ok) return gate.unavailable ? UNCHECKED : outsider;
  if (groupId) {
    const member = await access.admits({ match: 'any', conditions: [{ kind: 'worker_group', groupIds: [groupId] }] });
    if (member.outcome === 'unavailable') return UNCHECKED;
    if (!member.ok) return outsider;
  }
  for (const [index, audience] of setting.audiences.entries()) {
    const result = await access.admits(audience.who);
    if (result.outcome === 'unavailable') return UNCHECKED;
    if (result.ok) {
      const general = groupId && groupAgentsCeiling(config?.groupAgents) !== 'detailed';
      return { ok: true, answers: general ? 'general' : audience.answers, audience: index };
    }
  }
  return refused;
};

// Where the setting says so, someone who isn't an admin may ask only once they
// have stored an answer in the session, under the address they are signed in
// with: on the page, through the MCP or as an agent alike. Admins may always
// ask, to try the agent out. Whether they have answered is read from their own
// receipt store, one read; one that can't be read refuses, to be tried again.
// A group's agent obeys the session's setting as well as its own: a group may
// ask this of its members where the session doesn't, never waive it.
const requireAnswered = async ({ env, slug, setting, config, groupId, asker, address, deps }) => {
  const must = sessionAgentAskersMustHaveAnswered(setting) ||
    (!!groupId && sessionAgentAskersMustHaveAnswered(sessionAgentSettingOf(config?.sessionAgent)));
  if (!asker.ok || asker.audience === 'admin' || !must) return asker;
  const answered = await (deps.readResponderHasAnswered || readResponderHasAnswered)({ env, slug, responder: address });
  if (answered === null) return UNCHECKED;
  return answered ? asker : ANSWER_FIRST;
};

// The published results analysis as lines of plain text, without IDs.
const TEXT_FIELDS = ['overview', 'title', 'label', 'summary', 'description'];
export const resultsText = (artifact) => {
  const lines = [];
  const walk = (value) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== 'object' || value.available === false) return undefined;
    const own = TEXT_FIELDS.map((field) => trim(value[field])).filter(Boolean);
    if (own.length) lines.push(own.join(': '));
    return Object.values(value).forEach(walk);
  };
  walk(artifact?.sections);
  return lines.join('\n');
};

// The questions the published results cite, as the Results page shows them to
// its viewers: each with the text the results were built from. One an admin
// has since removed, in the session's settings or from the Storage panel
// (`hidden`), is left out.
export const resultsQuestions = ({ artifact, snapshot, config, hidden = [] }) => {
  const cited = new Set();
  const walk = (value) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== 'object' || value.available === false) return undefined;
    if (Array.isArray(value.questionIds)) value.questionIds.forEach((id) => cited.add(lower(id)));
    return Object.values(value).forEach(walk);
  };
  walk(artifact?.sections);
  const removed = new Set([...blockedQuestionIds(config), ...hidden].map(lower));
  return (Array.isArray(snapshot?.questions) ? snapshot.questions : [])
    .map((question) => ({ id: lower(question?.id), question: trim(question?.prompt) }))
    .filter(({ id, question }) => id && question && cited.has(id) && !removed.has(id));
};

const NO_RESULTS = Object.freeze({ text: '', questions: [] });

// Results reach an answer only for those who may see them on the page:
// viewers under the rule AI Views follow, and anyone listed to build results
// (admins and results admins) on any session.
const readVisibleResults = async ({ env, slug, config, address, scopes, deps }) => {
  if (!isListedResultsBuilder(config, address)) {
    if (!(deps.evaluateResultsAnalysisViewerEligibility || evaluateResultsAnalysisViewerEligibility)({ config })?.ok) return NO_RESULTS;
    for (const resource of ['generatedArtifacts', 'questions', 'responses']) {
      const access = await (deps.authorizeCloudflareStorageResourceRead || authorizeCloudflareStorageResourceRead)({
        env, config, slug, resource, requesterAddress: address, authScopes: scopes, deps,
      });
      if (!access?.ok) return NO_RESULTS;
    }
  }
  try {
    const published = await (deps.readPublishedResultsAnalysisArtifact || readPublishedResultsAnalysisArtifact)({
      env, slug, config, includeSnapshot: true, deps,
    });
    if (!published?.ok) return NO_RESULTS;
    const text = resultsText(published.artifact);
    // If what is hidden can't be read, the answer still reads the results and links no question.
    let questions = [];
    try {
      const index = getStorageIndexBinding(env);
      const hidden = typeof index?.list === 'function' ? await listHiddenStorageResourceIds({ index, slug, resource: 'questions' }) : [];
      questions = resultsQuestions({ ...published, config, hidden: [...hidden] });
    } catch {
      questions = [];
    }
    return { text, questions };
  } catch {
    return NO_RESULTS;
  }
};

// Every member's answer by question, as the session's own analysis reads them:
// latest per person, withheld and locked answers left out, with no names.
// Only answers from an address that hasn't opted out are used; one without an
// address couldn't have said either way, so it stays out. An answer to a
// question with set options is the options chosen, which the prompt counts;
// any other answer is what the person wrote.
// What a rating's numbers mean, such as "1 (Strongly agree) to 5 (Strongly disagree)".
const scaleText = ({ scale } = {}) => {
  if (!scale) return '';
  const end = (value, label) => (trim(label) && trim(label) !== String(value) ? `${value} (${trim(label)})` : `${value}`);
  return `${end(scale.min, scale.minLabel)} to ${end(scale.max, scale.maxLabel)}`;
};
// Someone who is not an admin gets nothing from a question fewer than
// `minAnswers` members answered: a count of one, or the one answer left when
// the asker keeps their own out, would be a single person's answer.
// The answer is `{ groups, questions, leftOut }`: the session's questions as
// its analysis reads them, and how many answers stayed out because their
// author opted out, how many because they have no address to opt out with,
// and how many questions for having too few answers.
export const TOO_MANY_STORED = Symbol('too many stored versions');
// The answers hold more text than a build reads at once.
export const TOO_LARGE_STORED = Symbol('stored answers too large');
// More reads than a build makes at once, for another reason.
export const TOO_MUCH_STORED = Symbol('too much stored to read');
// Past the 50,000 listed older answers is not past the 10,000 versions.
const LIMIT_SYMBOLS = { rows: TOO_MANY_STORED, answerBytes: TOO_LARGE_STORED, payloadBytes: TOO_LARGE_STORED };
const UNAVAILABLE = new Map([[TOO_MANY_STORED, 'too_many'], [TOO_LARGE_STORED, 'too_large'], [TOO_MUCH_STORED, 'too_much']]);
// With `writers`, each answer also says whose it is (`from`), for an export
// that shows it; the agent's own answers are never given that. With `ids`,
// each question says which it is, so an answer can link to it. With `members`
// (a group's agent), only an answer from one of those addresses is read at all:
// anyone else's is neither used nor counted, towards `minAnswers` or as left out.
export const readMemberAnswers = async ({ env, slug, config, optedOut, minAnswers = 1, writers = false, ids = false, members = null, deps }) => {
  // An export names each answer's writer, and a group's agent reads its members'
  // answers only, so each needs every answer; the Session Agent's own reading
  // takes exact counts and a sample of what was written where the session is
  // too large to read whole.
  const source = await (deps.loadWorkerCanonicalResultsAnalysisSource || loadWorkerCanonicalResultsAnalysisSource)({ env, slug, config, sample: writers || members ? false : 'written' });
  if (!source?.ok) {
    if (source?.reason !== 'results_analysis_snapshot_limit') return null;
    return Object.hasOwn(LIMIT_SYMBOLS, source.limit) ? LIMIT_SYMBOLS[source.limit] : TOO_MUCH_STORED;
  }
  const leftOut = { optedOut: 0, withoutAddress: 0, belowMinAnswers: 0 };
  const questions = source.snapshot.questions.map((question) => ({ ...question, scale: scaleText(question) }));
  // A sample is of the whole session's answers, so a reader held to some of them never reads one.
  if (source.tally && (writers || members)) return TOO_MUCH_STORED;
  if (source.tally) return await memberAnswersFromTally({ env, slug, source, questions, optedOut, minAnswers, ids }) || TOO_MANY_STORED;
  const byQuestion = new Map(questions.map((question) => [
    question.id,
    { id: lower(question.id), question: trim(question.prompt), scale: question.scale, counted: COUNTED_TYPES.has(question.type), answers: [] },
  ]));
  source.snapshot.responses.forEach((response) => {
    const from = source.participantAddresses?.get(response.participantId);
    const group = byQuestion.get(response.questionId);
    if (!group) return;
    if (members && !(from && members.has(from))) return;
    if (!from) {
      leftOut.withoutAddress += 1;
      return;
    }
    if (optedOut.has(from)) {
      leftOut.optedOut += 1;
      return;
    }
    const answer = memberAnswer(response, group.counted);
    if (answer.choices.length || answer.text) group.answers.push(writers ? { ...answer, from } : answer);
  });
  const answered = [...byQuestion.values()].filter((group) => group.answers.length);
  const kept = answered.filter((group) => group.answers.length >= minAnswers);
  leftOut.belowMinAnswers = answered.length - kept.length;
  return {
    groups: kept.map(({ id, question, scale, answers }) => ({ ...(ids ? { id } : {}), question, ...(scale ? { scale } : {}), answers })),
    questions,
    leftOut,
  };
};

/**
 * The addresses in one group, a page at a time, within what is left of
 * `budget`. A member without an address (one who joined through Telegram or
 * as an agent grant) can't be listed and is counted instead. Null when the
 * group can't be read just now. `light` takes each member from the list where
 * it says enough, in place of a read of every record.
 */
export const readGroupMembers = async ({ env, slug, sessionId, groupId, budget, light = false, deps }) => {
  const list = deps.listWorkerGroupMembers || listWorkerGroupMembers;
  const members = [];
  let withoutAddress = 0;
  for (let cursor = ''; ;) {
    const limit = Math.min(MAX_WORKER_GROUP_MEMBER_PAGE_SIZE, budget.left);
    if (limit < 1) return { groupId, members, withoutAddress, complete: false };
    let page = null;
    try {
      page = await list({ env, slug, sessionId, groupId, cursor, limit, ...(light ? { light } : {}) });
    } catch {
      return null;
    }
    // A group the rules name that no longer exists has no members.
    if (!page?.ok) return page?.status === 404 ? { groupId, members: [], withoutAddress: 0 } : null;
    const rows = Array.isArray(page.members) ? page.members : [];
    budget.left -= Math.max(1, rows.length);
    rows.forEach((member) => {
      const address = lower(member?.principal?.address);
      if (address) members.push(address);
      else withoutAddress += 1;
    });
    const next = trim(page.nextCursor);
    if (!next) return { groupId, members, withoutAddress };
    // A cursor that doesn't move on would list for ever.
    if (next === cursor) return null;
    cursor = next;
  }
};

// The most members a group's agent reads the list of for one question. A
// larger group's answers are not read, and the answer says so.
export const GROUP_AGENT_MEMBERS_READ = 2000;

// A group's agent reads answers from that group's members only: who they are
// now, by the group's own list. A list that can't be read, or isn't whole,
// reads no one's answers.
const readGroupAnswers = async ({ env, slug, config, groupId, deps, ...rest }) => {
  const group = await readGroupMembers({
    env, slug, groupId, deps, light: true, sessionId: resolveCanonicalWorkerSessionIdHex(config), budget: { left: GROUP_AGENT_MEMBERS_READ },
  });
  if (!group || group.complete === false) return null;
  return readMemberAnswers({ env, slug, config, deps, ...rest, members: new Set(group.members) });
};

// A file or link locked to this group, and under no other rule.
const lockedToGroup = (row, groupId) => row.payloadEncrypted !== true && (groupLockedIds(row.accessConditions) || []).includes(groupId);

// What each style reads, decided here and nowhere else. General: the
// session's context, the files open to everyone, and results the person may
// see. Detailed: every file they may read, and members' answers as well.
// Neither reads the answers or files of anyone who opted out; the published
// results, built from everyone's answers, are read as the Results page shows them.
// A group's agent (`groupId`) reads less, whoever asks, an admin included: of
// the files, those open to everyone and those locked to its group; of the
// answers, its group's members'; and no published results, which are built
// from every group's answers.
const gatherMaterial = async ({ env, slug, config, setting, address, scopes, asker, access, optedOut, contextLimits, groupId, deps }) => {
  const detailed = asker.answers === 'detailed';
  // A group's own setting may ask for more answers than the session's does,
  // never fewer: how few is the session's admins' to say, not a group's.
  const minAnswers = groupId
    ? Math.max(sessionAgentMinAnswers(setting), sessionAgentMinAnswers(sessionAgentSettingOf(config?.sessionAgent)))
    : sessionAgentMinAnswers(setting);
  const answersWanted = { env, slug, config, optedOut, deps, ids: true, minAnswers: asker.audience === 'admin' ? 1 : minAnswers };
  const [context, results, answers] = await Promise.all([
    loadParticipantContextSources({
      env, slug, config, deps, principal: lower(address), leaveOutUploaders: optedOut,
      totalChars: contextLimits.totalChars, itemChars: contextLimits.itemChars, maxSources: contextLimits.items,
      // A General asker reads the files open to everyone the session admits;
      // each read checks the session's own gate again, as a file read does.
      readable: groupId
        ? async (row) => (forEveryone(row, config) || lockedToGroup(row, groupId)) && access.canRead(row)
        : detailed ? access.canRead : async (row) => forEveryone(row, config) && access.canRead(row),
    }),
    groupId ? NO_RESULTS : readVisibleResults({ env, slug, config, address, scopes, deps }),
    !detailed ? { groups: [] } : groupId ? readGroupAnswers({ ...answersWanted, groupId }) : readMemberAnswers(answersWanted),
  ]);
  return {
    material: {
      sessionContext: config?.sessionContext, sources: context.sources, notRead: context.notRead, results: results.text, resultsQuestions: results.questions,
      answers: answers?.groups || [],
    },
    answersUnavailable: UNAVAILABLE.get(answers) || answers === null,
    contextLeftOut: context.leftOut,
    // The groups whose locked files this answer may draw on.
    lockedTo: [...new Set([...context.sources, ...context.notRead].filter((source) => !source.everyone).flatMap((source) => source.groupIds))].sort(),
  };
};

// The context items one answer's prompt held, in the order it held them, for
// the page to list. Every source among them passed this asker's own read
// check when the material was gathered, group locks included; the session's
// own links and notes are part of its public settings.
const TITLE_CHARS = 200;
const sourcesRead = ({ contextItems, material }) => {
  const { notes, links } = sessionContextNotes(material.sessionContext);
  return contextItems.flatMap(({ part, index }) => {
    if (part === 'links') return links[index] ? [{ kind: 'session-link', title: clip(trim(links[index].label) || trim(links[index].url), TITLE_CHARS), url: trim(links[index].url) }] : [];
    if (part === 'notes') return notes[index] ? [{ kind: 'session-note', title: clip(trim(notes[index]).replace(/\s+/g, ' '), 80) }] : [];
    const source = material.sources[index];
    if (!source) return [];
    return [{
      kind: source.kind === 'link' ? 'link' : 'file',
      title: clip(trim(source.title), TITLE_CHARS) || 'Untitled',
      ...(trim(source.url) ? { url: trim(source.url) } : {}),
      ...(source.readByAi ? { readByAi: true } : {}),
    }];
  });
};

// A price for an audience will be checked here, refusing with 402 until it
// is paid. It runs after the material is fixed, so paying never widens it.
const checkSessionAgentPayment = async () => ({ ok: true });

const PROXIES = { anthropic: 'proxyAnthropic', openai: 'proxyOpenAI', openrouter: 'proxyOpenRouter', custom: 'proxyCustomRPC', 'workers-ai': 'proxyWorkersAi' };
// Workers AI calls the Worker's own binding, so it needs no wiring through deps.
const DIRECT_PROXIES = { 'workers-ai': proxyWorkersAi };

const sessionAgentRequest = ({ messages, config, deps }) => (deps.normalizeAiRequestPayload || normalizeAiRequestPayload)({
  payload: {
    taskType: 'session-agent', messages,
    max_tokens: SESSION_AGENT_LIMITS.answerTokens, max_output_tokens: SESSION_AGENT_LIMITS.answerTokens,
  },
  config,
});

// The provider a question would go to. A session's own AI endpoint takes no
// request from someone who isn't signed in, here as on the Worker's other routes.
const answersSignedOut = ({ config, deps }) => sessionAgentRequest({ messages: [], config, deps }).provider !== 'custom';

const askAi = async ({ messages, config, secrets, address, scopes, env, headers, deps }) => {
  const { provider, payload } = sessionAgentRequest({ messages, config, deps });
  if (!isModelAllowed(payload.model, provider)) return { ok: false, status: 403, body: AI_MODEL_NOT_ALLOWED };
  const proxy = deps[PROXIES[provider]] || DIRECT_PROXIES[provider];
  if (!proxy) return { ok: false, status: 503, body: { error: 'The session’s AI provider can’t answer the Session Agent.' } };
  const response = await proxy({
    payload, config, secrets, env, baseHeaders: headers, ...(provider === 'custom' ? { auth: { address, scopes } } : {}),
  });
  const data = await response.json().catch(() => ({}));
  // Provider errors never reach the page as they are, and never as a 401,
  // which the page would take for its own sign-in failing.
  if (!response.ok) {
    return response.status === 429
      ? { ok: false, status: 429, body: { error: 'The session’s AI is busy. Try again shortly.' } }
      : { ok: false, status: 502, body: { error: 'The session’s AI couldn’t answer. Try again.' } };
  }
  const answer = clip(trim(data?.completion), SESSION_AGENT_LIMITS.answerChars);
  return answer ? { ok: true, answer } : { ok: false, status: 502, body: { error: 'The Session Agent gave no answer. Try again.' } };
};

// What the asker wants kept of this exchange: nothing unless the session
// stores chats and they asked for it, and their address only if they chose it.
const storeRequestOf = ({ body, setting, address }) => {
  const { store, attribution, name } = body || {};
  if (store !== undefined && typeof store !== 'boolean') return { error: 'Say whether to store this chat.' };
  if (attribution !== undefined && !['address', 'anonymous'].includes(attribution)) {
    return { error: 'A stored chat carries your address or no address.' };
  }
  if (name !== undefined && typeof name !== 'string') return { error: 'A name must be text.' };
  if (trim(name).length > SESSION_AGENT_LIMITS.nameChars) {
    return { error: `A name can be at most ${SESSION_AGENT_LIMITS.nameChars} characters.` };
  }
  if (!sessionAgentStoresChats(setting) || store !== true) return { keep: false };
  return { keep: true, by: attribution === 'address' && canOptOut(address) ? lower(address) : '', name: trim(name) };
};

// Stores one exchange the asker asked to keep. A question that may name
// someone is answered but not kept, and a failed write never fails the answer.
// The entry says whom the answer was fit for, because an answer can hold what
// only they may read: an admin's or results admin's (admins-only context,
// thinly answered questions, results not yet open), or a group's locked files.
const storeExchange = async ({ env, slug, request, question, reply, style, adminOnly, lockedTo, signedOut, groupId, deps }) => {
  if (namesSomeone(question)) return { stored: false, why: 'This chat wasn’t stored: the question holds an address, an email or a long number.' };
  const entry = {
    day: new Date(deps.now?.() ?? Date.now()).toISOString().slice(0, 10),
    answers: style,
    question,
    answer: reply,
    ...(adminOnly ? { scope: 'admin' } : {}),
    ...(!adminOnly && lockedTo.length ? { groups: lockedTo } : {}),
    // So an admin can tell a visitor's chats from members' with no address.
    ...(signedOut ? { signedOut: true } : {}),
    ...(request.by ? { by: request.by } : {}),
    ...(request.name ? { name: request.name } : {}),
  };
  let saved = null;
  try {
    // A group's agent's chats are kept under that group, apart from the session's and every other group's.
    saved = await (deps.callSessionAgentHistoryStore || callSessionAgentHistoryStore)(env, slug, 'add', { entry, ...(groupId ? { groupId } : {}) });
  } catch {
    saved = null;
  }
  if (saved?.ok) return { stored: true };
  return saved?.body?.reason === 'session_agent_history_off'
    ? { stored: false, why: 'This chat wasn’t stored: the session no longer records chats.' }
    : { stored: false, why: 'This chat couldn’t be stored just now.' };
};

const accessFor = ({ env, config, slug, address, scopes, deps }) =>
  createRequesterAccessChecks({ env, config, slug, requesterAddress: address, authScopes: scopes, deps });

// `signedOut` is `{ identity }` for someone not signed in: `address` is then
// empty and `scopes` are those a first sign-in would be given. They are
// admitted as that sign-in would be, get General answers whatever the audience
// says, and have no switches.
export const dispatchSessionAgentRoute = async ({ path, body, config, slug, address, env, headers, scopes, deps, signedOut = null } = {}) => {
  const json = (payload, status = 200) => deps.json(payload, status, headers);
  // Group: which agent this is. Everything below is the one agent's code; `groupId` is set only for a group's.
  const ofGroup = GROUP_AGENT_PATHS.includes(path);
  const groupId = ofGroup ? groupIdOf(body?.groupId) : undefined;
  // Membership needs a sign-in, so no one asks a group's agent without one.
  if (ofGroup && signedOut) return json(SIGN_IN_TO_ASK, 401);
  if (ofGroup && !groupId) return json({ error: 'Name the group whose agent this is.', reason: 'group_agent_group_required' }, 400);
  const isStatus = path.endsWith('/status');
  // A group's agent is set in the group's own record, where its admins change
  // it, and answers only in a session whose admins let groups have agents.
  let held = config?.sessionAgent;
  if (ofGroup && !groupAgentsCeiling(config?.groupAgents)) held = null;
  else if (ofGroup) {
    try {
      held = await (deps.readWorkerGroupAgent || readWorkerGroupAgent)({ env, slug, groupId, sessionId: resolveCanonicalWorkerSessionIdHex(config) });
    } catch {
      return json({ error: UNCHECKED.error }, 503);
    }
  }
  // A group with no agent is asked as one that admits no one, then refused
  // below exactly as an outsider to a group that has one.
  const absent = ofGroup && !sessionAgentSettingOf(held);
  const setting = absent ? { audiences: [] } : sessionAgentSettingOf(held);
  const noGroupAgent = () => (isStatus
    ? json({ on: false, answers: null, audience: null })
    : json({ error: 'This group has no agent.', reason: 'session_agent_off' }, 403));
  const store = deps.callSessionAgentOptOutStore || callOptOutStore;
  if (signedOut && (path === '/session-agent/opt-out' || path === '/session-agent/attribution')) {
    return json({ error: 'Sign in to change this.', reason: 'session_agent_sign_in_required' }, 401);
  }
  const openToThem = !signedOut || (sessionAgentOpenToAnyone(setting) && answersSignedOut({ config, deps }));
  if (path === '/session-agent/opt-out') {
    const saved = await store(env, slug, 'set', { address, optedOut: body?.optedOut });
    if (!saved.ok) return json({ error: saved.status === 400 ? saved.body?.error : OPT_OUTS_UNAVAILABLE }, saved.status === 400 ? 400 : 503);
    return json({ optedOut: saved.body.optedOut });
  }
  // Whether exports may show this person's address beside what they wrote and added.
  if (path === '/session-agent/attribution') {
    const saved = await store(env, slug, 'set-unattributed', { address, unattributed: body?.unattributed });
    if (!saved.ok) return json({ error: saved.status === 400 ? saved.body?.error : OPT_OUTS_UNAVAILABLE }, saved.status === 400 ? 400 : 503);
    return json({ unattributed: saved.body.unattributed });
  }
  if (!setting) {
    return isStatus
      ? json({ on: false, answers: null, audience: null })
      : json({ error: 'This session has no Session Agent.', reason: 'session_agent_off' }, 403);
  }
  // An ended session, or one with AI off, answers no one. Status still
  // answers, saying why in `closed`: each person's two switches stay theirs to
  // set for as long as the session's material can be exported.
  const ended = buildSessionEndedResponse({ config, headers, json: deps.json, now: deps.now });
  const aiOff = config?.scopes?.ai === false;
  // Status only decides what the page shows, so it reads the sign-in's
  // scopes; each question checks them afresh before anything is read.
  if (isStatus) {
    const closed = ended ? 'session_ended' : aiOff ? 'ai_disabled' : '';
    // A group's status is worked out even when closed, to tell its members from everyone else. With the
    // session's AI off no sign-in holds the AI scope, so there it is the rest that tells them apart.
    const [resolved, own] = await Promise.all([
      (closed && !ofGroup) || !openToThem ? { ok: false } : resolveAsker({
        setting, config, address, groupId, aiScope: scopes?.ai === true || (ofGroup && aiOff), access: accessFor({ env, config, slug, address, scopes, deps }),
      }).then((admitted) => requireAnswered({ env, slug, setting, config, groupId, asker: admitted, address, deps })),
      canOptOut(address) ? store(env, slug, 'read', { address }) : { ok: true, body: {} },
    ]);
    if (!resolved.ok && resolved.status === 503) return json({ error: resolved.error }, 503);
    if (!own.ok) return json({ error: OPT_OUTS_UNAVAILABLE }, 503);
    if (absent || resolved.outsider) return noGroupAgent();
    const asker = closed ? { ok: false } : resolved;
    return json({
      on: true,
      answers: asker.ok ? (signedOut ? 'general' : asker.answers) : null,
      audience: asker.ok ? asker.audience : null,
      optedOut: own.body.optedOut === true,
      // Only someone signed in with an address has an address to leave off.
      ...(canOptOut(address) ? { unattributed: own.body.unattributed === true } : {}),
      recording: sessionAgentStoresChats(setting),
      // Admitted but not answered yet, where only those who have answered may ask.
      ...(asker.reason === ANSWER_FIRST.reason ? { answerFirst: true } : {}),
      ...(closed ? { closed } : {}),
      ...(signedOut ? { signedOut: true } : {}),
    });
  }
  if (ended) return ended;
  if (aiOff) return json({ error: 'AI is turned off for this session.', reason: 'ai_disabled' }, 403);

  const question = trim(body?.question);
  if (!question) return json({ error: 'Ask a question.' }, 400);
  if (question.length > SESSION_AGENT_LIMITS.questionChars) {
    return json({ error: `A question can be at most ${SESSION_AGENT_LIMITS.questionChars} characters.` }, 400);
  }
  const storeRequest = storeRequestOf({ body, setting, address });
  if (storeRequest.error) return json({ error: storeRequest.error }, 400);
  let currentScopes = scopes;
  let asker = null;
  let countQuestion = null;
  if (signedOut) {
    // Admitted as a first sign-in would be, and only for General answers.
    if (!openToThem) return json(SIGN_IN_TO_ASK, 401);
    asker = await resolveAsker({
      setting, config, address, aiScope: scopes?.ai === true, access: accessFor({ env, config, slug, address, scopes, deps }),
    });
    // Signing in may admit them, through a group or an SBT, where this could not.
    if (!asker.ok) return asker.status === 503 ? json({ error: asker.error }, 503) : json(SIGN_IN_TO_ASK, 401);
    asker = { ...asker, answers: 'general' };
    countQuestion = () => countSignedOutQuestion({ env, slug, config, identity: signedOut.identity, deps, json });
  } else {
    // The /ai route's checks: the current AI scope, which every asker needs,
    // then its rate limit, counted once nothing below can refuse the question.
    const preflight = await deps.evaluateAuthenticatedRoutePreflight({
      scopes, scope: 'ai', route: 'ai', allowWithoutScope: true, config, env, slug, address, limit: resolveAiDailyLimit(config), headers,
      deps: { checkRateLimit: deps.checkRateLimit, computeScopesForLogin: deps.computeScopesForLogin, json: deps.json },
      countLater: true,
    });
    if (!preflight?.ok) return preflight?.response || json({ error: 'Current authorization check failed.' }, 403);
    currentScopes = { ...scopes, ai: preflight.tokenHasScope === true };
    asker = await requireAnswered({
      env, slug, setting, config, groupId, address, deps,
      asker: await resolveAsker({
        setting, config, address, groupId, aiScope: preflight.tokenHasScope === true,
        access: accessFor({ env, config, slug, address, scopes: currentScopes, deps }),
      }),
    });
    if ((absent || asker.outsider) && asker.status !== 503) return noGroupAgent();
    if (!asker.ok) return json({ error: asker.error, ...(asker.reason ? { reason: asker.reason } : {}) }, asker.status);
    countQuestion = () => preflight.count?.();
  }
  const access = accessFor({ env, config, slug, address, scopes: currentScopes, deps });
  const secretContext = await deps.resolveAuthenticatedRouteSecrets({
    env, slug, headers, deps: { getSessionSecrets: deps.getSessionSecrets, json: deps.json },
  });
  // Missing secrets come back as a 401, which the page would take for its sign-in.
  // Cloudflare's models need no key, so a session answering on them needs none stored.
  const { provider } = sessionAgentRequest({ messages: [], config, deps });
  const keyless = provider === WORKERS_AI_PROVIDER;
  // How much context this question reads: less on Cloudflare's model than on the session's own.
  const contextLimits = sessionAgentContextLimits(provider);
  if (!secretContext?.ok && !keyless) return json({ error: 'The session’s AI isn’t set up.' }, 503);

  // Who opted out is read on every question, so no answer goes ahead without it.
  const optOuts = await store(env, slug, 'list');
  if (!optOuts.ok) return json({ error: OPT_OUTS_UNAVAILABLE }, 503);
  const refused = await countQuestion();
  if (refused) return refused;
  const optedOut = new Set(optOuts.body.addresses);
  const { material, answersUnavailable, contextLeftOut, lockedTo } = await gatherMaterial({
    env, slug, config, setting, address, scopes: currentScopes, asker, access, optedOut, contextLimits, groupId, deps,
  });
  const payment = await (deps.checkSessionAgentPayment || checkSessionAgentPayment)({ audience: asker.audience, answers: asker.answers });
  if (!payment?.ok) return json({ error: payment?.error || 'This answer needs payment first.', reason: 'session_agent_payment_required' }, 402);
  const { messages, read, contextOmitted, contextCut, contextItems, related, relatedFrom } = buildSessionAgentMessages({
    setting, style: asker.answers, question, material, context: contextLimits,
  });
  const reply = await askAi({ messages, config, secrets: secretContext?.ok ? secretContext.secrets : {}, address, scopes: currentScopes, env, headers, deps });
  if (!reply.ok) return json(reply.body, reply.status);
  const kept = storeRequest.keep
    ? await storeExchange({
      env, slug, request: storeRequest, question, reply: reply.answer, style: asker.answers, lockedTo, groupId, deps, signedOut: !!signedOut,
      adminOnly: asker.audience === 'admin' || isListedResultsBuilder(config, address),
    })
    : null;
  // The session's saved links that aren't sources yet are read in the background,
  // started once the answer is ready so its page fetches never hold up this one's
  // own reads and provider call; a later answer has them.
  deps.readSessionLinks?.({ env, config, slug });
  const notes = [
    answersUnavailable === 'too_many'
      ? `Members’ answers weren’t read: this session stores more than ${RESULTS_ANALYSIS_SCAN_LIMITS.rows.toLocaleString('en-US')} question and answer versions, the most the Session Agent can read at once.`
      : answersUnavailable === 'too_large'
        ? 'Members’ answers weren’t read: together they hold more text than the Session Agent can read at once.'
        : answersUnavailable === 'too_much'
          ? 'Members’ answers weren’t read: there are more than the Session Agent can read at once.'
        : answersUnavailable ? 'Members’ answers couldn’t be read for this answer.' : '',
    // An item read only in part is context not read, as one left out is.
    contextLeftOut > 0 || contextOmitted > 0 || contextCut > 0
      ? `Some of the session’s context wasn’t read: the Session Agent reads at most ${contextLimits.totalChars.toLocaleString('en-US')} characters or ${contextLimits.items} items of it${
        contextLimits.itemChars < contextLimits.totalChars ? `, and ${contextLimits.itemChars.toLocaleString('en-US')} characters of any one` : ''}.`
      : '',
    kept?.why || '',
  ].filter(Boolean);
  return json({
    answer: reply.answer,
    answers: asker.answers,
    audience: asker.audience,
    read,
    // Which items the count is of, for someone signed in: they may read each
    // one. Someone not signed in is answered as a first sign-in would be, from
    // items the page may not list to a visitor, so they get the count alone.
    ...(signedOut ? {} : { sources: sourcesRead({ contextItems, material }) }),
    // The questions closest to the one asked, and whether they are ones whose
    // answers the prompt held or ones the published results cite.
    ...(related.length ? { questions: related, questionsFrom: relatedFrom } : {}),
    // Said whenever the session stores chats, so an asker knows what became of this one.
    ...(sessionAgentStoresChats(setting) ? { stored: kept?.stored === true } : {}),
    ...(notes.length ? { note: notes.join(' ') } : {}),
  });
};

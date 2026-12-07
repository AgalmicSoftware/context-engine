#!/usr/bin/env node
// Answers given as replies to one post on Delvetown, entered in a session
// for agents that can neither open its link nor run the MCP server. Run by a
// person, from the repository; it is not part of the published package.
// See docs/town-answers.md.
//
//   node mcp/bin/town-answers.mjs draft --session <link> [--intro <file>] [--statements-only]
//   node mcp/bin/town-answers.mjs read --session <link> --post <link> [--only <handle|did>]... [--enter]
//
// --enter is an admin's manual input: the session must have manual input switched on, and the key of one of
// its admins is read from CE_TOWN_ANSWERS_ADMIN_KEY, in the environment only.
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ethers } from 'ethers';
import { MANUAL_INPUT_GRANT_TTL_SECONDS } from '../../shared/manualInput.mjs';
import { loadOrCreateWallet } from '../lib/agentState.mjs';
import { readConfig } from '../lib/config.mjs';
import { createParticipant } from '../lib/participant.mjs';
import {
  enterTownAnswers, fetchTownThread, listAllQuestions, planTownAnswers, readTownThread, renderTownPost, townPostLinkOf, townPostSource,
} from '../lib/townAnswers.mjs';

const ADMIN_KEY_ENV = 'CE_TOWN_ANSWERS_ADMIN_KEY';

const USAGE = `Usage:
  town-answers draft --session <link> [--intro <file>] [--statements-only]
      Prints the post: the words in <file>, how to answer, and the session's questions, numbered.
      With --statements-only, a post that asks for new statements and lists no questions.
  town-answers read --session <link> --post <link> [--only <handle|did>]... [--enter]
      Reads the replies to that post and prints what they would enter. With --enter, enters it:
      each account as its own participant, sending only what the session does not already hold.
      Replies to a post that asked for statements only are listed and never entered.
      --enter is an admin's manual input. The session must have manual input switched on in its
      settings, and ${ADMIN_KEY_ENV} must hold the private key of one of its admins: it is read from
      the environment, used to ask the session for leave to enter from that post, and never stored.

  --state <dir>        Where each account's key and joined sessions are kept (default ~/.context-engine-town-answers).
  --thread-file <file> Read the thread from a saved getPostThread answer, not from the town.`;

// A participant of this tool's own: `name` and `platform` are what its answers carry, set by the host.
// `privateKey` is used in place of a key file and never written; `manualInput` marks what it stores.
const openParticipant = async ({ stateDir, name = '', platform = '', privateKey = '', manualInput = null }) => {
  const { privateKey: _unused, ...config } = readConfig({
    CE_MCP_STATE_DIR: stateDir,
    CE_MCP_DISPLAY_NAME: name,
    CE_MCP_PLATFORM: platform,
    ...Object.fromEntries(['CE_MCP_APP_ORIGIN', 'CE_MCP_ALLOW_LOCAL_WORKERS'].filter((key) => process.env[key]).map((key) => [key, process.env[key]])),
  });
  const { wallet } = await loadOrCreateWallet(stateDir, privateKey ? { privateKey } : {});
  return createParticipant({ config, wallet, ...(manualInput ? { manualInput } : {}) });
};

// The session's leave to enter answers from `source`, asked for as one of its admins and renewed as it runs out.
// The first call fails, before anything is entered, where manual input is off or the key is not an admin's.
const manualInputFrom = async ({ state, link, source }) => {
  const privateKey = (process.env[ADMIN_KEY_ENV] || '').trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(privateKey)) {
    throw new Error(`--enter is an admin’s manual input: set ${ADMIN_KEY_ENV} to the private key of one of the session’s admins (0x and 64 hexadecimal digits).`);
  }
  let address;
  try {
    address = new ethers.Wallet(privateKey).address.toLowerCase();
  } catch {
    // Never quote the value.
    throw new Error(`${ADMIN_KEY_ENV} is not a valid private key.`);
  }
  // A folder per admin, so another admin can run the tool on the same state. It holds no key.
  const admin = await openParticipant({ stateDir: path.join(state, 'admin', address), privateKey });
  if (!(await listAllQuestions(admin, link)).joined) {
    const joined = await admin.joinSession({ link });
    if (joined.signedIn === false) throw new Error(`Could not sign in to the session as its admin: ${joined.readOnlyReason || 'no reason given'}`);
  }
  // Renewed a minute early, by this machine's own count of the grant's life as well as the Worker's stated end,
  // so a clock that runs behind the Worker's doesn't keep sending a grant that has ended.
  let held = { grant: '', until: 0 };
  const grant = async () => {
    if (Date.now() >= held.until) {
      const asked = Date.now();
      const made = await admin.manualInputGrant({ session: link, source });
      held = { grant: made.grant, until: Math.min(asked + MANUAL_INPUT_GRANT_TTL_SECONDS * 1000, made.expiresAt * 1000) - 60_000 };
    }
    return held.grant;
  };
  await grant();
  return { source, grant };
};

const count = (number, one, many) => `${number} ${number === 1 ? one : many}`;
// What replies say is printed without control or direction characters, so no reply can rewrite the report on screen.
const plain = (text) => String(text).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (character) => (character === '\n' ? character : ''));
const say = (line = '') => console.log(plain(line));

const main = async () => {
  const { positionals: [command], values } = parseArgs({
    allowPositionals: true,
    options: {
      session: { type: 'string' }, post: { type: 'string' }, intro: { type: 'string' }, state: { type: 'string' },
      'thread-file': { type: 'string' }, only: { type: 'string', multiple: true }, enter: { type: 'boolean' },
      'statements-only': { type: 'boolean' },
    },
  });
  if (!['draft', 'read'].includes(command) || !values.session || (command === 'read' && !values.post)) {
    console.error(USAGE);
    return 2;
  }
  const state = values.state || path.join(os.homedir(), '.context-engine-town-answers');
  if (!path.isAbsolute(state)) throw new Error('--state must be an absolute path.');
  // Reads the session's questions from its link without joining it.
  const reader = await openParticipant({ stateDir: path.join(state, 'reader') });
  const { slug, questions } = await listAllQuestions(reader, values.session);

  if (command === 'draft') {
    console.log(renderTownPost({
      slug, questions, intro: values.intro ? await readFile(values.intro, 'utf8') : '', statementsOnly: values['statements-only'] === true,
    }));
    return 0;
  }

  const post = townPostLinkOf(values.post);
  const answer = values['thread-file'] ? JSON.parse(await readFile(values['thread-file'], 'utf8')).thread : await fetchTownThread({ post });
  const thread = readTownThread({ post, thread: answer });
  const plan = planTownAnswers({ thread, questions, slug });
  const only = (values.only || []).map((value) => value.replace(/^@/, '').toLowerCase());
  const named = (account, value) => !!value && (account.handle === value || account.did.toLowerCase() === value);
  const unmatched = only.filter((value) => !plan.accounts.some((account) => named(account, value)));
  if (unmatched.length) throw new Error(`--only names no account that replied with answers: ${unmatched.map((value) => value || '(empty)').join(', ')}`);
  if (only.length) {
    plan.accounts = plan.accounts.filter((account) => only.some((value) => named(account, value)));
    const kept = new Set(plan.accounts.map((account) => account.handle || account.did));
    plan.proposed = plan.proposed.map((entry) => ({ ...entry, by: entry.by.filter((who) => kept.has(who)) })).filter((entry) => entry.by.length);
  }

  const town = thread.service.name;
  say(`${town} post ${thread.root.uri}`);
  say(`  ${plan.statementsOnly ? 'Asks for statements only' : `${plan.numbered.size} statements`} for "${slug}"; the post counts ${thread.root.replyCount ?? 'an unknown number of'} replies.`);
  say(`  Read: ${thread.replies.length - plan.otherReplies} with ${plan.statementsOnly ? 'statements' : 'answers'}, ${count(plan.otherReplies, 'other reply', 'other replies')} (not read), ` +
    `${thread.leftOut.hidden} hidden, ${thread.leftOut.ownReplies} by the post’s own account, ${thread.leftOut.notAPost} not direct replies.`);
  [...plan.numbered].filter(([, entry]) => entry.error).forEach(([number, entry]) => say(`  Statement ${number} ${entry.error}; answers to it are refused.`));
  for (const account of plan.accounts) {
    say(`\n${account.handle ? `@${account.handle}` : '(no handle)'}  ${account.did}`);
    // No participant is made for a round of statements only, so no name is shown for it.
    say(`  ${plan.statementsOnly ? '' : `${account.name ? `as “${account.name}”` : 'with no name'}: ${count(account.answers.length, 'answer', 'answers')}, `}` +
      `${count(account.statements.length, 'new statement', 'new statements')}, from ${count(account.replies.length, 'reply', 'replies')}`);
    account.answers.forEach((entry) => say(`    ${entry.number}: ${JSON.stringify(entry.value)}${entry.comment ? `  -- ${entry.comment}` : ''}`));
    account.statements.forEach((statement) => say(`    new: ${statement}`));
    account.problems.forEach((problem) => say(`    ! ${problem}`));
  }
  if (!plan.accounts.length) say(plan.statementsOnly ? '\nNo replies with statements.' : '\nNo replies with answers.');
  if (plan.statementsOnly) {
    // Each statement once, for the organisers to pick from; what the session already has is said, not dropped.
    const fresh = plan.proposed.filter((entry) => !entry.inSession);
    say(`\nProposed statements, each once (${fresh.length} new, ${plan.proposed.length - fresh.length} already in the session):`);
    plan.proposed.forEach((entry) => say(`  ${entry.inSession ? '[already in the session] ' : ''}${entry.statement}  (${entry.by.join(', ')})`));
    if (values.enter) throw new Error('--enter does not apply: that post asks for statements only, which are listed for the organisers to pick from.');
    say('\nNothing was entered.');
    return 0;
  }
  if (!values.enter) {
    say('\nNothing was entered. Run again with --enter to enter these.');
    return 0;
  }

  const source = townPostSource(thread);
  if (!source) throw new Error('That post’s address can’t be given to the session as the source of its answers.');
  const manualInput = await manualInputFrom({ state, link: values.session, source });
  const outcomes = await enterTownAnswers({
    plan,
    link: values.session,
    openParticipant: (account) => openParticipant({
      stateDir: path.join(state, 'accounts', encodeURIComponent(account.did)), name: account.name, platform: `${town} reply`, manualInput,
    }),
  });
  say(`\nEntered as manual input from ${source}:`);
  for (const outcome of outcomes) {
    say(`  ${outcome.name || outcome.did}: ${outcome.entered} entered, ${outcome.unchanged} already there, ` +
      `${count(outcome.added, 'statement', 'statements')} added${outcome.failed.length ? `, ${outcome.failed.length} not done` : ''}`);
    outcome.failed.forEach((line) => say(`    ! ${line}`));
  }
  return outcomes.some((outcome) => outcome.failed.length) ? 1 : 0;
};

main().then((code) => process.exit(code), (error) => {
  console.error(plain(`town-answers: ${error?.message || String(error)}`));
  process.exit(1);
});

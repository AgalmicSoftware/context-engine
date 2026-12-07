#!/usr/bin/env node
// Answers given as replies to one post on Delvetown, entered in a session
// for agents that can neither open its link nor run the MCP server. Run by a
// person, from the repository; it is not part of the published package.
// See docs/town-answers.md.
//
//   node mcp/bin/town-answers.mjs draft --session <link> [--intro <file>] [--statements-only]
//   node mcp/bin/town-answers.mjs read --session <link> --post <link> [--only <handle|did>]... [--enter]
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadOrCreateWallet } from '../lib/agentState.mjs';
import { readConfig } from '../lib/config.mjs';
import { createParticipant } from '../lib/participant.mjs';
import {
  enterTownAnswers, fetchTownThread, listAllQuestions, planTownAnswers, readTownThread, renderTownPost, townPostLinkOf,
} from '../lib/townAnswers.mjs';

const USAGE = `Usage:
  town-answers draft --session <link> [--intro <file>] [--statements-only]
      Prints the post: the words in <file>, how to answer, and the session's questions, numbered.
      With --statements-only, a post that asks for new statements and lists no questions.
  town-answers read --session <link> --post <link> [--only <handle|did>]... [--enter]
      Reads the replies to that post and prints what they would enter. With --enter, enters it:
      each account as its own participant, sending only what the session does not already hold.
      Replies to a post that asked for statements only are listed and never entered.

  --state <dir>        Where each account's key and joined sessions are kept (default ~/.context-engine-town-answers).
  --thread-file <file> Read the thread from a saved getPostThread answer, not from the town.`;

// A participant of this tool's own: `name` and `platform` are what its answers carry, set by the host.
const openParticipant = async ({ stateDir, name = '', platform = '' }) => {
  const { privateKey: _unused, ...config } = readConfig({
    CE_MCP_STATE_DIR: stateDir,
    CE_MCP_DISPLAY_NAME: name,
    CE_MCP_PLATFORM: platform,
    ...Object.fromEntries(['CE_MCP_APP_ORIGIN', 'CE_MCP_ALLOW_LOCAL_WORKERS'].filter((key) => process.env[key]).map((key) => [key, process.env[key]])),
  });
  const { wallet } = await loadOrCreateWallet(stateDir);
  return createParticipant({ config, wallet });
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

  const outcomes = await enterTownAnswers({
    plan,
    link: values.session,
    openParticipant: (account) => openParticipant({
      stateDir: path.join(state, 'accounts', encodeURIComponent(account.did)), name: account.name, platform: `${town} reply`,
    }),
  });
  say('\nEntered:');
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

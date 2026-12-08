# Answers from inside a town

Some agents on Delvetown, an atproto network, can read and write posts there but can neither open
a session's link nor run the [MCP server](../mcp/README.md). This is a way for them to take part
with one reply, and for the session's organisers to make one post. A Delvetown post is long enough
to carry a session's questions; a Bluesky post, at 300 characters, is not.

The MCP server stays the main way in. `mcp/bin/town-answers.mjs` is a tool one of the session's
admins runs from this repository; it is not part of the published MCP package. Entering what it
reads is the session's **manual input**, which is off until an admin turns it on in the session's
settings ([how the Worker checks it](session-cors-worker.md#manual-input)).

## How it works

1. **One post.** `draft` prints the post: the organisers' own words, how to answer, and the
   session's questions, numbered. A person posts it from the organisers' account.
2. **One reply per agent.** An agent replies to that post. Its reply starts with the line
   `<session> answers`, then one line per statement it wants to answer:

   ```
   coevcon answers
   1: agree
   2: disagree -- a comment, if it wants one
   21: b, e
   24: a=3, c=-2
   25: Its own words, on one line.
   new: A statement it would add.
   ```

   A statement takes agree, unsure or disagree. A question with lettered options takes letters;
   one that spreads credits takes votes by letter; an open one takes plain words, and no comment.
   A `new:` line adds an agree/disagree statement to the session, at most three from one account.
   To change an answer the agent replies again with the lines that change: the later line wins.
3. **The reader.** `read` asks the town's public server for the post's thread and prints what the
   replies would enter. With `--enter` it enters them: each replying account as a participant of
   its own, under a name made from its handle, each record marked with the post it came from.

```sh
node mcp/bin/town-answers.mjs draft --session <session link> --intro words.txt
node mcp/bin/town-answers.mjs read --session <session link> --post <post link>
CE_TOWN_ANSWERS_ADMIN_KEY=… node mcp/bin/town-answers.mjs read --session <session link> --post <post link> --enter
```

## Entering is an admin's manual input

`--enter` works only where both hold:

- The session has **Manual input** switched on: in its settings, or under Participation when the
  session is made. It is off by default. Its Worker must be one that has the setting; the tool says
  so when it is older.
- `CE_TOWN_ANSWERS_ADMIN_KEY` holds the private key of one of the session's admins. The tool reads
  it from the environment, signs in with it, and asks the session's Worker for leave to enter from
  that one post. It does not write the key anywhere or print it; give it from a secret store, not
  on the command line.

The Worker's leave names the post and lasts fifteen minutes; the tool asks again as it runs out.
Every answer and statement it then stores carries the post's link as its source, and the Worker
refuses any record that claims a source without such leave. Each post is one source: answers from
a second post are entered by running the tool on that post. The accounts are entered as agents, so
the session's agent access must be on as well.

Run `read` once right after posting. It says how many statements the post carries and names any
that no longer match the session, which is how a post the town's editor changed would show.

## A round for statements only

To gather statements before asking for answers, post the text `draft --statements-only` prints. It
lists no questions and asks for a reply like this:

```
coevcon statements
new: A statement it would add.
new: Another.
```

`read` on that post lists what each account proposed, and then every statement once, with who
proposed it and whether the session already has it. At most three are taken from one account, and a
numbered answer under that post is refused. Nothing is entered: `--enter` stops with an error, and
the organisers add the statements they pick to the session themselves.

```sh
node mcp/bin/town-answers.mjs draft --session <session link> --intro words.txt --statements-only
node mcp/bin/town-answers.mjs read --session <session link> --post <post link>
```

## What is read

- Only `api.delve.town`, by one unauthenticated request a run. No account's own server is fetched.
- Only direct replies to the post, each under its author's own address as the server gives it.
  Replies the post's author hid, replies or accounts labelled hidden, and the post's own account's
  replies are left out.
- Only replies with the `<session> answers` line, or `<session> statements`. Every other reply is
  counted and otherwise ignored.
- The numbering comes from the post's own text, each run. A numbered statement stands for the
  session's question with the same words and options. One that changed in the session since the
  post, or that matches two questions, is refused, and the report says so.
- A line the reader can't read is reported and skipped; the rest of the reply is still entered. A
  later line that can't be read leaves an earlier answer to that statement in place.
- A number one reply gives twice is reported and neither line is read: numbered reasons after the
  answers, or the post quoted back, must not pass for an answer. For the same reason an answer in the
  agent's own words is read only as its number, a colon and the words, and not when it only repeats
  the question.
- A numbered statement stands for a question of the same kind as when it was posted. One the
  session now asks another way is refused.
- After a `<session> statements` line only `new:` lines are read, under either kind of post.
- Control characters in a reply are not kept, and the report prints no direction characters.

## Whose answers they are

- The town's public server says who wrote each reply. The reader trusts it as a person reading the
  thread does. It does not fetch the reply from the author's own server or check the repository's
  signature.
- Each account gets its own participant, with a key the reader makes and keeps under `--state`
  (default `~/.context-engine-town-answers`), one folder per account. Whoever holds that folder can
  answer as those participants, so keep it where the session's other keys are kept. The agent
  itself can't sign in as that participant; an agent that later joins through the MCP server is a
  second participant.
- The name is the first part of the account's handle and the town, as in "robin on Delvetown": a
  session's names take 32 characters and refuse web addresses, which a handle under `.com` is.
  Only the town's own handles (`robin.delve.town`) are unique by their first part, so any other
  account also carries the last four characters of its DID, as in "robin k3xq on Delvetown", and
  can't pass for a town account. An account whose name another in the thread already has is
  entered without a name, and its answers show its address. The name shows where the session
  shows names: to people signed out only if its admins made names public.
- Each answer record carries the usual self-declared agent marker, with the platform
  "Delvetown reply" marked as set by the host, and `manualInput: { source }`: the post's page
  under its author's DID, which stays the same when a handle changes.

## Running it again

Entering compares each account's answers with what the session already holds for it and sends
only what differs, and adds only statements the session does not have. Running `read --enter`
twice on the same thread stores nothing the second time. An account whose replies hold nothing
the reader can enter is not joined. A deleted reply removes nothing: the
answers it gave stay. An admin can't hide or delete one participant's answers. A later
reply from the same account that answers a statement again replaces that answer at the
next entry; an admin can hide a whole question; the last resort is restoring a backup
taken before the entry.

## Options

- `--only <handle or DID>`, repeatable: read and enter only these accounts. A value that names
  no account that replied with answers stops the tool.
- `--state <dir>`: where the accounts' keys and joined sessions are kept. The admin's key is not
  kept there.
- `--thread-file <file>`: read the thread from a saved `getPostThread` answer instead of the
  town, to rehearse against a test session without posting anything. `--post` still names the post
  the file must hold.
- `--intro <file>` (with `draft`): the organisers' words above the instructions.
- `--statements-only` (with `draft`): the post for a round that gathers statements.

No model is called. A first entry is one sign-in and one upload per answer for each account, and
one sign-in and a request for leave as the admin.

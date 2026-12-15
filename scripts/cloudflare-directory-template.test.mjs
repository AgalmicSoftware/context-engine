import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import reserved from '../known-sessions.json' with { type: 'json' };
import { buildDirectoryTemplate } from './cloudflare-directory-template.mjs';

const workerRequire = createRequire(new URL('../workers/sessionCorsWorker/package.json', import.meta.url));
const { Miniflare } = workerRequire('miniflare');

test('standalone directory reserves built-ins and publishes only listed addresses in local D1', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ce-directory-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await buildDirectoryTemplate(dir);
  const read = (file) => readFile(join(dir, file), 'utf8');
  const config = JSON.parse(await read('wrangler.jsonc'));
  const script = await read(config.main);
  for (const session of Object.values(reserved)) {
    assert.ok(!script.includes(session.worker));
    assert.ok(!script.includes(session.sessionId));
  }

  const listed = { worker: 'https://ce-one.team.workers.dev', sessionId: '0x' + 'ab'.repeat(16) };
  const link = { worker: 'https://ce-two.team.workers.dev', sessionId: '0x' + 'cd'.repeat(16) };
  const proofs = new Map([
    [listed.worker + '/session-config?slug=town&directory=1', { ...listed, slug: 'town', mode: 'listed' }],
    [link.worker + '/session-config?slug=club&directory=1', { ...link, slug: 'club', mode: 'link' }],
  ]);
  const mf = new Miniflare({
    modules: true,
    script,
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    d1Databases: config.d1_databases.map(({ binding }) => binding),
    outboundService: (request) => Response.json(proofs.get(request.url) ?? null),
  });
  try {
    const db = await mf.getD1Database('DB');
    for (const sql of (await read('schema.sql')).split(';')) {
      if (sql.trim()) await db.prepare(sql).run();
    }
    const send = (path, claim) => mf.dispatchFetch('https://directory.example/v1/' + path, claim && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(claim),
    });
    for (const slug of Object.keys(reserved)) {
      assert.equal((await send('sessions/' + slug)).status, 409);
    }
    assert.equal((await send('sessions/town', listed)).status, 200);
    assert.equal((await send('sessions/club', link)).status, 200);
    assert.deepEqual(await (await send('sessions/club')).json(), link);
    assert.deepEqual(await (await send('listed')).json(), [{ ...listed, slug: 'town' }]);
  } finally {
    await mf.dispose();
  }
});

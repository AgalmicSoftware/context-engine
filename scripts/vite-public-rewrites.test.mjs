import test from 'node:test';
import { PassThrough } from 'node:stream';
import { text } from 'node:stream/consumers';
import assert from 'node:assert/strict';
import viteConfig, {directoryHostingRules} from '../client/vite.config.mjs';

test('each self-hosted directory uses its own Worker and only configured hosts announce discovery',()=>{
  const route='/session-directory/* https://ce-session-directory.agalmic.workers.dev/:splat 200\n/* /index.html 200\n';
  const headers='/known-sessions.json\n  X-CE-Session-Directory: v1\n';
  const target='https://my-directory.team.workers.dev';
  const site=directoryHostingRules(route,headers,target,'https://team.test');
  assert.equal(site.redirects,'/session-directory/* '+target+'/:splat 200\n/* /index.html 200\n');
  assert.equal(site.headers,headers);
  assert.deepEqual(directoryHostingRules(route,headers,'','https://team.test'),{redirects:'/* /index.html 200\n',headers:''});
  assert.equal(directoryHostingRules(route,headers,'','https://contextengine.sh').redirects,route);
  const fork=directoryHostingRules(route.replaceAll('\n','\r\n'),headers.trimEnd().replaceAll('\n','\r\n'),'','');
  assert.doesNotMatch(fork.redirects,/agalmic/);
  assert.equal(fork.headers,'');
  assert.throws(()=>directoryHostingRules(route,headers,'https://bad.host/inject',''));
});

const plugins = viteConfig({ mode: 'production' }).plugins.flat();
const rewritesPlugin = plugins.find((plugin) => plugin?.name === 'ce-public-rewrites');

// Runs a request URL through the plugin's middleware on a dev or preview server.
const rewrite = (hook, url) => {
  let middleware;
  rewritesPlugin[hook]({ middlewares: { use: (handler) => (middleware = handler) } });
  const req = { url };
  let nextCalls = 0;
  middleware(req, {}, () => (nextCalls += 1));
  assert.equal(nextCalls, 1, url);
  return req.url;
};

test('the dev and preview servers serve the guide for AI agents at /skill.md, as Netlify does', () => {
  for (const hook of ['configureServer', 'configurePreviewServer']) {
    assert.equal(rewrite(hook, '/skill.md'), '/agent-guide.md');
    assert.equal(rewrite(hook, '/skill.md?from=agent'), '/agent-guide.md?from=agent');
    // Wildcard rules, such as the SPA fallback, stay with each server's own handling.
    for (const url of ['/agent-guide.md', '/skill.md/more', '/session/demo-sh', '/.well-known/x', '/']) {
      assert.equal(rewrite(hook, url), url);
    }
  }
});

test('policy links serve their HTML in development and leave application routes to Vite', async () => {
  const assets = plugins.find((plugin) => plugin?.name === 'ce-public-assets-compatibility');
  let serve;
  assets.configureServer({ middlewares: { use: (handler) => (serve = handler) } });
  for (const [url, title] of [['/privacy/?lang=en', 'Privacy Policy'], ['/terms/', 'Terms of Service']]) {
    const res = new PassThrough();
    res.setHeader = (name, value) => assert.deepEqual([name, value], ['Content-Type', 'text/html; charset=utf-8']);
    serve({ url }, res, () => assert.fail(`Unexpected app fallback for ${url}`));
    assert.ok((await text(res)).includes(`<h1>${title}</h1>`));
  }
  for (const url of ['/', '/about/', '/session/new/']) {
    let fellThrough = false;
    serve({ url }, {}, () => { fellThrough = true; });
    assert.ok(fellThrough, url);
  }
});

test('the dev server rewrites before it serves public files', () => {
  const names = plugins.map((plugin) => plugin?.name);
  assert.ok(names.includes('ce-public-rewrites'));
  assert.ok(names.indexOf('ce-public-rewrites') < names.indexOf('ce-public-assets-compatibility'));
});

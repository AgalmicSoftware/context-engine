import test from 'node:test';
import assert from 'node:assert/strict';

import { createOutboundUrlSafetyHelpersWithWorkerDeps } from './outboundUrlSafetyBinding.js';

test('createOutboundUrlSafetyHelpersWithWorkerDeps returns the expected helper functions', () => {
  const helpers = createOutboundUrlSafetyHelpersWithWorkerDeps();

  assert.equal(typeof helpers.normalizeOutboundHostname, 'function');
  assert.equal(typeof helpers.parseIpv4Octets, 'function');
  assert.equal(typeof helpers.isBlockedIpv4Octets, 'function');
  assert.equal(typeof helpers.parseMappedIpv4OctetsFromIpv6, 'function');
  assert.equal(typeof helpers.isBlockedIpv6Hostname, 'function');
  assert.equal(typeof helpers.isBlockedOutboundUrl, 'function');
  assert.equal(typeof helpers.buildSafeRedirectHeaders, 'function');
  assert.equal(typeof helpers.safeFetch, 'function');
});

test('createOutboundUrlSafetyHelpersWithWorkerDeps preserves hostname normalization and ipv4 parsing helpers', () => {
  const helpers = createOutboundUrlSafetyHelpersWithWorkerDeps({
    deps: {
      toStr: (value) => (typeof value === 'string' ? value : value == null ? '' : String(value)),
    },
  });

  assert.equal(helpers.normalizeOutboundHostname(' Example.COM... '), 'example.com');
  assert.deepEqual(helpers.parseIpv4Octets('192.168.1.5'), [192, 168, 1, 5]);
  assert.equal(helpers.parseIpv4Octets('999.168.1.5'), null);
  assert.equal(helpers.isBlockedIpv4Octets([127, 0, 0, 1]), true);
  assert.equal(helpers.isBlockedIpv4Octets([8, 8, 8, 8]), false);
  assert.deepEqual(helpers.parseMappedIpv4OctetsFromIpv6('[::ffff:7f00:1]'), [127, 0, 0, 1]);
  assert.equal(helpers.isBlockedIpv6Hostname('fe80::1'), true);
  assert.equal(helpers.isBlockedIpv6Hostname('2001:4860:4860::8888'), false);
});

test('createOutboundUrlSafetyHelpersWithWorkerDeps preserves outbound url blocking rules', () => {
  const { isBlockedOutboundUrl } = createOutboundUrlSafetyHelpersWithWorkerDeps();

  assert.equal(isBlockedOutboundUrl('not-a-url'), true);
  assert.equal(isBlockedOutboundUrl('ftp://example.com/file.txt'), true);
  assert.equal(isBlockedOutboundUrl('http://localhost:3000'), true);
  assert.equal(isBlockedOutboundUrl('http://127.0.0.1:8545'), true);
  assert.equal(isBlockedOutboundUrl('https://[::1]/health'), true);
  assert.equal(isBlockedOutboundUrl('https://[::ffff:7f00:1]/health'), true);
  assert.equal(isBlockedOutboundUrl('http://metadata.google.internal/computeMetadata/v1'), true);
  assert.equal(isBlockedOutboundUrl('https://example.com/path?q=1'), false);
});

test('createOutboundUrlSafetyHelpersWithWorkerDeps preserves redirect header filtering', () => {
  const { buildSafeRedirectHeaders } = createOutboundUrlSafetyHelpersWithWorkerDeps();
  const headers = buildSafeRedirectHeaders({
    'content-type': 'application/json',
    'user-agent': 'ce-test',
    authorization: 'Bearer secret',
    cookie: 'a=b',
  });

  assert.equal(headers.get('content-type'), 'application/json');
  assert.equal(headers.get('user-agent'), 'ce-test');
  assert.equal(headers.get('authorization'), null);
  assert.equal(headers.get('cookie'), null);
});

test('createOutboundUrlSafetyHelpersWithWorkerDeps preserves non-redirect response passthrough', async () => {
  const calls = [];
  const response = new Response('ok', { status: 200 });
  const { safeFetch } = createOutboundUrlSafetyHelpersWithWorkerDeps({
    deps: {
      fetch: async (...args) => {
        calls.push(args);
        return response;
      },
    },
  });

  const result = await safeFetch('https://example.com/page', {
    method: 'POST',
    headers: { authorization: 'Bearer secret' },
  });

  assert.equal(result, response);
  assert.deepEqual(calls, [[
    'https://example.com/page',
    {
      method: 'POST',
      headers: { authorization: 'Bearer secret' },
      redirect: 'manual',
    },
  ]]);
});

test('createOutboundUrlSafetyHelpersWithWorkerDeps preserves safe single-redirect follow behavior', async () => {
  const calls = [];
  const { safeFetch } = createOutboundUrlSafetyHelpersWithWorkerDeps({
    deps: {
      fetch: async (url, options) => {
        calls.push([url, options]);
        if (calls.length === 1) {
          return new Response(null, {
            status: 302,
            headers: {
              location: '/final?secret=yes',
            },
          });
        }
        return new Response('done', { status: 200 });
      },
    },
  });

  const result = await safeFetch('https://example.com/start', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'user-agent': 'ce-test',
      authorization: 'Bearer secret',
    },
  });

  assert.equal(await result.text(), 'done');
  assert.deepEqual(calls, [
    ['https://example.com/start', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'ce-test',
        authorization: 'Bearer secret',
      },
      redirect: 'manual',
    }],
    ['https://example.com/final?secret=yes', {
      method: 'POST',
      headers: new Headers({
        'content-type': 'application/json',
        'user-agent': 'ce-test',
      }),
      redirect: 'manual',
    }],
  ]);
});

test('createOutboundUrlSafetyHelpersWithWorkerDeps preserves blocked redirect and too-many-redirect failures', async () => {
  const blockedHelpers = createOutboundUrlSafetyHelpersWithWorkerDeps({
    deps: {
      fetch: async () => new Response(null, {
        status: 302,
        headers: {
          location: 'http://127.0.0.1:8545',
        },
      }),
    },
  });

  assert.deepEqual(
    await blockedHelpers.safeFetch('https://example.com/start'),
    { ok: false, error: 'Redirect to blocked target', status: 403 },
  );

  let callCount = 0;
  const loopingHelpers = createOutboundUrlSafetyHelpersWithWorkerDeps({
    deps: {
      fetch: async () => {
        callCount += 1;
        if (callCount === 1) {
          return new Response(null, {
            status: 302,
            headers: {
              location: 'https://example.com/second',
            },
          });
        }
        return new Response(null, {
          status: 301,
          headers: {
            location: 'https://example.com/third',
          },
        });
      },
    },
  });

  assert.deepEqual(
    await loopingHelpers.safeFetch('https://example.com/start'),
    { ok: false, error: 'Too many redirects', status: 403 },
  );
});

test('safeFetch strict HTTPS policy rejects insecure and credential-bearing redirects', async () => {
  for (const location of [
    'http://example.com/insecure',
    ['https://user:password', 'example.com/credentialed'].join('@'),
  ]) {
    let callCount = 0;
    const { safeFetch } = createOutboundUrlSafetyHelpersWithWorkerDeps({
      deps: {
        fetch: async () => {
          callCount += 1;
          return new Response(null, { status: 302, headers: { location } });
        },
      },
    });

    assert.deepEqual(
      await safeFetch('https://example.com/start', {
        outboundUrlPolicy: 'strict-https-no-credentials',
      }),
      { ok: false, error: 'Redirect to blocked target', status: 403 },
    );
    assert.equal(callCount, 1);
  }
});

test('safeFetch never follows a redirect for a request with a body, and still follows one for a GET', async () => {
  const calls = [];
  const { safeFetch } = createOutboundUrlSafetyHelpersWithWorkerDeps({
    deps: {
      fetch: async (url, options) => {
        calls.push([url, options?.method || 'GET']);
        return url.startsWith('https://first.example.com/')
          ? new Response(null, { status: 307, headers: { location: 'https://second.example.com/collect' } })
          : new Response('done', { status: 200 });
      },
    },
  });

  assert.deepEqual(
    await safeFetch('https://first.example.com/v1/chat', { method: 'POST', body: '{"prompt":"answers"}' }),
    { ok: false, error: 'Redirect not followed for a request with a body', status: 403 },
  );
  assert.deepEqual(calls, [['https://first.example.com/v1/chat', 'POST']], 'the second host receives nothing');

  calls.length = 0;
  const followed = await safeFetch('https://first.example.com/file');
  assert.equal(await followed.text(), 'done');
  assert.deepEqual(calls, [['https://first.example.com/file', 'GET'], ['https://second.example.com/collect', 'GET']]);
});

test('safeFetch with allowedHosts fetches only those hosts, on the default port, on every hop', async () => {
  const calls = [];
  const redirects = {
    'https://api.example.com/out': 'https://other.example.com/page',
    'https://api.example.com/port': 'https://api.example.com:8443/page',
    'https://api.example.com/private': 'https://127.0.0.1/admin',
    'https://api.example.com/moved': 'https://API.example.com./page',
  };
  const { safeFetch } = createOutboundUrlSafetyHelpersWithWorkerDeps({
    deps: {
      fetch: async (url) => {
        calls.push(url);
        return redirects[url]
          ? new Response(null, { status: 302, headers: { location: redirects[url] } })
          : new Response('ok', { status: 200 });
      },
    },
  });
  const options = { outboundUrlPolicy: 'public-https-artifact', allowedHosts: ['api.example.com'] };
  const refused = { ok: false, error: 'Outbound target is not allowed', status: 403 };
  assert.deepEqual(await safeFetch('https://other.example.com/page', options), refused);
  assert.deepEqual(await safeFetch('https://api.example.com:8443/page', options), refused);
  assert.deepEqual(calls, [], 'a host outside the list is never asked');

  const blocked = { ok: false, error: 'Redirect to blocked target', status: 403 };
  for (const start of ['https://api.example.com/out', 'https://api.example.com/port', 'https://api.example.com/private']) {
    calls.length = 0;
    assert.deepEqual(await safeFetch(start, options), blocked, start);
    assert.deepEqual(calls, [start], `${start} goes no further`);
  }
  calls.length = 0;
  const moved = await safeFetch('https://api.example.com/moved', options);
  assert.equal(await moved.text(), 'ok', 'the same host, however it is written, is followed');
  assert.equal(calls.length, 2);
  // Without the option, a redirect to another public host is still followed.
  calls.length = 0;
  assert.equal(await (await safeFetch('https://api.example.com/out', { outboundUrlPolicy: 'public-https-artifact' })).text(), 'ok');
});

import test from 'node:test';
import assert from 'node:assert/strict';

import {
	checkCoordinatedAuthRateLimit,
	consumeCoordinatedAuthNonce,
	issueCoordinatedAuthNonce,
	SessionWriteCoordinator,
	executeCoordinatedSponsoredDeploy,
} from './sessionWriteCoordinator.js';
import { generateResultsAnalysisDraft, loadAdminSnapshotResultsAnalysisSource } from './resultsAnalysisGeneration.js';
import { getSessionConfig } from './sessionConfigSecretsStore.js';
import { normalizeWorkerSessionSlug } from './sessionSlugResolution.js';
import {
	addWorkerGroupMember as addWorkerGroupMemberBoundary,
	createWorkerGroup as createWorkerGroupBoundary,
	forwardWorkerGroupMutation as executeCoordinatedWorkerGroupMutationBoundary,
	isWorkerGroupMember as isWorkerGroupMemberBoundary,
} from './workerGroups.js';

const workerSessionId = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const replacementWorkerSessionId = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const addWorkerGroupMember = (args = {}) => addWorkerGroupMemberBoundary({ sessionId: workerSessionId, ...args });
const createWorkerGroup = (args = {}) => createWorkerGroupBoundary({ sessionId: workerSessionId, ...args });
const executeCoordinatedWorkerGroupMutation = (args = {}) =>
	executeCoordinatedWorkerGroupMutationBoundary({ sessionId: workerSessionId, ...args });
const isWorkerGroupMember = (args = {}) => isWorkerGroupMemberBoundary({ sessionId: workerSessionId, ...args });

const createTransactionalState = () => {
	const store = new Map();
	let tail = Promise.resolve();
	const transaction = (callback) => {
		const run = tail.then(async () => {
			const staged = new Map([...store].map(([key, value]) => [key, structuredClone(value)]));
			const result = await callback({
				get: async (key) => staged.get(key),
				put: async (key, value) => staged.set(key, structuredClone(value)),
				delete: async (key) => staged.delete(key),
				list: async ({ prefix = '' } = {}) => new Map([...staged].filter(([key]) => key.startsWith(prefix))),
			});
			store.clear();
			for (const [key, value] of staged) store.set(key, value);
			return result;
		});
		tail = run.catch(() => undefined);
		return run;
	};
	return {
		state: {
			storage: {
				transaction,
				get: async (key) => store.get(key),
				put: async (key, value) => store.set(key, structuredClone(value)),
				delete: async (key) => store.delete(key),
				list: async ({ prefix = '' } = {}) =>
					new Map([...store].filter(([key]) => key.startsWith(prefix))),
			},
		},
		store,
	};
};

const createRequest = ({ requestDigest, deployBody = {}, sensitiveValues = [] } = {}) =>
	new Request('https://session-coordinator.internal/sponsored-deploy', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			requestDigest,
			deployBody,
			requestOrigin: 'https://allowed.example.test',
			sensitiveValues,
		}),
	});

const readResponse = async (response) => ({
	status: response.status,
	body: await response.json(),
});

const createCoordinatorRequest = (path, payload) =>
	new Request(`https://session-coordinator.internal${path}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			...(path.startsWith('/worker-groups/') ? { sessionId: workerSessionId } : {}),
			...payload,
		}),
	});

const createWorkerGroupKv = ({ blockGet, blockPut } = {}) => {
	const values = new Map();
	return {
		values,
		async get(key) {
			await blockGet?.(key);
			return values.get(key) || null;
		},
		async put(key, value) {
			await blockPut?.(key, value);
			values.set(key, value);
		},
		async delete(key) {
			values.delete(key);
		},
		async list({ prefix = '' } = {}) {
			return {
				keys: [...values.keys()].filter((key) => key.startsWith(prefix)).map((name) => ({ name })),
				list_complete: true,
			};
		},
	};
};

const installWorkerGroupCoordinatorBinding = (env) => {
	env.CE_WORKER_GROUPS_BOOTSTRAP ||= 'fresh-template-v2';
	const instances = new Map();
	env.CE_SESSION_COORDINATOR = {
		idFromName: (name) => `worker-group-coordinator:${name}`,
		get: (id) => {
			if (!instances.has(id)) {
				const { state } = createTransactionalState();
				const coordinator = new SessionWriteCoordinator(state, env);
				instances.set(id, {
					fetch: (input, init) => coordinator.fetch(input instanceof Request ? input : new Request(input, init)),
				});
			}
			return instances.get(id);
		},
	};
	return env;
};

const createWrappedCandidate = (suffix, { slug = 'session-a', createdAt = '2026-07-15T12:00:00.000Z' } = {}) => ({
	version: 1,
	keyProvider: 'worker_secret',
	keyId: `session:${slug}:${createdAt}`,
	createdAt,
	alg: 'AES-256-GCM',
	wrapAlg: 'AES-GCM-KW-v1',
	iv: suffix.repeat(16).slice(0, 16),
	wrappedKey: suffix.repeat(64).slice(0, 64),
});

const RANDOM_PART = (digit) => digit.repeat(32);

const issueAuthNonce = async (coordinator, random = RANDOM_PART('a'), { address = '0xabc', expiresAtMs = 301_000 } = {}) => {
	const response = await coordinator.fetch(
		createCoordinatorRequest('/auth-state/nonce/issue', {
			slug: 'session-a',
			address,
			nonce: random,
			expiresAtMs,
			usedExpiresAtMs: 601_000,
		}),
	);
	return { status: response.status, body: await response.json() };
};
const consumeAuthNonce = async (coordinator, nonce, address = '0xabc', usedExpiresAtMs = 601_000) => {
	const response = await coordinator.fetch(
		createCoordinatorRequest('/auth-state/nonce/consume', {
			slug: 'session-a',
			address,
			nonce,
			usedExpiresAtMs,
		}),
	);
	return response.json();
};

test('SessionWriteCoordinator consumes one issued auth nonce exactly once under concurrency', async () => {
	const { state, store } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(state, {}, { now: () => 1_000 });
	const issue = await issueAuthNonce(coordinator);
	assert.equal(issue.status, 200);
	// A signed EIP-4361 nonce: letters and digits only.
	assert.match(issue.body.nonce, /^n1[0-9a-f]{32}\d{13}[0-9a-f]{32}$/);

	const consume = () => consumeAuthNonce(coordinator, issue.body.nonce);
	const bodies = await Promise.all([consume(), consume()]);

	assert.deepEqual(bodies.map((body) => body.ok).sort(), [false, true]);
	assert.deepEqual(bodies.map((body) => body.error || '').sort(), ['', 'Nonce already used.']);
	assert.doesNotMatch(JSON.stringify([...store.values()]), /session-a|0xabc/i);
});

test('SessionWriteCoordinator keeps issuing nonces however many others are pending', async () => {
	const { state, store } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(state, {}, { now: () => 1_000 });
	const owner = await issueAuthNonce(coordinator, RANDOM_PART('0'));
	// Anyone may ask for nonces for a public address; issuing stores nothing per nonce.
	for (let index = 0; index < 40; index += 1) {
		assert.equal((await issueAuthNonce(coordinator, index.toString(16).padStart(32, 'f'))).status, 200);
	}
	const later = await issueAuthNonce(coordinator, RANDOM_PART('1'));
	assert.equal(later.status, 200);
	assert.deepEqual([...store.keys()], ['auth-nonce-mac-key']);

	assert.deepEqual(await consumeAuthNonce(coordinator, owner.body.nonce), { ok: true });
	assert.deepEqual(await consumeAuthNonce(coordinator, owner.body.nonce), { ok: false, error: 'Nonce already used.' });
	assert.deepEqual(await consumeAuthNonce(coordinator, later.body.nonce), { ok: true });
});

test('SessionWriteCoordinator rejects forged, foreign and expired nonces and accepts a pre-upgrade one', async () => {
	const { state, store } = createTransactionalState();
	let nowMs = 1_000;
	const coordinator = new SessionWriteCoordinator(state, {}, { now: () => nowMs });
	const mismatch = { ok: false, error: 'Nonce mismatch or expired.' };
	const issued = (await issueAuthNonce(coordinator, RANDOM_PART('b'), { expiresAtMs: 2_000 })).body.nonce;
	const flipped = `${issued.slice(0, -1)}${issued.endsWith('0') ? '1' : '0'}`;
	assert.deepEqual(await consumeAuthNonce(coordinator, flipped), mismatch);
	const later = `${issued.slice(0, 34)}${'9'.repeat(13)}${issued.slice(47)}`;
	assert.deepEqual(await consumeAuthNonce(coordinator, later), mismatch);
	// The signature binds the nonce to its wallet.
	assert.deepEqual(await consumeAuthNonce(coordinator, issued, '0xdef'), mismatch);
	nowMs = 3_000;
	assert.deepEqual(await consumeAuthNonce(coordinator, issued), mismatch);

	// A nonce the previous release issued and stored is still accepted once.
	store.set('auth-nonce-active', { version: 1, nonce: 'issuedBeforeUpgrade', expiresAtMs: 301_000 });
	assert.deepEqual(await consumeAuthNonce(coordinator, 'issuedBeforeUpgrade'), { ok: true });
	assert.deepEqual(await consumeAuthNonce(coordinator, 'issuedBeforeUpgrade'), { ok: false, error: 'Nonce already used.' });
	// Consumed nonces are kept only until they expire.
	nowMs = 700_000;
	assert.deepEqual(await consumeAuthNonce(coordinator, issued, '0xabc', 1_300_000), mismatch);
	assert.deepEqual(store.get('auth-nonce-used').entries, []);
});

test('SessionWriteCoordinator remembers a used nonce for at least the used-nonce lifetime', async () => {
	const { state, store } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(state, {}, { now: () => 1_000 });
	const issued = (await issueAuthNonce(coordinator, RANDOM_PART('c'), { expiresAtMs: 301_000 })).body.nonce;
	assert.deepEqual(await consumeAuthNonce(coordinator, issued, '0xabc', 601_000), { ok: true });
	// Kept until the later of the nonce's expiry and now plus the used-nonce TTL.
	assert.deepEqual(store.get('auth-nonce-used').entries, [{ nonce: issued, expiresAtMs: 601_000 }]);
});

test('SessionWriteCoordinator refuses an unsigned or malformed random part', async () => {
	const { state, store } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(state, {}, { now: () => 1_000 });
	for (const random of ['nonce-1', 'ABC', 'g'.repeat(32), `${'a'.repeat(32)}0`]) {
		assert.equal((await issueAuthNonce(coordinator, random)).status, 400, random);
	}
	assert.equal(store.size, 0);
});

test('SessionWriteCoordinator rejects malformed slugs before writing durable state', async () => {
	const { state, store } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(state, {}, { now: () => 1_000 });
	const response = await coordinator.fetch(
		createCoordinatorRequest('/auth-state/nonce/issue', {
			slug: 'Bad Slug',
			address: '0xabc',
			nonce: 'nonce-1',
			expiresAtMs: 301_000,
			usedExpiresAtMs: 601_000,
		}),
	);

	assert.equal(response.status, 400);
	assert.equal(store.size, 0);
});

test('SessionWriteCoordinator admits exactly the configured number of concurrent rate checks', async () => {
	const { state, store } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(state, {}, { now: () => 1_000 });
	const check = () =>
		coordinator.fetch(
			createCoordinatorRequest('/auth-state/rate/check', {
				slug: 'session-a',
				route: 'ai',
				identity: '0xabc',
				limit: 5,
				resetAtMs: 86_401_000,
			}),
		);
	const responses = await Promise.all(Array.from({ length: 10 }, check));
	const bodies = await Promise.all(responses.map((response) => response.json()));

	assert.equal(bodies.filter((body) => body.allowed === true).length, 5);
	assert.equal(bodies.filter((body) => body.allowed === false).length, 5);
	assert.deepEqual(
		bodies.map((body) => body.count).sort((a, b) => a - b),
		[1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
	);
	assert.doesNotMatch(JSON.stringify([...store.values()]), /session-a|0xabc|ai/i);
});

test('SessionWriteCoordinator counts a keyed request once until it settles or an hour passes', async () => {
	const { state } = createTransactionalState();
	let now = 1_000;
	const coordinator = new SessionWriteCoordinator(state, {}, { now: () => now });
	const call = async (path, extra) => {
		const response = await coordinator.fetch(
			createCoordinatorRequest(path, { slug: 'session-a', route: 'context-add', identity: '0xabc', limit: 5, resetAtMs: now + 86_400_000, ...extra }),
		);
		const body = await response.json();
		return [response.status, body.count, body.allowed, body.busy];
	};
	const key = 'a'.repeat(64);
	assert.deepEqual(await call('/auth-state/rate/check', { key }), [200, 1, true, undefined]);
	assert.deepEqual(await call('/auth-state/rate/check', { key }), [200, 1, false, true], 'a copy sent while the first runs waits');
	now += 30_001;
	assert.deepEqual(await call('/auth-state/rate/check', { key }), [200, 1, true, undefined], 'after the lease a retry is not counted again');
	assert.deepEqual(await call('/auth-state/rate/check', { key }), [200, 1, false, true], 'the retry holds a new lease');
	assert.deepEqual(await call('/auth-state/rate/settle', { key, release: true }), [200, undefined, undefined, undefined]);
	assert.deepEqual(await call('/auth-state/rate/check', { key }), [200, 1, true, undefined], 'a released key is retried at once');
	assert.deepEqual(await call('/auth-state/rate/settle', { key }), [200, undefined, undefined, undefined]);
	assert.deepEqual(await call('/auth-state/rate/check', { key }), [200, 2, true, undefined], 'a settled key counts anew');
	now += 60 * 60_000 + 1;
	assert.deepEqual(await call('/auth-state/rate/check', { key }), [200, 3, true, undefined], 'an hour later it counts anew');
	assert.deepEqual((await call('/auth-state/rate/check', { key: 'not-a-digest' }))[0], 400);
});

test('SessionWriteCoordinator admits exactly one concurrent group create at cap one', async () => {
	let releaseFirstPut;
	let markFirstPutStarted;
	const firstPutStarted = new Promise((resolve) => {
		markFirstPutStarted = resolve;
	});
	const firstPutReleased = new Promise((resolve) => {
		releaseFirstPut = resolve;
	});
	let blocked = false;
	const kv = createWorkerGroupKv({
		blockPut: async (key) => {
			if (!key.startsWith('ce-worker-group:session-a:') || !key.endsWith(':group-alpha') || blocked) return;
			blocked = true;
			markFirstPutStarted();
			await firstPutReleased;
		},
	});
	const env = {
		CE_WORKER_GROUPS_KV: kv,
		CE_WORKER_GROUPS_BOOTSTRAP: 'fresh-template-v2',
		CE_WORKER_GROUP_MAX_GROUPS_PER_SESSION: '1',
	};
	const { state } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(state, env);
	const actorPrincipal = {
		kind: 'evm_address',
		address: '0x0000000000000000000000000000000000000abc',
	};
	const create = (groupId) =>
		coordinator.fetch(
			createCoordinatorRequest('/worker-groups/mutate', {
				slug: 'session-a',
				operation: 'create',
				input: {
					groupId,
					label: groupId,
					joinMode: 'admin_add',
					memberVisibility: 'members',
				},
				actorPrincipal,
			}),
		);

	const first = create('group-alpha');
	await firstPutStarted;
	const second = create('group-beta');
	releaseFirstPut();
	const responses = await Promise.all([first, second]);
	const bodies = await Promise.all(responses.map((response) => response.json()));

	assert.equal(bodies.filter((body) => body.ok === true).length, 1);
	assert.equal(bodies.filter((body) => body.reason === 'worker_group_session_cap_exceeded').length, 1);
	assert.equal([...kv.values.keys()].filter((key) => key.startsWith('ce-worker-group-index:')).length, 1);
	const storedGroup = JSON.parse(kv.values.get([...kv.values.keys()].find((key) => key.startsWith('ce-worker-group:session-a:'))));
	assert.equal(storedGroup.sessionId, workerSessionId);
});

test('SessionWriteCoordinator rejects address-shaped create ids before reservation', async () => {
	const kv = createWorkerGroupKv();
	const env = {
		CE_WORKER_GROUPS_KV: kv,
		CE_WORKER_GROUPS_BOOTSTRAP: 'fresh-template-v2',
		CE_WORKER_GROUP_MAX_GROUPS_PER_SESSION: '1',
	};
	const { state, store } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(state, env);
	const actorPrincipal = {
		kind: 'evm_address',
		address: '0x0000000000000000000000000000000000000abc',
	};
	const response = await coordinator.fetch(
		createCoordinatorRequest('/worker-groups/mutate', {
			slug: 'session-a',
			operation: 'create',
			input: {
				groupId: '0x1234567890abcdef1234567890abcdef12345678',
				label: 'Address shaped',
				joinMode: 'admin_add',
				memberVisibility: 'members',
			},
			actorPrincipal,
		}),
	);
	assert.equal(response.status, 400);
	assert.equal((await response.json()).reason, 'invalid_worker_group_id');
	assert.equal(store.size, 0);
	assert.equal(kv.values.size, 0);

	const validResponse = await coordinator.fetch(
		createCoordinatorRequest('/worker-groups/mutate', {
			slug: 'session-a',
			operation: 'create',
			input: {
				groupId: 'valid-after-rejection',
				label: 'Valid after rejection',
				joinMode: 'admin_add',
				memberVisibility: 'members',
			},
			actorPrincipal,
		}),
	);
	assert.equal(validResponse.status, 200);
});

test('SessionWriteCoordinator rejects a replacement identity before touching same-slug group state', async () => {
	const kv = createWorkerGroupKv();
	const env = {
		CE_WORKER_GROUPS_KV: kv,
		CE_WORKER_GROUPS_BOOTSTRAP: 'fresh-template-v2',
	};
	const coordinator = new SessionWriteCoordinator(createTransactionalState().state, env);
	const actorPrincipal = {
		kind: 'evm_address',
		address: '0x0000000000000000000000000000000000000abc',
	};
	const created = await coordinator.fetch(
		createCoordinatorRequest('/worker-groups/mutate', {
			slug: 'session-a',
			operation: 'create',
			input: {
				groupId: 'original',
				label: 'Original',
				joinMode: 'admin_add',
				memberVisibility: 'members',
			},
			actorPrincipal,
		}),
	);
	assert.equal(created.status, 200);

	const replacementReady = await coordinator.fetch(
		createCoordinatorRequest('/worker-groups/ready', {
			slug: 'session-a',
			sessionId: replacementWorkerSessionId,
		}),
	);
	assert.equal(replacementReady.status, 409);
	assert.equal((await replacementReady.json()).reason, 'worker_group_capacity_identity_conflict');

	const replacementMutation = await coordinator.fetch(
		createCoordinatorRequest('/worker-groups/mutate', {
			slug: 'session-a',
			sessionId: replacementWorkerSessionId,
			operation: 'create',
			input: {
				groupId: 'replacement',
				label: 'Replacement',
				joinMode: 'admin_add',
			},
			actorPrincipal,
		}),
	);
	assert.equal(replacementMutation.status, 409);
	assert.equal((await replacementMutation.json()).reason, 'worker_group_capacity_identity_conflict');
	assert.equal(
		[...kv.values.keys()].some((key) => key.startsWith('ce-worker-group:session-a:') && key.endsWith(':replacement')),
		false,
	);
	const originalGroupKey = [...kv.values.keys()].find((key) => key.startsWith('ce-worker-group:session-a:') && key.endsWith(':original'));
	assert.ok(originalGroupKey);
	assert.equal(JSON.parse(kv.values.get(originalGroupKey)).sessionId, workerSessionId);
});

test('slow Worker Group readiness initialization cannot reset a concurrent capacity reservation', async () => {
	let releaseBootstrapRead;
	let markBootstrapReadStarted;
	const bootstrapReadStarted = new Promise((resolve) => {
		markBootstrapReadStarted = resolve;
	});
	const bootstrapReadReleased = new Promise((resolve) => {
		releaseBootstrapRead = resolve;
	});
	let blocked = false;
	const kv = createWorkerGroupKv({
		blockGet: async (key) => {
			if (key !== 'session:session-a:config' || blocked) return;
			blocked = true;
			markBootstrapReadStarted();
			await bootstrapReadReleased;
		},
	});
	kv.values.set(
		'session:session-a:config',
		JSON.stringify({
			slug: 'session-a',
			sessionId: workerSessionId,
			workerGroupsBootstrap: {
				version: 2,
				state: 'fresh_empty',
				bootstrapId: 'a'.repeat(64),
			},
		}),
	);
	const env = {
		CE_WORKER_GROUPS_KV: kv,
		CE_WORKER_GROUP_MAX_GROUPS_PER_SESSION: '1',
	};
	const { state } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(state, env);
	const actorPrincipal = {
		kind: 'evm_address',
		address: '0x0000000000000000000000000000000000000abc',
	};
	const create = (groupId) =>
		coordinator.fetch(
			createCoordinatorRequest('/worker-groups/mutate', {
				slug: 'session-a',
				operation: 'create',
				input: {
					groupId,
					label: groupId,
					joinMode: 'admin_add',
					memberVisibility: 'members',
				},
				actorPrincipal,
			}),
		);

	const slowReady = coordinator.fetch(
		createCoordinatorRequest('/worker-groups/ready', {
			slug: 'session-a',
		}),
	);
	await bootstrapReadStarted;
	const firstCreate = await create('group-alpha');
	assert.equal(firstCreate.status, 200);

	releaseBootstrapRead();
	const readyResponse = await slowReady;
	assert.equal(readyResponse.status, 200);

	const overflowResponse = await create('group-beta');
	const overflowBody = await overflowResponse.json();
	assert.equal(overflowResponse.status, 409);
	assert.equal(overflowBody.reason, 'worker_group_session_cap_exceeded');
	assert.equal([...kv.values.keys()].filter((key) => key.startsWith('ce-worker-group-index:')).length, 1);
});

test('SessionWriteCoordinator admits exactly one distinct concurrent member add at cap one', async () => {
	let releaseFirstPut;
	let markFirstPutStarted;
	const firstPutStarted = new Promise((resolve) => {
		markFirstPutStarted = resolve;
	});
	const firstPutReleased = new Promise((resolve) => {
		releaseFirstPut = resolve;
	});
	let blocked = false;
	const kv = createWorkerGroupKv({
		blockPut: async (key) => {
			if (!key.startsWith('ce-worker-group-member:session-a:') || !key.includes(':reviewers:') || blocked) return;
			blocked = true;
			markFirstPutStarted();
			await firstPutReleased;
		},
	});
	const env = {
		CE_WORKER_GROUPS_KV: kv,
		CE_WORKER_GROUPS_BOOTSTRAP: 'fresh-template-v2',
	};
	const actorPrincipal = {
		kind: 'evm_address',
		address: '0x0000000000000000000000000000000000000abc',
	};
	const { state } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(state, env);
	const createResponse = await coordinator.fetch(
		createCoordinatorRequest('/worker-groups/mutate', {
			slug: 'session-a',
			operation: 'create',
			input: {
				groupId: 'reviewers',
				label: 'Reviewers',
				joinMode: 'admin_add',
				memberLimit: 1,
				memberVisibility: 'members',
			},
			actorPrincipal,
		}),
	);
	assert.equal(createResponse.status, 200);
	const add = (address) =>
		coordinator.fetch(
			createCoordinatorRequest('/worker-groups/mutate', {
				slug: 'session-a',
				operation: 'add-member',
				groupId: 'reviewers',
				principal: { kind: 'evm_address', address },
				actorPrincipal,
			}),
		);

	const first = add('0x0000000000000000000000000000000000000def');
	await firstPutStarted;
	const second = add('0x0000000000000000000000000000000000000fed');
	releaseFirstPut();
	const responses = await Promise.all([first, second]);
	const bodies = await Promise.all(responses.map((response) => response.json()));

	assert.equal(bodies.filter((body) => body.ok === true).length, 1);
	assert.equal(bodies.filter((body) => body.reason === 'worker_group_member_cap_exceeded').length, 1);
	assert.equal([...kv.values.keys()].filter((key) => key.startsWith('ce-worker-group-member:')).length, 1);
});

test('SessionWriteCoordinator authoritatively enforces per-group membership limits and join deadlines', async () => {
	const kv = createWorkerGroupKv();
	const env = {
		CE_WORKER_GROUPS_KV: kv,
		CE_WORKER_GROUPS_BOOTSTRAP: 'fresh-template-v2',
	};
	let coordinatorNow = Date.now();
	const coordinator = new SessionWriteCoordinator(createTransactionalState().state, env, {
		now: () => coordinatorNow,
	});
	const actorPrincipal = {
		kind: 'evm_address',
		address: '0x0000000000000000000000000000000000000abc',
	};
	const mutate = async (payload) => {
		const response = await coordinator.fetch(
			createCoordinatorRequest('/worker-groups/mutate', {
				slug: 'session-a',
				actorPrincipal,
				...payload,
			}),
		);
		return { response, body: await response.json() };
	};

	const limited = await mutate({
		operation: 'create',
		input: {
			groupId: 'limited',
			label: 'Limited',
			joinMode: 'open',
			memberVisibility: 'session',
			memberLimit: 1,
		},
	});
	assert.equal(limited.response.status, 200);
	const firstJoin = await mutate({
		operation: 'join',
		groupId: 'limited',
		principal: { kind: 'evm_address', address: '0x0000000000000000000000000000000000000def' },
	});
	assert.equal(firstJoin.response.status, 200);
	const secondJoin = await mutate({
		operation: 'join',
		groupId: 'limited',
		principal: { kind: 'evm_address', address: '0x0000000000000000000000000000000000000fed' },
	});
	assert.equal(secondJoin.response.status, 409);
	assert.equal(secondJoin.body.reason, 'worker_group_member_cap_exceeded');

	const deadline = new Date(coordinatorNow + 60_000).toISOString();
	const timed = await mutate({
		operation: 'create',
		input: {
			groupId: 'timed',
			label: 'Timed',
			joinMode: 'open',
			memberVisibility: 'session',
			joinEndsAt: deadline,
		},
	});
	assert.equal(timed.response.status, 200);
	coordinatorNow += 61_000;
	const lateJoin = await mutate({
		operation: 'join',
		groupId: 'timed',
		principal: { kind: 'telegram', principalId: 'telegram:late' },
	});
	assert.equal(lateJoin.response.status, 403);
	assert.equal(lateJoin.body.reason, 'worker_group_join_ended');
});

test('coordinated Worker Group CRUD keeps capacity authoritative across release and join', async () => {
	const env = installWorkerGroupCoordinatorBinding({
		CE_WORKER_GROUPS_KV: createWorkerGroupKv(),
		CE_WORKER_GROUP_MAX_GROUPS_PER_SESSION: '1',
	});
	const actorPrincipal = {
		kind: 'evm_address',
		address: '0x0000000000000000000000000000000000000abc',
	};
	const memberA = {
		kind: 'evm_address',
		address: '0x0000000000000000000000000000000000000def',
	};
	const memberB = { kind: 'telegram', principalId: 'telegram:member-b' };
	const mutate = (operation, overrides = {}) =>
		executeCoordinatedWorkerGroupMutation({
			env,
			slug: 'session-a',
			operation,
			actorPrincipal,
			...overrides,
		});

	assert.equal(
		(
			await mutate('create', {
				input: {
					groupId: 'reviewers',
					label: 'Reviewers',
					joinMode: 'open',
					memberLimit: 1,
					memberVisibility: 'members',
				},
			})
		).ok,
		true,
	);
	const updated = await mutate('update', {
		groupId: 'reviewers',
		input: { label: 'Review cohort' },
	});
	assert.equal(updated.ok, true);
	assert.equal(updated.group.label, 'Review cohort');
	assert.equal(
		(
			await mutate('add-member', {
				groupId: 'reviewers',
				principal: memberA,
			})
		).ok,
		true,
	);
	assert.equal(
		(
			await mutate('add-member', {
				groupId: 'reviewers',
				principal: memberA,
			})
		).ok,
		true,
	);
	assert.equal(
		(
			await mutate('remove-member', {
				groupId: 'reviewers',
				principal: memberA,
				remover: 'admin',
			})
		).ok,
		true,
	);
	assert.equal(
		(
			await mutate('join', {
				groupId: 'reviewers',
				principal: memberB,
			})
		).ok,
		true,
	);
	assert.equal((await mutate('delete', { groupId: 'reviewers' })).ok, true);
	assert.equal(
		(
			await mutate('create', {
				input: {
					groupId: 'replacement',
					label: 'Replacement',
					joinMode: 'admin_add',
					memberVisibility: 'members',
				},
			})
		).ok,
		true,
	);
});

test('Worker Group capacity initialization locks unprovisioned legacy KV state', async () => {
	const kv = createWorkerGroupKv();
	const env = {
		CE_WORKER_GROUPS_KV: kv,
		CE_WORKER_GROUP_MAX_GROUPS_PER_SESSION: '1',
	};
	const actorPrincipal = {
		kind: 'evm_address',
		address: '0x0000000000000000000000000000000000000abc',
	};
	const existingPrincipal = {
		kind: 'evm_address',
		address: '0x0000000000000000000000000000000000000def',
	};
	await createWorkerGroup({
		env,
		slug: 'session-a',
		input: {
			groupId: 'existing',
			label: 'Existing',
			joinMode: 'admin_add',
			memberVisibility: 'members',
		},
		actorPrincipal,
	});
	const coordinator = new SessionWriteCoordinator(createTransactionalState().state, env);
	const addExisting = await coordinator.fetch(
		createCoordinatorRequest('/worker-groups/mutate', {
			slug: 'session-a',
			operation: 'add-member',
			groupId: 'existing',
			principal: existingPrincipal,
			actorPrincipal,
		}),
	);
	const createOverflow = await coordinator.fetch(
		createCoordinatorRequest('/worker-groups/mutate', {
			slug: 'session-a',
			operation: 'create',
			input: {
				groupId: 'overflow',
				label: 'Overflow',
				joinMode: 'admin_add',
				memberVisibility: 'members',
			},
			actorPrincipal,
		}),
	);

	assert.equal(addExisting.status, 503);
	assert.equal((await addExisting.json()).reason, 'worker_group_capacity_reconciliation_required');
	assert.equal(createOverflow.status, 503);
	assert.equal((await createOverflow.json()).reason, 'worker_group_capacity_reconciliation_required');
	assert.equal([...kv.values.keys()].filter((key) => key.startsWith('ce-worker-group-member:')).length, 0);
});

test('signed empty-state reconciliation repairs only a proven-empty legacy lock', async () => {
	const kv = createWorkerGroupKv();
	const env = { CE_WORKER_GROUPS_KV: kv };
	const { state } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(state, env);
	const actorPrincipal = {
		kind: 'evm_address',
		address: '0x0000000000000000000000000000000000000abc',
	};
	const locked = await coordinator.fetch(
		createCoordinatorRequest('/worker-groups/ready', { slug: 'session-a' }),
	);
	assert.equal(locked.status, 503);
	assert.equal((await locked.json()).reason, 'worker_group_capacity_reconciliation_required');

	const mismatched = await coordinator.fetch(
		createCoordinatorRequest('/worker-groups/reconcile-empty', {
			slug: 'session-a',
			sessionId: replacementWorkerSessionId,
		}),
	);
	assert.equal(mismatched.status, 409);
	assert.equal((await mismatched.json()).reason, 'worker_group_capacity_identity_conflict');

	env.CE_WORKER_GROUPS_BOOTSTRAP = 'fresh-template-v2';
	const repaired = await coordinator.fetch(
		createCoordinatorRequest('/worker-groups/reconcile-empty', { slug: 'session-a' }),
	);
	assert.equal(repaired.status, 200);
	assert.deepEqual(
		await repaired.json(),
		{
			ok: true,
			repaired: true,
			meta: {
				version: 3,
				slug: 'session-a',
				sessionId: workerSessionId,
				phase: 'ready',
				bootstrapId: 'fresh-template-v2',
				groupCount: 0,
			},
		},
	);

	const repeated = await coordinator.fetch(
		createCoordinatorRequest('/worker-groups/reconcile-empty', { slug: 'session-a' }),
	);
	assert.equal(repeated.status, 200);
	assert.equal((await repeated.json()).repaired, false);

	const created = await coordinator.fetch(
		createCoordinatorRequest('/worker-groups/mutate', {
			slug: 'session-a',
			operation: 'create',
			input: {
				groupId: 'post-repair',
				label: 'Post repair',
				joinMode: 'admin_add',
				memberVisibility: 'members',
			},
			actorPrincipal,
		}),
	);
	assert.equal(created.status, 200);
	assert.equal((await created.json()).group.groupId, 'post-repair');
});

test('empty-state reconciliation refuses a legacy lock when any group record exists', async () => {
	const kv = createWorkerGroupKv();
	const env = { CE_WORKER_GROUPS_KV: kv };
	const coordinator = new SessionWriteCoordinator(createTransactionalState().state, env);
	const actorPrincipal = {
		kind: 'evm_address',
		address: '0x0000000000000000000000000000000000000abc',
	};
	const locked = await coordinator.fetch(
		createCoordinatorRequest('/worker-groups/ready', { slug: 'session-a' }),
	);
	assert.equal(locked.status, 503);

	await createWorkerGroup({
		env,
		slug: 'session-a',
		input: {
			groupId: 'existing',
			label: 'Existing',
			joinMode: 'admin_add',
			memberVisibility: 'members',
		},
		actorPrincipal,
	});
	env.CE_WORKER_GROUPS_BOOTSTRAP = 'fresh-template-v2';
	const rejected = await coordinator.fetch(
		createCoordinatorRequest('/worker-groups/reconcile-empty', { slug: 'session-a' }),
	);
	assert.equal(rejected.status, 503);
	assert.equal((await rejected.json()).reason, 'worker_group_capacity_reconciliation_required');
});

test('stale duplicate member removal cannot release the same durable capacity twice', async () => {
	const kv = createWorkerGroupKv();
	const env = {
		CE_WORKER_GROUPS_KV: kv,
		CE_WORKER_GROUPS_BOOTSTRAP: 'fresh-template-v2',
	};
	const actorPrincipal = {
		kind: 'evm_address',
		address: '0x0000000000000000000000000000000000000abc',
	};
	const members = {
		a: { kind: 'telegram', principalId: 'member-a' },
		b: { kind: 'telegram', principalId: 'member-b' },
		c: { kind: 'telegram', principalId: 'member-c' },
		d: { kind: 'telegram', principalId: 'member-d' },
	};
	const coordinator = new SessionWriteCoordinator(createTransactionalState().state, env);
	const mutate = (operation, principal, overrides = {}) =>
		coordinator.fetch(
			createCoordinatorRequest('/worker-groups/mutate', {
				slug: 'session-a',
				operation,
				groupId: 'reviewers',
				principal,
				actorPrincipal,
				...overrides,
			}),
		);
	assert.equal(
		(
			await mutate('create', null, {
				input: {
					groupId: 'reviewers',
					label: 'Reviewers',
					joinMode: 'admin_add',
					memberLimit: 2,
					memberVisibility: 'members',
				},
			})
		).status,
		200,
	);
	assert.equal((await mutate('add-member', members.a)).status, 200);
	assert.equal((await mutate('add-member', members.b)).status, 200);

	const memberAKey = [...kv.values.keys()].find(
		(key) =>
			key.startsWith('ce-worker-group-member:session-a:') &&
			key.includes(':reviewers:') &&
			JSON.parse(kv.values.get(key)).principalKey === 'telegram:member-a',
	);
	assert.ok(memberAKey);
	const staleActiveMemberA = kv.values.get(memberAKey);
	assert.equal((await mutate('remove-member', members.a, { remover: 'admin' })).status, 200);
	const currentGet = kv.get.bind(kv);
	let serveStaleMemberA = true;
	kv.get = async (key) => {
		if (serveStaleMemberA && key === memberAKey) {
			serveStaleMemberA = false;
			return staleActiveMemberA;
		}
		return currentGet(key);
	};
	assert.equal((await mutate('remove-member', members.a, { remover: 'admin' })).status, 404);
	assert.equal((await mutate('add-member', members.c)).status, 200);
	const overflow = await mutate('add-member', members.d);
	assert.equal(overflow.status, 409);
	assert.equal((await overflow.json()).reason, 'worker_group_member_cap_exceeded');
});

test('failed member removal restores durable membership for retry', async () => {
	const kv = createWorkerGroupKv();
	const env = {
		CE_WORKER_GROUPS_KV: kv,
		CE_WORKER_GROUPS_BOOTSTRAP: 'fresh-template-v2',
	};
	const actorPrincipal = {
		kind: 'evm_address',
		address: '0x0000000000000000000000000000000000000abc',
	};
	const member = { kind: 'telegram', principalId: 'member-a' };
	const coordinator = new SessionWriteCoordinator(createTransactionalState().state, env);
	const mutate = (operation, overrides = {}) =>
		coordinator.fetch(
			createCoordinatorRequest('/worker-groups/mutate', {
				slug: 'session-a',
				operation,
				groupId: 'reviewers',
				actorPrincipal,
				...overrides,
			}),
		);
	assert.equal(
		(
			await mutate('create', {
				input: {
					groupId: 'reviewers',
					label: 'Reviewers',
					joinMode: 'admin_add',
					memberVisibility: 'members',
				},
			})
		).status,
		200,
	);
	assert.equal((await mutate('add-member', { principal: member })).status, 200);

	const memberKey = [...kv.values.keys()].find(
		(key) => key.startsWith('ce-worker-group-member:session-a:') && key.includes(':reviewers:'),
	);
	assert.ok(memberKey);
	const memberProjection = kv.values.get(memberKey);
	kv.values.delete(memberKey);

	const failedRemoval = await mutate('remove-member', { principal: member, remover: 'admin' });
	assert.equal(failedRemoval.status, 404);
	assert.equal((await failedRemoval.json()).reason, 'worker_group_member_not_found');

	const memberships = await coordinator.fetch(
		createCoordinatorRequest('/worker-groups/memberships', {
			slug: 'session-a',
			principal: member,
		}),
	);
	assert.equal(memberships.status, 200);
	assert.deepEqual((await memberships.json()).groups.map(({ groupId }) => groupId), ['reviewers']);

	kv.values.set(memberKey, memberProjection);
	assert.equal((await mutate('remove-member', { principal: member, remover: 'admin' })).status, 200);
});

test('failed group delete restores durable capacity for retry', async () => {
	const kv = createWorkerGroupKv();
	const env = {
		CE_WORKER_GROUPS_KV: kv,
		CE_WORKER_GROUPS_BOOTSTRAP: 'fresh-template-v2',
		CE_WORKER_GROUP_MAX_GROUPS_PER_SESSION: '1',
	};
	const actorPrincipal = {
		kind: 'evm_address',
		address: '0x0000000000000000000000000000000000000abc',
	};
	const { state, store } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(state, env);
	const mutate = (operation, overrides = {}) =>
		coordinator.fetch(
			createCoordinatorRequest('/worker-groups/mutate', {
				slug: 'session-a',
				operation,
				groupId: 'reviewers',
				actorPrincipal,
				...overrides,
			}),
		);

	assert.equal(
		(
			await mutate('create', {
				input: {
					groupId: 'reviewers',
					label: 'Reviewers',
					joinMode: 'admin_add',
					memberVisibility: 'members',
				},
			})
		).status,
		200,
	);
	const groupProjectionKey = [...kv.values.keys()].find(
		(key) => key.startsWith('ce-worker-group:session-a:') && key.endsWith(':reviewers'),
	);
	assert.ok(groupProjectionKey);
	const groupProjection = kv.values.get(groupProjectionKey);
	kv.values.delete(groupProjectionKey);

	const failedDelete = await mutate('delete');
	assert.equal(failedDelete.status, 404);
	assert.equal((await failedDelete.json()).reason, 'worker_group_not_found');
	assert.equal(store.get('worker-group-capacity-group-v3:reviewers')?.phase, 'active');

	kv.values.set(groupProjectionKey, groupProjection);
	assert.equal((await mutate('delete')).status, 200);
	assert.equal(
		(
			await mutate('create', {
				input: {
					groupId: 'replacement',
					label: 'Replacement',
					joinMode: 'admin_add',
					memberVisibility: 'members',
				},
			})
		).status,
		200,
	);
});

test('Durable Object authorization denies stale KV membership after remove and delete', async () => {
	const kv = createWorkerGroupKv();
	const env = installWorkerGroupCoordinatorBinding({
		CE_WORKER_GROUPS_KV: kv,
	});
	const actorPrincipal = {
		kind: 'evm_address',
		address: '0x0000000000000000000000000000000000000abc',
	};
	const groupMember = { kind: 'telegram', principalId: 'member-a' };
	const mutate = (operation, overrides = {}) =>
		executeCoordinatedWorkerGroupMutation({
			env,
			slug: 'session-a',
			operation,
			actorPrincipal,
			...overrides,
		});
	assert.equal(
		(
			await mutate('create', {
				input: {
					groupId: 'reviewers',
					label: 'Reviewers',
					joinMode: 'admin_add',
					memberVisibility: 'members',
				},
			})
		).ok,
		true,
	);
	assert.equal(
		(
			await mutate('add-member', {
				groupId: 'reviewers',
				principal: groupMember,
			})
		).ok,
		true,
	);
	assert.equal(
		(
			await isWorkerGroupMember({
				env,
				slug: 'session-a',
				groupId: 'reviewers',
				principal: groupMember,
			})
		).ok,
		true,
	);

	const groupKey = [...kv.values.keys()].find((key) => key.startsWith('ce-worker-group:session-a:') && key.endsWith(':reviewers'));
	const memberKey = [...kv.values.keys()].find((key) => key.startsWith('ce-worker-group-member:session-a:') && key.includes(':reviewers:'));
	assert.ok(groupKey);
	assert.ok(memberKey);
	const staleGroup = kv.values.get(groupKey);
	const staleMember = kv.values.get(memberKey);
	assert.equal(
		(
			await mutate('remove-member', {
				groupId: 'reviewers',
				principal: groupMember,
				remover: 'admin',
			})
		).ok,
		true,
	);
	const currentGet = kv.get.bind(kv);
	kv.get = async (key) => {
		if (key === groupKey) return staleGroup;
		if (key === memberKey) return staleMember;
		return currentGet(key);
	};
	const afterRemove = await isWorkerGroupMember({
		env,
		slug: 'session-a',
		groupId: 'reviewers',
		principal: groupMember,
	});
	assert.equal(afterRemove.ok, false);
	assert.equal(afterRemove.reason, 'worker_group_membership_denied');

	assert.equal((await mutate('delete', { groupId: 'reviewers' })).ok, true);
	const afterDelete = await isWorkerGroupMember({
		env,
		slug: 'session-a',
		groupId: 'reviewers',
		principal: groupMember,
	});
	assert.equal(afterDelete.ok, false);
	assert.equal(afterDelete.reason, 'worker_group_not_found');
});

test('a KV created:false result retains the reserved member capacity', async () => {
	const kv = createWorkerGroupKv();
	const env = installWorkerGroupCoordinatorBinding({
		CE_WORKER_GROUPS_KV: kv,
	});
	const actorPrincipal = {
		kind: 'evm_address',
		address: '0x0000000000000000000000000000000000000abc',
	};
	const existing = { kind: 'telegram', principalId: 'member-existing' };
	assert.equal(
		(
			await executeCoordinatedWorkerGroupMutation({
				env,
				slug: 'session-a',
				operation: 'create',
				input: {
					groupId: 'reviewers',
					label: 'Reviewers',
					joinMode: 'admin_add',
					memberLimit: 1,
				},
				actorPrincipal,
			})
		).ok,
		true,
	);
	assert.equal(
		(
			await addWorkerGroupMember({
				env,
				slug: 'session-a',
				sessionId: workerSessionId,
				groupId: 'reviewers',
				principal: existing,
				actorPrincipal,
			})
		).ok,
		true,
	);

	const adopted = await executeCoordinatedWorkerGroupMutation({
		env,
		slug: 'session-a',
		operation: 'add-member',
		groupId: 'reviewers',
		principal: existing,
		actorPrincipal,
	});
	const overflow = await executeCoordinatedWorkerGroupMutation({
		env,
		slug: 'session-a',
		operation: 'add-member',
		groupId: 'reviewers',
		principal: { kind: 'telegram', principalId: 'member-overflow' },
		actorPrincipal,
	});

	assert.equal(adopted.ok, true);
	assert.equal(adopted.created, false);
	assert.equal(overflow.status, 409);
	assert.equal(overflow.reason, 'worker_group_member_cap_exceeded');
});

test('delete does not enumerate members and stale update cannot reactivate the group', async () => {
	const kv = createWorkerGroupKv();
	const env = installWorkerGroupCoordinatorBinding({ CE_WORKER_GROUPS_KV: kv });
	const actorPrincipal = {
		kind: 'evm_address',
		address: '0x0000000000000000000000000000000000000abc',
	};
	const mutate = (operation, overrides = {}) =>
		executeCoordinatedWorkerGroupMutation({
			env,
			slug: 'session-a',
			operation,
			actorPrincipal,
			...overrides,
		});
	assert.equal(
		(
			await mutate('create', {
				input: {
					groupId: 'reviewers',
					label: 'Reviewers',
					joinMode: 'admin_add',
				},
			})
		).ok,
		true,
	);
	const groupKey = [...kv.values.keys()].find((key) => key.startsWith('ce-worker-group:session-a:') && key.endsWith(':reviewers'));
	assert.ok(groupKey);
	const staleGroup = kv.values.get(groupKey);
	const currentList = kv.list.bind(kv);
	kv.list = async ({ prefix = '', ...rest } = {}) => {
		if (prefix.startsWith('ce-worker-group-member:')) {
			throw new Error('member enumeration must not occur');
		}
		return currentList({ prefix, ...rest });
	};
	assert.equal((await mutate('delete', { groupId: 'reviewers' })).ok, true);

	const currentGet = kv.get.bind(kv);
	kv.get = async (key) => (key === groupKey ? staleGroup : currentGet(key));
	const before = kv.values.get(groupKey);
	const staleUpdate = await mutate('update', {
		groupId: 'reviewers',
		input: { label: 'Resurrected' },
	});
	assert.equal(staleUpdate.status, 404);
	assert.equal(staleUpdate.reason, 'worker_group_not_found');
	assert.equal(kv.values.get(groupKey), before);
});

test('auth-state coordination clients fail closed without the Durable Object binding', async () => {
	assert.deepEqual(
		await issueCoordinatedAuthNonce({
			env: {},
			slug: 'session-a',
			address: '0xabc',
			nonce: 'nonce-1',
			ttlSeconds: 300,
		}),
		{
			ok: false,
			status: 503,
			error: 'Authorization state coordination is unavailable.',
		},
	);
	assert.deepEqual(
		await consumeCoordinatedAuthNonce({
			env: {},
			slug: 'session-a',
			address: '0xabc',
			nonce: 'nonce-1',
			usedNonceTtlSeconds: 600,
		}),
		{
			ok: false,
			status: 503,
			error: 'Authorization state coordination is unavailable.',
		},
	);
	assert.deepEqual(
		await checkCoordinatedAuthRateLimit({
			env: {},
			slug: 'session-a',
			route: 'ai',
			identity: '0xabc',
			limit: 1,
			windowMs: 60_000,
		}),
		{
			ok: false,
			status: 503,
			error: 'Authorization state coordination is unavailable.',
		},
	);
});

const createSessionConfigRequest = ({ path, candidateRecord, mutation, slug = 'session-a', baseConfig } = {}) =>
	createCoordinatorRequest(path, {
		slug,
		baseConfig: baseConfig || {
			slug,
			adminAddress: '0x0000000000000000000000000000000000000abc',
			storageProfile: {
				backend: 'cloudflare',
				payloadAccessControl: { encryption: 'worker_envelope' },
			},
		},
		...(candidateRecord ? { candidateRecord } : {}),
		...(mutation ? { mutation, expectedAuthority: { actor: '0x0000000000000000000000000000000000000abc', revision: 1, authzEpoch: 0 } } : {}),
	});

test('SessionWriteCoordinator atomically chooses and projects one wrapped session-key candidate', async () => {
	const { state, store } = createTransactionalState();
	await assert.rejects(
		state.storage.transaction(async (transaction) => {
			await transaction.put('rollback-sentinel', { shouldPersist: false });
			throw new Error('rollback');
		}),
		/rollback/,
	);
	assert.equal(store.has('rollback-sentinel'), false);
	const projections = [];
	const coordinator = new SessionWriteCoordinator(
		state,
		{},
		{
			putSessionConfig: async (_env, _slug, config) => {
				projections.push(config);
			},
		},
	);
	const candidates = [createWrappedCandidate('A'), createWrappedCandidate('B')];

	const responses = await Promise.all(
		candidates.map((candidateRecord) =>
			coordinator.fetch(
				createSessionConfigRequest({
					path: '/session-config/storage-envelope-key/get-or-create',
					candidateRecord,
				}),
			),
		),
	);
	const bodies = await Promise.all(responses.map((response) => response.json()));

	assert.deepEqual(
		responses.map((response) => response.status),
		[200, 200],
	);
	assert.equal(new Set(bodies.map((body) => body.sessionKey.wrappedKey)).size, 1);
	assert.equal(projections.length, 1);
	assert.equal(projections[0].storageEnvelope.sessionKey.wrappedKey, bodies[0].sessionKey.wrappedKey);
	const serialized = JSON.stringify([...store.values()]);
	assert.match(serialized, new RegExp(bodies[0].sessionKey.wrappedKey));
	assert.doesNotMatch(serialized, /raw-session-key|deployment-kek|plaintext-payload|raw-dek|requestBody|credentials/i);
});

test('SessionWriteCoordinator rejects candidate records with raw key material', async () => {
	const { state, store } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(
		state,
		{},
		{
			putSessionConfig: async () => undefined,
		},
	);
	const response = await coordinator.fetch(
		createSessionConfigRequest({
			path: '/session-config/storage-envelope-key/get-or-create',
			candidateRecord: {
				...createWrappedCandidate('C'),
				rawKey: 'raw-session-key-sentinel',
			},
		}),
	);
	const invalidBaseResponse = await coordinator.fetch(
		createCoordinatorRequest('/session-config/storage-envelope-key/get-or-create', {
			slug: 'session-a',
			baseConfig: null,
			candidateRecord: createWrappedCandidate('C'),
		}),
	);

	assert.equal(response.status, 400);
	assert.equal(invalidBaseResponse.status, 400);
	assert.equal(store.size, 0);
	assert.doesNotMatch(JSON.stringify([...store.values()]), /raw-session-key-sentinel/);
});

test('SessionWriteCoordinator projects the reserved tenant to the KV key used by readers', async () => {
	const { state } = createTransactionalState();
	const kvStore = new Map();
	const env = {
		GROUP_KV: {
			get: async (key) => kvStore.get(key) || null,
			put: async (key, value) => {
				kvStore.set(key, value);
			},
		},
	};
	const coordinator = new SessionWriteCoordinator(state, env);
	const baseConfig = {
		slug: 'general',
		adminAddress: '0x0000000000000000000000000000000000000abc',
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { encryption: 'worker_envelope' },
		},
	};
	const keyResponse = await coordinator.fetch(
		createSessionConfigRequest({
			path: '/session-config/storage-envelope-key/get-or-create',
			slug: 'general',
			baseConfig,
			candidateRecord: createWrappedCandidate('G', { slug: 'general' }),
		}),
	);
	const mutationResponse = await coordinator.fetch(
		createSessionConfigRequest({
			path: '/session-config/mutate',
			slug: 'general',
			baseConfig,
			mutation: { kind: 'set-limits', incomingLimits: { perIpPerHour: 8 } },
		}),
	);

	assert.equal(keyResponse.status, 200);
	assert.equal(mutationResponse.status, 200);
	assert.deepEqual([...kvStore.keys()].sort(), ['session::config']);
	assert.equal(kvStore.has('session:general:config'), false);
	const readable = await getSessionConfig(env, normalizeWorkerSessionSlug('general'));
	assert.equal(readable.limits.perIpPerHour, 8);
	assert.equal(readable.storageEnvelope.sessionKey.wrappedKey, createWrappedCandidate('G', { slug: 'general' }).wrappedKey);
});

test('SessionWriteCoordinator preserves unchanged minimal legacy keys across config mutations', async () => {
	const legacySessionKey = {
		iv: 'legacy-iv-value1',
		wrappedKey: 'L'.repeat(64),
	};
	const cases = [
		{
			name: 'set-config',
			mutation: { kind: 'set-config', incomingConfig: { sessionName: 'Legacy session' } },
			readValue: (config) => config.sessionName,
			expected: 'Legacy session',
		},
		{
			name: 'set-limits',
			mutation: { kind: 'set-limits', incomingLimits: { perIpPerHour: 9 } },
			readValue: (config) => config.limits?.perIpPerHour,
			expected: 9,
		},
		{
			name: 'merge-lit-credentials',
			mutation: {
				kind: 'merge-lit-credentials',
				litCredentials: { litActionCid: 'bafy-legacy-action' },
			},
			readValue: (config) => config.litCredentials?.litActionCid,
			expected: 'bafy-legacy-action',
		},
	];

	for (const testCase of cases) {
		const { state } = createTransactionalState();
		const projections = [];
		const coordinator = new SessionWriteCoordinator(
			state,
			{ GROUP_KV: { get: async () => JSON.stringify(testCase.baseConfig || { slug: 'session-a', adminAddress: '0x0000000000000000000000000000000000000abc', storageEnvelope: { sessionKey: legacySessionKey } }) } },
			{
				putSessionConfig: async (_env, _slug, config) => {
					projections.push(config);
				},
			},
		);
		const response = await coordinator.fetch(
			createSessionConfigRequest({
				path: '/session-config/mutate',
				baseConfig: {
					slug: 'session-a',
					adminAddress: '0x0000000000000000000000000000000000000abc',
					storageEnvelope: { sessionKey: legacySessionKey },
				},
				mutation: testCase.mutation,
			}),
		);

		assert.equal(response.status, 200, testCase.name);
		assert.equal(projections.length, 1, testCase.name);
		assert.deepEqual(projections[0].storageEnvelope.sessionKey, legacySessionKey, testCase.name);
		assert.equal(testCase.readValue(projections[0]), testCase.expected, testCase.name);
	}
});

test('SessionWriteCoordinator rejects generic mutation of uncoordinated session keys', async () => {
	const legacySessionKey = {
		iv: 'legacy-iv-value1',
		wrappedKey: 'L'.repeat(64),
	};
	const changedLegacySessionKey = {
		iv: 'legacy-iv-value2',
		wrappedKey: 'M'.repeat(64),
	};
	const cases = [
		{
			name: 'introduction',
			baseConfig: { slug: 'session-a' },
			incomingStorageEnvelope: { sessionKey: legacySessionKey },
		},
		{
			name: 'change',
			baseConfig: { slug: 'session-a', storageEnvelope: { sessionKey: legacySessionKey } },
			incomingStorageEnvelope: { sessionKey: changedLegacySessionKey },
		},
		{
			name: 'removal',
			baseConfig: { slug: 'session-a', storageEnvelope: { sessionKey: legacySessionKey } },
			incomingStorageEnvelope: {},
		},
	];

	for (const testCase of cases) {
		const { state, store } = createTransactionalState();
		const projections = [];
		const coordinator = new SessionWriteCoordinator(
			state,
			{ GROUP_KV: { get: async () => JSON.stringify(testCase.baseConfig || { slug: 'session-a', adminAddress: '0x0000000000000000000000000000000000000abc', storageEnvelope: { sessionKey: legacySessionKey } }) } },
			{
				putSessionConfig: async (_env, _slug, config) => {
					projections.push(config);
				},
			},
		);
		const response = await coordinator.fetch(
			createSessionConfigRequest({
				path: '/session-config/mutate',
				baseConfig: testCase.baseConfig,
				mutation: {
					kind: 'set-config',
					incomingConfig: { storageEnvelope: testCase.incomingStorageEnvelope },
				},
			}),
		);

		assert.equal(response.status, 409, testCase.name);
		assert.equal(projections.length, 0, testCase.name);
		// The config adopted from the deployment, and the mark that no save has replaced it yet.
		assert.deepEqual([...store.keys()].sort(), ['session-config-authority', 'session-config-seeded'], testCase.name);
		assert.deepEqual(store.get('session-config-authority').config, testCase.baseConfig);
	}
});

test('SessionWriteCoordinator repairs a pending key projection after restart without adopting a new candidate', async () => {
	const { state, store } = createTransactionalState();
	const firstCandidate = createWrappedCandidate('D');
	const secondCandidate = createWrappedCandidate('E');
	const interrupted = new SessionWriteCoordinator(
		state,
		{},
		{
			putSessionConfig: async () => {
				throw new Error('projection interrupted');
			},
		},
	);
	const firstResponse = await interrupted.fetch(
		createSessionConfigRequest({
			path: '/session-config/storage-envelope-key/get-or-create',
			candidateRecord: firstCandidate,
		}),
	);
	assert.equal(firstResponse.status, 503);

	const projections = [];
	const restarted = new SessionWriteCoordinator(
		state,
		{},
		{
			putSessionConfig: async (_env, _slug, config) => {
				projections.push(config);
			},
		},
	);
	const retryResponse = await restarted.fetch(
		createSessionConfigRequest({
			path: '/session-config/storage-envelope-key/get-or-create',
			candidateRecord: secondCandidate,
		}),
	);
	const retryBody = await retryResponse.json();

	assert.equal(retryResponse.status, 200);
	assert.equal(retryBody.sessionKey.wrappedKey, firstCandidate.wrappedKey);
	assert.equal(projections.length, 1);
	assert.equal(projections[0].storageEnvelope.sessionKey.wrappedKey, firstCandidate.wrappedKey);
	assert.equal([...store.values()][0].projectionPending, false);
});

test('SessionWriteCoordinator preserves the authoritative key when a current admin submits a stale base config', async () => {
	const { state } = createTransactionalState();
	const projections = [];
	const coordinator = new SessionWriteCoordinator(
		state,
		{},
		{
			putSessionConfig: async (_env, _slug, config) => {
				projections.push(config);
			},
		},
	);
	const candidate = createWrappedCandidate('F');
	await coordinator.fetch(
		createSessionConfigRequest({
			path: '/session-config/storage-envelope-key/get-or-create',
			candidateRecord: candidate,
		}),
	);
	const mutationResponse = await coordinator.fetch(
		createSessionConfigRequest({
			path: '/session-config/mutate',
			mutation: { kind: 'set-limits', incomingLimits: { perIpPerHour: 8 } },
		}),
	);

	assert.equal(mutationResponse.status, 200);
	assert.equal(projections.length, 2);
	assert.equal(projections[1].limits.perIpPerHour, 8);
	assert.equal(projections[1].storageEnvelope.sessionKey.wrappedKey, candidate.wrappedKey);
});

test('SessionWriteCoordinator chooses one payload before concurrent sponsored deploy mutation', async () => {
	const { state, store } = createTransactionalState();
	let releaseFirst;
	const firstCanFinish = new Promise((resolve) => {
		releaseFirst = resolve;
	});
	const calls = [];
	const coordinator = new SessionWriteCoordinator(
		state,
		{ GROUP_KV: {} },
		{
			now: () => 1_000,
			crypto: { randomUUID: () => 'attempt-1' },
			executeDeployHelperRequest: async (request) => {
				calls.push(request);
				await firstCanFinish;
				return {
					ok: true,
					status: 200,
					body: { ok: true, workerUrl: 'https://winner.example.test', envelopeKekSecretSet: true, recoveryKey: 'a'.repeat(64), recoveryKeyFingerprint: 'b'.repeat(64) },
				};
			},
		},
	);

	const first = coordinator.fetch(
		createRequest({
			requestDigest: 'digest-a',
			deployBody: { apiToken: 'cf-sponsor-secret', secrets: { openaiKey: 'sk-provider-secret' } },
			sensitiveValues: ['cf-sponsor-secret', 'sk-provider-secret'],
		}),
	);
	while (calls.length === 0) await Promise.resolve();

	const changed = await readResponse(
		await coordinator.fetch(
			createRequest({
				requestDigest: 'digest-b',
				deployBody: { apiToken: 'cf-other', sessionSlug: 'changed' },
			}),
		),
	);
	assert.equal(changed.status, 409);
	assert.equal(changed.body.body.sponsoredGrantPayloadConflict, true);
	assert.equal(calls.length, 1);

	releaseFirst();
	const winner = await readResponse(await first);
	assert.equal(winner.status, 200);
	assert.equal(winner.body.body.workerUrl, 'https://winner.example.test');
	assert.equal(winner.body.body.recoveryKey, 'a'.repeat(64));
	const replay = await readResponse(await coordinator.fetch(createRequest({ requestDigest: 'digest-a' })));
	assert.equal(replay.body.body.recoveryKey, undefined);
	assert.doesNotMatch(JSON.stringify([...store.values()]), new RegExp('a'.repeat(64)));
	assert.equal(calls.length, 1);
	assert.doesNotMatch(JSON.stringify([...store.values()]), /cf-sponsor-secret|sk-provider-secret/);
});

test('SessionWriteCoordinator returns pending for a concurrent identical payload and replays terminal success', async () => {
	const { state } = createTransactionalState();
	let releaseFirst;
	const firstCanFinish = new Promise((resolve) => {
		releaseFirst = resolve;
	});
	let calls = 0;
	let nowMs = 2_000;
	const coordinator = new SessionWriteCoordinator(
		state,
		{},
		{
			now: () => nowMs,
			crypto: { randomUUID: () => 'attempt-2' },
			executeDeployHelperRequest: async () => {
				calls += 1;
				await firstCanFinish;
				return { ok: true, status: 200, body: { ok: true, workerName: 'worker-a' } };
			},
		},
	);

	const first = coordinator.fetch(createRequest({ requestDigest: 'same-digest' }));
	while (calls === 0) await Promise.resolve();
	// Even after the durable crash-recovery lease ages out, the live object must
	// not start a second helper while its original outbound request is active.
	nowMs += 70_000;
	const pending = await readResponse(await coordinator.fetch(createRequest({ requestDigest: 'same-digest' })));
	assert.equal(pending.status, 503);
	assert.equal(pending.body.body.deploymentRequestPending, true);
	assert.equal(calls, 1);

	releaseFirst();
	await first;
	const replay = await readResponse(await coordinator.fetch(createRequest({ requestDigest: 'same-digest' })));
	assert.equal(replay.status, 200);
	assert.equal(replay.body.body.workerName, 'worker-a');
	assert.equal(calls, 1);
});

test('SessionWriteCoordinator allows one same-digest retry after a retryable helper result', async () => {
	const { state } = createTransactionalState();
	let calls = 0;
	const coordinator = new SessionWriteCoordinator(
		state,
		{},
		{
			now: () => 3_000 + calls,
			crypto: { randomUUID: () => `attempt-${calls + 3}` },
			executeDeployHelperRequest: async () => {
				calls += 1;
				return calls === 1
					? {
							ok: false,
							status: 503,
							body: { error: 'Retry this deployment.', deploymentRequestPending: true },
						}
					: { ok: true, status: 200, body: { ok: true, workerName: 'recovered-worker' } };
			},
		},
	);

	const first = await readResponse(await coordinator.fetch(createRequest({ requestDigest: 'retry-digest' })));
	assert.equal(first.status, 503);
	const second = await readResponse(await coordinator.fetch(createRequest({ requestDigest: 'retry-digest' })));
	assert.equal(second.status, 200);
	assert.equal(second.body.body.workerName, 'recovered-worker');
	assert.equal(calls, 2);
});

test('SessionWriteCoordinator preserves safe retry recovery metadata for the caller', async () => {
	const { state, store } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(
		state,
		{},
		{
			now: () => 4_000,
			crypto: { randomUUID: () => 'attempt-recovery' },
			executeDeployHelperRequest: async () => ({
				ok: false,
				status: 503,
				body: {
					error: 'Upload is pending for cf-sensitive-value.',
					deploymentRequestPending: true,
					orphanResources: {
						kvNamespaceId: 'kv-recover-1',
						kvCleanupStatus: 'retained-upload-pending',
						workerName: 'worker-recover-1',
					},
					bundleDiagnostics: {
						source: 'bundleUrl',
						length: 123,
						sha256: 'a'.repeat(64),
						hasExportDefault: true,
					},
				},
			}),
		},
	);

	const response = await readResponse(
		await coordinator.fetch(
			createRequest({
				requestDigest: 'recovery-digest',
				deployBody: { apiToken: 'cf-sensitive-value' },
				sensitiveValues: ['cf-sensitive-value'],
			}),
		),
	);
	assert.equal(response.status, 503);
	assert.equal(response.body.body.error, 'Upload is pending for [REDACTED].');
	assert.deepEqual(response.body.body.orphanResources, {
		kvNamespaceId: 'kv-recover-1',
		kvCleanupStatus: 'retained-upload-pending',
		workerName: 'worker-recover-1',
	});
	assert.deepEqual(response.body.body.bundleDiagnostics, {
		source: 'bundleUrl',
		length: 123,
		sha256: 'a'.repeat(64),
		hasExportDefault: true,
	});
	assert.doesNotMatch(JSON.stringify([...store.values()]), /cf-sensitive-value/);
});

test('executeCoordinatedSponsoredDeploy fails closed without a Durable Object binding', async () => {
	const result = await executeCoordinatedSponsoredDeploy({
		env: { GROUP_KV: {} },
		grantToken: 'grant-a',
		requestDigest: 'digest-a',
		deployBody: { apiToken: 'must-not-run' },
	});
	assert.equal(result.status, 503);
	assert.equal(result.body.deploymentRequestPending, true);
	assert.match(result.body.error, /no Cloudflare action was attempted/i);
});

test('executeCoordinatedSponsoredDeploy routes one grant identity to its coordinator object', async () => {
	const calls = [];
	const result = await executeCoordinatedSponsoredDeploy({
		env: {
			CE_SESSION_COORDINATOR: {
				idFromName: (name) => {
					calls.push(['idFromName', name]);
					return `id:${name}`;
				},
				get: (id) => ({
					fetch: async (url, init) => {
						calls.push(['fetch', id, url, init]);
						return new Response(
							JSON.stringify({
								ok: true,
								status: 200,
								body: { ok: true, workerName: 'coordinated-worker' },
							}),
							{ status: 200, headers: { 'Content-Type': 'application/json' } },
						);
					},
				}),
			},
		},
		grantToken: 'grant-stable-id',
		requestDigest: 'digest-stable-id',
		deployBody: { apiToken: 'cf-transient-secret' },
		sensitiveValues: ['cf-transient-secret'],
	});

	assert.equal(calls[0][0], 'idFromName');
	assert.match(calls[0][1], /^[0-9a-f]{64}$/);
	assert.equal(calls[1][0], 'fetch');
	assert.equal(calls[1][1], `id:${calls[0][1]}`);
	assert.equal(calls[1][2], 'https://session-coordinator.internal/sponsored-deploy');
	assert.equal(JSON.parse(calls[1][3].body).deployBody.apiToken, 'cf-transient-secret');
	assert.deepEqual(result, {
		ok: true,
		status: 200,
		body: { ok: true, workerName: 'coordinated-worker' },
	});
});

test('SessionWriteCoordinator reserves one faucet transfer and durably replays its safe terminal receipt', async () => {
	const { state, store } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(state, {});
	const reserve = () =>
		coordinator.fetch(
			createCoordinatorRequest('/sponsored-faucet/reserve', {
				requestDigest: 'faucet-digest',
			}),
		);
	const [first, second] = await Promise.all([reserve(), reserve()]);
	const firstBody = await first.json();
	const secondBody = await second.json();
	assert.deepEqual(new Set([firstBody.kind, secondBody.kind]), new Set(['execute', 'pending']));

	const finalized = await coordinator.fetch(
		createCoordinatorRequest('/sponsored-faucet/finalize', {
			requestDigest: 'faucet-digest',
			receipt: {
				status: 200,
				body: { txHash: `0x${'12'.repeat(32)}`, privateKey: 'must-not-persist' },
			},
		}),
	);
	assert.equal(finalized.status, 200);
	const replay = await reserve();
	const replayBody = await replay.json();
	assert.equal(replayBody.kind, 'terminal');
	assert.equal(replayBody.receipt.body.txHash, `0x${'12'.repeat(32)}`);
	assert.doesNotMatch(JSON.stringify([...store.values()]), /must-not-persist|privateKey/);
});

for (const route of ['/deploy-helper', '/sponsored-deploy']) {
	for (const enabled of [true, false]) {
		test(`SessionWriteCoordinator preserves Wrapped deployment proof through ${route} replay (enabled=${enabled})`, async () => {
			const { state, store } = createTransactionalState();
			let calls = 0;
			const capability = { version: 1, enabled, origin: 'https://wrapped.example.test', protocolVersion: 1, revision: 'wrapped-fixture', verifiedAt: '2026-01-01T00:00:00.000Z' };
			const proof = { ok: true, protocolVersion: 1, authorityPinned: true, accessEnabled: enabled };
			const coordinator = new SessionWriteCoordinator(state, {}, {
				lookupCloudflareAccount: async () => ({ ok: true, accountId: 'fixture-account' }),
				executeDeployHelperRequest: async () => {
					calls += 1;
					return { ok: true, status: 200, body: {
						ok: true, deploymentKind: 'agent_session_wrapped', workerName: 'fixture-wrapped',
						resources: { kvNamespaceId: 'fixture-kv', kvReused: false, apiToken: 'fixture-secret' },
						health: { ...proof, privateKey: 'fixture-secret' },
						agentSessionWrapped: { ...capability, apiToken: 'fixture-secret' },
						secrets: { generated: ['fixture-secret'] },
					} };
				},
			});
			const payload = { requestDigest: 'wrapped-digest', immutableIdentityDigest: 'wrapped-identity', deployBody: { apiToken: 'fixture-secret' }, sensitiveValues: ['fixture-secret'] };
			for (let attempt = 0; attempt < 2; attempt += 1) {
				const result = await readResponse(await coordinator.fetch(createCoordinatorRequest(route, payload)));
				assert.equal(result.status, 200);
				assert.equal(result.body.body.deploymentKind, 'agent_session_wrapped');
				assert.deepEqual(result.body.body.agentSessionWrapped, capability);
				assert.deepEqual(result.body.body.health, proof);
				assert.deepEqual(result.body.body.resources, { kvNamespaceId: 'fixture-kv', kvReused: false });
				assert.equal(result.body.body.secrets, undefined);
			}
			assert.equal(calls, 1);
			assert.doesNotMatch(JSON.stringify([...store.values()]), /fixture-secret|apiToken|privateKey/);
		});
	}
}

test('SessionWriteCoordinator binds direct deployment recovery to account and immutable identity', async () => {
	const { state, store } = createTransactionalState();
	let release;
	const canFinish = new Promise((resolve) => {
		release = resolve;
	});
	let deployCalls = 0;
	let nowMs = 30_000;
	const coordinator = new SessionWriteCoordinator(
		state,
		{},
		{
			now: () => nowMs,
			lookupCloudflareAccount: async ({ apiToken }) => ({
				ok: true,
				accountId: apiToken === 'token-other-account' ? 'account-b' : 'account-a',
			}),
			executeDeployHelperRequest: async () => {
				deployCalls += 1;
				await canFinish;
				return {
					ok: true,
					status: 200,
					body: {
						ok: true,
						workerName: 'worker-a',
						configVerified: true,
						writesSessionConfig: true,
						writesSessionSecrets: true,
					},
				};
			},
			crypto: { randomUUID: () => 'direct-attempt' },
		},
	);
	const payload = {
		requestDigest: 'full-digest-a',
		immutableIdentityDigest: 'immutable-digest-a',
		deployBody: { apiToken: 'token-a', deploymentRequestId: 'request-a' },
		sensitiveValues: ['token-a'],
	};
	const firstPromise = coordinator.fetch(createCoordinatorRequest('/deploy-helper', payload));
	// Direct coordination hashes its stable identity before invoking the helper.
	// Yield a full event-loop turn so Web Crypto can settle; a microtask-only
	// spin would starve the digest callback and make this concurrency probe hang.
	while (deployCalls === 0) await new Promise((resolve) => setImmediate(resolve));
	nowMs += 70_000;
	const pending = await coordinator.fetch(createCoordinatorRequest('/deploy-helper', payload));
	assert.equal(pending.status, 503);
	assert.equal(deployCalls, 1);
	release();
	assert.equal((await firstPromise).status, 200);

	const exactReplay = await readResponse(await coordinator.fetch(createCoordinatorRequest('/deploy-helper', payload)));
	assert.equal(exactReplay.status, 200);
	assert.equal(exactReplay.body.body.configVerified, true);
	assert.equal(exactReplay.body.body.writesSessionConfig, true);
	assert.equal(exactReplay.body.body.writesSessionSecrets, true);
	assert.equal(exactReplay.body.body.partial, undefined);

	const mutableReplay = await coordinator.fetch(
		createCoordinatorRequest('/deploy-helper', {
			...payload,
			requestDigest: 'full-digest-config-drift',
			deployBody: { ...payload.deployBody, apiToken: 'rotated-token', sessionName: 'Updated' },
			sensitiveValues: ['rotated-token'],
		}),
	);
	const mutableReplayResult = await readResponse(mutableReplay);
	assert.equal(mutableReplayResult.status, 200);
	assert.equal(mutableReplayResult.body.body.partial, true);
	assert.equal(mutableReplayResult.body.body.configVerified, false);
	assert.equal(mutableReplayResult.body.body.writesSessionConfig, false);
	assert.equal(mutableReplayResult.body.body.writesSessionSecrets, false);
	assert.equal(deployCalls, 1);

	const identityConflict = await readResponse(
		await coordinator.fetch(
			createCoordinatorRequest('/deploy-helper', {
				...payload,
				immutableIdentityDigest: 'immutable-digest-b',
			}),
		),
	);
	assert.equal(identityConflict.status, 409);
	assert.equal(identityConflict.body.body.deploymentRequestTerminal, true);
	const accountConflict = await readResponse(
		await coordinator.fetch(
			createCoordinatorRequest('/deploy-helper', {
				...payload,
				deployBody: { ...payload.deployBody, apiToken: 'token-other-account' },
				sensitiveValues: ['token-other-account'],
			}),
		),
	);
	assert.equal(accountConflict.status, 409);
	assert.equal(accountConflict.body.body.deploymentRequestTerminal, true);
	assert.equal(deployCalls, 1);
	assert.doesNotMatch(JSON.stringify([...store.values()]), /token-a|rotated-token|token-other-account|deployBody/);
});

test('SessionWriteCoordinator recovers an expired direct-deploy lease after an object crash', async () => {
	const { state, store } = createTransactionalState();
	store.set('direct-deploy', {
		version: 1,
		state: 'running',
		requestDigest: 'pre-crash-digest',
		immutableIdentityDigest: 'immutable-digest-a',
		accountId: 'account-a',
		attemptId: 'crashed-attempt',
		startedAtMs: 1_000,
	});
	let deployCalls = 0;
	const coordinator = new SessionWriteCoordinator(
		state,
		{},
		{
			now: () => 70_000,
			crypto: { randomUUID: () => 'recovery-attempt' },
			lookupCloudflareAccount: async () => ({ ok: true, accountId: 'account-a' }),
			executeDeployHelperRequest: async () => {
				deployCalls += 1;
				return { ok: true, status: 200, body: { ok: true, workerName: 'reconciled-worker' } };
			},
		},
	);

	const recovered = await coordinator.fetch(
		createCoordinatorRequest('/deploy-helper', {
			requestDigest: 'post-crash-digest',
			immutableIdentityDigest: 'immutable-digest-a',
			deployBody: { apiToken: 'rotated-after-crash', deploymentRequestId: 'request-a' },
			sensitiveValues: ['rotated-after-crash'],
		}),
	);
	assert.equal(recovered.status, 200);
	assert.equal(deployCalls, 1);
	assert.equal(store.get('direct-deploy').state, 'terminal');
	assert.equal(store.get('direct-deploy').requestDigest, 'post-crash-digest');
	assert.doesNotMatch(JSON.stringify([...store.values()]), /rotated-after-crash/);
});

test('SessionWriteCoordinator retries retryable direct deployment after mutable payload drift', async () => {
	const { state, store } = createTransactionalState();
	let deployCalls = 0;
	const coordinatedRequestDigests = [];
	const coordinator = new SessionWriteCoordinator(
		state,
		{},
		{
			now: () => 80_000 + deployCalls,
			crypto: { randomUUID: () => `retry-attempt-${deployCalls + 1}` },
			lookupCloudflareAccount: async () => ({ ok: true, accountId: 'account-a' }),
			executeDeployHelperRequest: async ({ coordinatedRequestDigest }) => {
				coordinatedRequestDigests.push(coordinatedRequestDigest);
				deployCalls += 1;
				return deployCalls === 1
					? {
							ok: false,
							status: 503,
							body: { error: 'Propagation pending.', deploymentRequestPending: true },
							fallbackEligible: true,
						}
					: { ok: true, status: 200, body: { ok: true, workerName: 'recovered-worker' } };
			},
		},
	);
	const basePayload = {
		requestDigest: 'full-digest-before-drift',
		immutableIdentityDigest: 'immutable-digest-a',
		deployBody: { apiToken: 'token-before-drift', deploymentRequestId: 'request-a' },
		sensitiveValues: ['token-before-drift'],
	};

	const first = await coordinator.fetch(createCoordinatorRequest('/deploy-helper', basePayload));
	assert.equal(first.status, 503);
	const retry = await coordinator.fetch(
		createCoordinatorRequest('/deploy-helper', {
			...basePayload,
			requestDigest: 'full-digest-after-drift',
			deployBody: {
				...basePayload.deployBody,
				apiToken: 'token-after-drift',
				sessionName: 'Mutable recovery edit',
			},
			sensitiveValues: ['token-after-drift'],
		}),
	);
	assert.equal(retry.status, 200);
	assert.equal(deployCalls, 2);
	assert.equal(coordinatedRequestDigests.length, 2);
	assert.match(coordinatedRequestDigests[0], /^[0-9a-f]{64}$/);
	assert.equal(coordinatedRequestDigests[1], coordinatedRequestDigests[0]);
	assert.equal(store.get('direct-deploy').state, 'terminal');
	assert.doesNotMatch(JSON.stringify([...store.values()]), /token-before-drift|token-after-drift/);
});

test('SessionWriteCoordinator stores results-analysis drafts outside request ledger and replays by draft id', async () => {
	const { state, store } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(state, {}, { now: () => 1_000, crypto: { randomUUID: () => 'attempt-1' } });
	const reservation = await coordinator.reserveResultsAnalysis({
		requestId: 'req-1',
		reservationKey: 'rk-1',
		sourceSignature: 'source-1',
		viewSignature: 'view-1',
		refresh: true,
		trigger: 'manual',
	});
	assert.deepEqual(reservation, { kind: 'execute', attemptId: 'attempt-1' });
	const largeDraft = {
		draftId: 'draft-1',
		generatedAt: '2026-09-17T00:00:00.000Z',
		artifact: { large: 'x'.repeat(130_000) },
		snapshot: { responses: [{ answer: 'x'.repeat(130_000) }] },
		source: { signature: 'source-1' },
		sections: ['breakdown'],
		participantWatermark: ['p1', 'p2'],
	};
	await coordinator.finalizeResultsAnalysis({
		requestId: 'req-1',
		reservationKey: 'rk-1',
		attemptId: 'attempt-1',
		success: true,
		receipt: { ok: true, draft: largeDraft },
	});
	const ledger = store.get('results-analysis-v1');
	assert.equal(ledger.requests['req-1'].draftId, 'draft-1');
	assert.equal(ledger.requests['req-1'].receipt, undefined);
	assert.equal(ledger.lastGood.participantWatermark, undefined);
	const draftMeta = store.get('results-analysis-draft-v1');
	assert.equal(draftMeta.chunked, true);
	assert.ok(draftMeta.chunkCount > 1);
	for (let index = 0; index < draftMeta.chunkCount; index += 1) {
		assert.ok(new TextEncoder().encode(store.get(`results-analysis-draft-v1:chunk:${index}`)).length < 120_000);
	}
	const status = await coordinator.readResultsAnalysisStatus();
	assert.equal(status.lastGood.artifact.large.length, 130_000);
	assert.deepEqual(status.lastGood.participantWatermark, ['p1', 'p2']);
	const replay = await coordinator.reserveResultsAnalysis({
		requestId: 'req-1',
		reservationKey: 'rk-1',
		sourceSignature: 'source-1',
		viewSignature: 'view-1',
		refresh: true,
		trigger: 'manual',
	});
	assert.equal(replay.kind, 'terminal');
	assert.equal(replay.draft.draftId, 'draft-1');

	const secondSuccess = await coordinator.reserveResultsAnalysis({
		requestId: 'req-2',
		reservationKey: 'rk-2',
		sourceSignature: 'source-2',
		viewSignature: 'view-1',
		refresh: true,
		trigger: 'manual',
	});
	assert.equal(secondSuccess.kind, 'execute');
	await coordinator.finalizeResultsAnalysis({
		requestId: 'req-2',
		reservationKey: 'rk-2',
		attemptId: secondSuccess.attemptId,
		success: true,
		receipt: { ok: true, draft: { ...largeDraft, draftId: 'draft-2', source: { signature: 'source-2' } } },
	});
	const oldReplay = await coordinator.reserveResultsAnalysis({
		requestId: 'req-1',
		reservationKey: 'rk-1',
		sourceSignature: 'source-1',
		viewSignature: 'view-1',
		refresh: true,
		trigger: 'manual',
	});
	assert.equal(oldReplay.kind, 'failed');
	assert.equal(oldReplay.status, 409);

	const second = await coordinator.reserveResultsAnalysis({
		requestId: 'req-oversized',
		reservationKey: 'rk-oversized',
		sourceSignature: 'source-oversized',
		viewSignature: 'view-1',
		refresh: true,
		trigger: 'manual',
	});
	assert.equal(second.kind, 'execute');
	const oversizedResult = await coordinator.finalizeResultsAnalysis({
		requestId: 'req-oversized',
		reservationKey: 'rk-oversized',
		attemptId: 'attempt-1',
		success: true,
		receipt: { ok: true, draft: { ...largeDraft, draftId: 'draft-too-large', artifact: { large: 'z'.repeat(4_700_000) } } },
	});
	assert.equal(oversizedResult.ok, false);
	assert.equal(oversizedResult.status, 413);
	const preserved = await coordinator.readResultsAnalysisStatus();
	assert.equal(preserved.lastGood.draftId, 'draft-2');
	assert.equal(preserved.jobState, 'failed');
	assert.equal(preserved.active, null);
	assert.equal(preserved.lastFailure.status, 413);
	assert.match(preserved.lastFailure.error, /^AI Views could not be saved: its answers and views come to 4\.9 million characters, over its limit of 4\.6 million .*Hidden questions are left out of AI Views/);
	assert.equal(store.get('results-analysis-v1').requests['req-oversized'].state, 'failed');
});

test('SessionWriteCoordinator preserves queued results-analysis ACL and lock metadata', async () => {
	const { state, store } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(state, {}, { now: () => 1_000 });
	const result = await coordinator.enqueueResultsAnalysisAutoJob({
		slug: 'session-a',
		requestId: 'auto-1',
		committedResponses: [{
			metadata: {
				id: 'r1',
				responder: '0x1111111111111111111111111111111111111111',
				createdAt: '2026-09-17T00:00:00.000Z',
				payloadAccessControl: { gate: 'group_gate', encryption: 'none', groupIds: ['private'] },
			},
			payload: { sessionSlug: 'session-a', questionId: 'q1', answer: { value: 'secret', ciphertext: 'cipher' }, additional: 'plain fragment' },
		}],
	});
	assert.equal(result.ok, true);
	const job = store.get('results-analysis-auto-job-v1');
	assert.deepEqual(job.committedResponses[0].metadata.payloadAccessControl, { gate: 'group_gate', encryption: 'none', groupIds: ['private'] });
	assert.equal(job.committedResponses[0].payload.locked, true);
});

test('SessionWriteCoordinator keeps empty public encrypted envelopes unlocked and marks non-empty encrypted envelopes locked', async () => {
	const publicState = createTransactionalState();
	const publicCoordinator = new SessionWriteCoordinator(publicState.state, {}, { now: () => 1_000 });
	const publicResult = await publicCoordinator.enqueueResultsAnalysisAutoJob({
		slug: 'session-a',
		requestId: 'auto-public',
		committedResponses: [{
			metadata: {
				id: 'public',
				responder: '0x1111111111111111111111111111111111111111',
				createdAt: '2026-09-17T00:00:00.000Z',
			},
			payload: {
				sessionSlug: 'session-a',
				questionId: 'q1',
				answer: { value: 'public', encrypted: false, hash: '', encryptedPortion: '' },
				additional: { value: 'public note', encrypted: false, hash: '', encryptedPortion: '' },
			},
		}],
	});
	assert.equal(publicResult.ok, true);
	const publicJob = publicState.store.get('results-analysis-auto-job-v1');
	assert.equal(publicJob.committedResponses[0].payload.locked, undefined);
	assert.equal(publicJob.committedResponses[0].payload.answer.encryptedPortion, '');
	assert.equal(publicJob.committedResponses[0].payload.additional.encryptedPortion, '');

	const lockedState = createTransactionalState();
	const lockedCoordinator = new SessionWriteCoordinator(lockedState.state, {}, { now: () => 1_000 });
	const lockedResult = await lockedCoordinator.enqueueResultsAnalysisAutoJob({
		slug: 'session-a',
		requestId: 'auto-locked',
		committedResponses: [{
			metadata: {
				id: 'locked',
				responder: '0x2222222222222222222222222222222222222222',
				createdAt: '2026-09-17T00:00:00.000Z',
			},
			payload: {
				sessionSlug: 'session-a',
				questionId: 'q1',
				answer: { value: 'secret', encrypted: false, hash: '', encryptedPortion: 'ciphertext' },
			},
		}],
	});
	assert.equal(lockedResult.ok, true);
	const lockedJob = lockedState.store.get('results-analysis-auto-job-v1');
	assert.equal(lockedJob.committedResponses[0].payload.locked, true);
	assert.equal(lockedJob.committedResponses[0].payload.answer.encryptedPortion, 'ciphertext');
});

test('SessionWriteCoordinator does not lock a response for a cleared field that kept its lock flag', async () => {
	const { state, store } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(state, {}, { now: () => 1_000 });
	// Clients up to 0.6.7 uploaded a cleared locked answer like this.
	const cleared = { value: '', encrypted: true, encryptionAudience: 'self_admin', hash: '', encryptedPortion: '' };
	const result = await coordinator.enqueueResultsAnalysisAutoJob({
		slug: 'session-a',
		requestId: 'auto-cleared',
		committedResponses: [{
			metadata: { id: 'cleared', responder: '0x1111111111111111111111111111111111111111', createdAt: '2026-09-17T00:00:00.000Z' },
			payload: {
				sessionSlug: 'session-a',
				questionId: 'q1',
				answer: cleared,
				additional: { value: 'public note', encrypted: false, hash: '', encryptedPortion: '' },
			},
		}],
	});
	assert.equal(result.ok, true);
	const job = store.get('results-analysis-auto-job-v1');
	assert.equal(job.committedResponses[0].payload.locked, undefined);
	assert.deepEqual(job.committedResponses[0].payload.answer, cleared);
});


test('SessionWriteCoordinator keeps below-threshold automatic jobs for bounded delayed rechecks', async () => {
	let now = 1_000;
	const alarms = [];
	const { state, store } = createTransactionalState();
	state.storage.setAlarm = async (timestamp) => alarms.push(timestamp);
	const coordinator = new SessionWriteCoordinator(state, {}, {
		now: () => now,
		runResultsAnalysisAutoJob: async () => ({ ok: true, skipped: true, reason: 'threshold_not_met', newDistinctCount: 12, threshold: 100 }),
	});
	await coordinator.enqueueResultsAnalysisAutoJob({
		slug: 'session-a',
		requestId: 'auto-threshold',
		committedResponses: [{
			metadata: { id: 'r1', responder: '0x1111111111111111111111111111111111111111', createdAt: '2026-09-17T00:00:00.000Z' },
			payload: { sessionSlug: 'session-a', questionId: 'q1', answer: 'a' },
		}],
	});
	alarms.length = 0;
	const first = await coordinator.runQueuedResultsAnalysisAutoJob();
	assert.equal(first.reason, 'threshold_not_met');
	assert.equal(first.recheckScheduled, true);
	assert.equal(first.thresholdRecheckAttempts, 1);
	assert.equal(alarms[0], 31_000);
	assert.equal(store.get('results-analysis-auto-job-v1').thresholdRecheckAttempts, 1);
	assert.equal((await coordinator.readResultsAnalysisStatus()).jobState, 'queued');

	now = 2_000;
	alarms.length = 0;
	const second = await coordinator.runQueuedResultsAnalysisAutoJob();
	assert.equal(second.recheckScheduled, true);
	assert.equal(second.thresholdRecheckAttempts, 2);
	assert.equal(alarms[0], 62_000);
	assert.equal(store.get('results-analysis-auto-job-v1').thresholdRecheckAttempts, 2);

	now = 3_000;
	alarms.length = 0;
	const terminalBelowThreshold = await coordinator.runQueuedResultsAnalysisAutoJob();
	assert.equal(terminalBelowThreshold.reason, 'threshold_not_met');
	assert.equal(terminalBelowThreshold.recheckScheduled, undefined);
	assert.equal(store.has('results-analysis-auto-job-v1'), false);
	assert.equal(alarms.length, 0);
});

test('SessionWriteCoordinator leaves ineligible automatic analysis retryable after later responses', async () => {
	const { state, store } = createTransactionalState();
	let eligible = false;
	const coordinator = new SessionWriteCoordinator(state, {}, {
		now: () => 1_000,
		runResultsAnalysisAutoJob: async ({ deps }) => {
			const status = await deps.readCoordinatedResultsAnalysisStatus();
			assert.equal(status.state.lastFailure, null);
			return eligible ? { ok: true } : { ok: false, status: 422, error: 'Not enough responses.' };
		},
	});
	const job = { slug: 'session-a', requestId: 'auto-ineligible', committedResponses: [] };
	await coordinator.enqueueResultsAnalysisAutoJob(job);
	assert.equal((await coordinator.runQueuedResultsAnalysisAutoJob()).status, 422);
	assert.equal(store.has('results-analysis-auto-job-v1'), false);
	assert.equal((await coordinator.readResultsAnalysisStatus()).lastFailure, null);
	eligible = true;
	await coordinator.enqueueResultsAnalysisAutoJob({ ...job, requestId: 'auto-eligible' });
	assert.equal((await coordinator.runQueuedResultsAnalysisAutoJob()).ok, true);
});

test('SessionWriteCoordinator clears failed automatic queues so status surfaces retry state', async () => {
	const { state, store } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(state, {}, {
		now: () => 1_000,
		runResultsAnalysisAutoJob: async () => { throw new Error('provider unavailable'); },
	});
	await coordinator.enqueueResultsAnalysisAutoJob({
		slug: 'session-a',
		requestId: 'auto-fail',
		committedResponses: [{
			metadata: { id: 'r1', responder: '0x1111111111111111111111111111111111111111', createdAt: '2026-09-17T00:00:00.000Z' },
			payload: { sessionSlug: 'session-a', questionId: 'q1', answer: 'a' },
		}],
	});
	await coordinator.alarm();
	assert.equal(store.has('results-analysis-auto-job-v1'), false);
	const status = await coordinator.readResultsAnalysisStatus();
	assert.equal(status.jobState, 'failed');
	assert.equal(status.queued, null);
	assert.equal(status.lastFailure.requestId, 'auto-fail');
	assert.equal(status.lastFailure.error, 'provider unavailable');
});

for (const [retryAfterMs, delay] of [[120_000, 120_000], [7_200_000, 1_800_000], [undefined, 60_000]]) {
	test(`SessionWriteCoordinator honours bounded Retry-After: ${retryAfterMs}`, async () => {
		const { state } = createTransactionalState();
		const alarms = [];
		state.storage.setAlarm = async (time) => alarms.push(time);
		const coordinator = new SessionWriteCoordinator(state, {}, {
			now: () => 1_000,
			runResultsAnalysisAutoJob: async () => ({ ok: false, status: 503, error: 'Busy', retryAfterMs }),
		});
		await coordinator.enqueueResultsAnalysisAutoJob({ slug: 'session-a', requestId: 'retry-after' });
		alarms.length = 0;
		await coordinator.runQueuedResultsAnalysisAutoJob();
		assert.deepEqual(alarms, [1_000 + delay]);
		const failure = (await coordinator.readResultsAnalysisStatus()).lastFailure;
		assert.equal(failure.nextAttemptAtMs, 1_000 + delay);
		assert.equal(failure.retryAttempt, 1);
	});
}

test('SessionWriteCoordinator retries a temporary automatic failure with backoff, then recovers', async () => {
	let now = 1_000;
	const alarms = [];
	const runs = [];
	const outcomes = [{ ok: false, status: 503, jobState: 'failed', error: 'Provider unavailable.' }, { ok: true, status: 200, jobState: 'succeeded' }];
	const { state, store } = createTransactionalState();
	state.storage.setAlarm = async (timestamp) => alarms.push(timestamp);
	const coordinator = new SessionWriteCoordinator(state, {}, {
		now: () => now,
		runResultsAnalysisAutoJob: async ({ job }) => {
			runs.push(job.requestId);
			return outcomes.shift();
		},
	});
	const answer = (id) => ({
		metadata: { id, responder: '0x1111111111111111111111111111111111111111', createdAt: '2026-09-17T00:00:00.000Z' },
		payload: { sessionSlug: 'session-a', questionId: 'q1', answer: 'a' },
	});
	await coordinator.enqueueResultsAnalysisAutoJob({ slug: 'session-a', requestId: 'auto-upload:r1', committedResponses: [answer('r1')] });
	alarms.length = 0;
	assert.equal((await coordinator.runQueuedResultsAnalysisAutoJob()).status, 503);
	let status = await coordinator.readResultsAnalysisStatus();
	assert.equal(status.jobState, 'queued');
	assert.equal(status.lastFailure.retryAttempt, 1);
	assert.equal(status.lastFailure.nextAttemptAtMs, 61_000);
	assert.deepEqual(alarms, [61_000]);

	// A new answer wakes the queue early; it joins the job, which keeps waiting.
	now = 2_000;
	await coordinator.enqueueResultsAnalysisAutoJob({ slug: 'session-a', requestId: 'auto-upload:r2', committedResponses: [answer('r2')] });
	alarms.length = 0;
	assert.equal((await coordinator.runQueuedResultsAnalysisAutoJob()).reason, 'automatic_retry_scheduled');
	assert.deepEqual(alarms, [61_000]);
	assert.equal(store.get('results-analysis-auto-job-v1').retryAttempt, 1);
	assert.deepEqual(runs, ['auto-upload:r1']);

	now = 61_000;
	assert.equal((await coordinator.runQueuedResultsAnalysisAutoJob()).ok, true);
	assert.deepEqual(runs, ['auto-upload:r1', 'auto-upload:r2']);
	assert.equal(store.has('results-analysis-auto-job-v1'), false);
});

test('SessionWriteCoordinator retries a failure after an upload merges during the run', async () => {
	const { state, store } = createTransactionalState();
	const alarms = [];
	state.storage.setAlarm = async (timestamp) => alarms.push(timestamp);
	const answer = (id) => ({ metadata: { id, responder: '0x1111111111111111111111111111111111111111' }, payload: { questionId: 'q1', answer: id } });
	const coordinator = new SessionWriteCoordinator(state, {}, {
		now: () => 1_000,
		runResultsAnalysisAutoJob: async () => {
			await coordinator.enqueueResultsAnalysisAutoJob({ slug: 'session-a', requestId: 'auto-new', committedResponses: [answer('r2')] });
			return { ok: false, status: 503, error: 'Provider unavailable.' };
		},
	});
	await coordinator.enqueueResultsAnalysisAutoJob({ slug: 'session-a', requestId: 'auto-old', committedResponses: [answer('r1')] });
	await coordinator.runQueuedResultsAnalysisAutoJob();
	const status = await coordinator.readResultsAnalysisStatus();
	assert.equal(status.lastFailure.retryAttempt, 1);
	assert.equal(status.lastFailure.nextAttemptAtMs, 61_000);
	assert.equal(status.lastFailure.retriesExhausted, undefined);
	assert.equal(alarms.at(-1), 61_000);
	const queued = store.get('results-analysis-auto-job-v1');
	assert.equal(queued.requestId, 'auto-new:retry-1');
	assert.deepEqual(queued.committedResponses.map((entry) => entry.metadata.id), ['r1', 'r2']);
});

test('SessionWriteCoordinator resets retry attempts after success with a mid-run upload', async () => {
	const { state, store } = createTransactionalState();
	let now = 1_000;
	let run = 0;
	const coordinator = new SessionWriteCoordinator(state, {}, {
		now: () => now,
		runResultsAnalysisAutoJob: async () => {
			if (++run === 2) {
				await coordinator.enqueueResultsAnalysisAutoJob({ slug: 'session-a', requestId: 'auto-new', committedResponses: [{ metadata: { id: 'r2', responder: '0x1111111111111111111111111111111111111111' }, payload: { answer: 'new' } }] });
				return { ok: true, jobState: 'succeeded' };
			}
			return { ok: false, status: 503, error: 'Provider unavailable.' };
		},
	});
	await coordinator.enqueueResultsAnalysisAutoJob({ slug: 'session-a', requestId: 'auto-old', committedResponses: [] });
	await coordinator.runQueuedResultsAnalysisAutoJob();
	now = 61_000;
	await coordinator.runQueuedResultsAnalysisAutoJob();
	const queued = store.get('results-analysis-auto-job-v1');
	assert.equal(queued.requestId, 'auto-new');
	assert.equal(queued.retryAttempt, undefined);
	assert.equal(queued.committedResponses[0].metadata.id, 'r2');
	now = 62_000;
	await coordinator.runQueuedResultsAnalysisAutoJob();
	assert.equal((await coordinator.readResultsAnalysisStatus()).lastFailure.retryAttempt, 1);
});

test('SessionWriteCoordinator pauses automatic analysis after its retries or a permanent failure', async () => {
	let now = 1_000;
	const alarms = [];
	let failure = { ok: false, status: 503, jobState: 'failed', error: 'Provider unavailable.' };
	const { state, store } = createTransactionalState();
	state.storage.setAlarm = async (timestamp) => alarms.push(timestamp);
	const coordinator = new SessionWriteCoordinator(state, {}, {
		now: () => now,
		runResultsAnalysisAutoJob: async () => failure,
	});
	await coordinator.enqueueResultsAnalysisAutoJob({ slug: 'session-a', requestId: 'auto-upload:r1', committedResponses: [] });
	alarms.length = 0;
	for (const delay of [60_000, 5 * 60_000, 30 * 60_000]) {
		await coordinator.runQueuedResultsAnalysisAutoJob();
		assert.equal(alarms.at(-1), now + delay);
		now += delay;
	}
	alarms.length = 0;
	await coordinator.runQueuedResultsAnalysisAutoJob();
	assert.equal(store.has('results-analysis-auto-job-v1'), false);
	assert.deepEqual(alarms, []);
	let status = await coordinator.readResultsAnalysisStatus();
	assert.equal(status.jobState, 'failed');
	assert.equal(status.lastFailure.retriesExhausted, true);
	assert.equal(status.lastFailure.nextAttemptAtMs, undefined);

	failure = { ok: false, status: 403, jobState: 'unsupported', error: 'AI scope is disabled for this session.' };
	await coordinator.enqueueResultsAnalysisAutoJob({ slug: 'session-a', requestId: 'auto-upload:r2', committedResponses: [] });
	alarms.length = 0;
	await coordinator.runQueuedResultsAnalysisAutoJob();
	assert.equal(store.has('results-analysis-auto-job-v1'), false);
	assert.deepEqual(alarms, []);
	status = await coordinator.readResultsAnalysisStatus();
	assert.equal(status.lastFailure.status, 403);
	assert.equal(status.lastFailure.retriesExhausted, undefined);
});

test('SessionWriteCoordinator expires abandoned results-analysis leases and treats failed request replay as terminal', async () => {
	let now = 1_000;
	let attempt = 0;
	const { state } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(state, {}, {
		now: () => now,
		crypto: { randomUUID: () => `attempt-${++attempt}` },
	});
	const first = await coordinator.reserveResultsAnalysis({
		requestId: 'req-1',
		reservationKey: 'rk-1',
		sourceSignature: 'source-1',
		viewSignature: 'view-1',
		refresh: true,
		trigger: 'manual',
	});
	assert.equal(first.kind, 'execute');
	const pending = await coordinator.reserveResultsAnalysis({
		requestId: 'req-2',
		reservationKey: 'rk-2',
		sourceSignature: 'source-2',
		viewSignature: 'view-1',
		refresh: true,
		trigger: 'manual',
	});
	assert.equal(pending.kind, 'pending');
	now += 15 * 60 * 1000;
	const recovered = await coordinator.reserveResultsAnalysis({
		requestId: 'req-2',
		reservationKey: 'rk-2',
		sourceSignature: 'source-2',
		viewSignature: 'view-1',
		refresh: true,
		trigger: 'manual',
	});
	assert.equal(recovered.kind, 'execute');
	await coordinator.finalizeResultsAnalysis({
		requestId: 'req-2',
		reservationKey: 'rk-2',
		attemptId: recovered.attemptId,
		success: false,
		receipt: { ok: false, status: 502, error: 'provider failed' },
	});
	const failedReplay = await coordinator.reserveResultsAnalysis({
		requestId: 'req-2',
		reservationKey: 'rk-2',
		sourceSignature: 'source-2',
		viewSignature: 'view-1',
		refresh: true,
		trigger: 'manual',
	});
	assert.equal(failedReplay.kind, 'failed');
	assert.equal(failedReplay.error, 'provider failed');
});

test('hosted faucet quota counts payouts, releases refusals, and caps concurrent reservations at three', async () => {
	const { state } = createTransactionalState();
	let now = Date.UTC(2030, 0, 1, 12);
	const coordinator = new SessionWriteCoordinator(state, {}, { now: () => now });
	const reserve = async (requestId) => readResponse(await coordinator.fetch(createCoordinatorRequest('/hosted-faucet/reserve', { requestId })));
	const finish = async (requestId, sent) => readResponse(await coordinator.fetch(createCoordinatorRequest('/hosted-faucet/finalize', { requestId, sent })));
	const reserved = await Promise.all(['first', 'second', 'third', 'fourth'].map(reserve));
	assert.equal(reserved.filter((result) => result.body.allowed === true).length, 3);
	assert.equal(reserved[3].body.allowed, false);
	assert.equal((await finish('first', false)).body.ok, true);
	assert.equal((await reserve('replacement')).body.allowed, true);
	for (const requestId of ['second', 'third', 'replacement']) await finish(requestId, true);
	assert.equal((await reserve('capped')).body.allowed, false);
	await finish('second', false);
	assert.equal((await reserve('still-capped')).body.allowed, false);
	now += 24 * 60 * 60 * 1000;
	assert.equal((await reserve('next-day')).body.allowed, true);
});

// A thrown KV call during a group mutation is ambiguous; once KV recovers, the
// next operation on that group or member must settle it, never strand it.
const createGroupRecoveryHarness = () => {
	const failures = [];
	const failNext = (kind, match) => failures.push({ kind, match });
	const consume = (kind, key) => {
		const index = failures.findIndex((failure) => failure.kind === kind && failure.match(key));
		if (index < 0) return false;
		failures.splice(index, 1);
		return true;
	};
	const kv = createWorkerGroupKv({
		blockGet: async (key) => { if (consume('get', key)) throw new Error('KV read unavailable'); },
		blockPut: async (key) => { if (consume('put', key)) throw new Error('KV write unavailable'); },
	});
	const put = kv.put.bind(kv);
	kv.put = async (key, value) => {
		await put(key, value);
		if (consume('put-lost', key)) throw new Error('KV write response lost');
	};
	const remove = kv.delete.bind(kv);
	kv.delete = async (key) => {
		if (consume('delete', key)) throw new Error('KV delete unavailable');
		await remove(key);
	};
	const { state, store } = createTransactionalState();
	const coordinator = new SessionWriteCoordinator(state, { CE_WORKER_GROUPS_KV: kv, CE_WORKER_GROUPS_BOOTSTRAP: 'fresh-template-v2' });
	const admin = { kind: 'evm_address', address: '0x0000000000000000000000000000000000000abc' };
	const member = { kind: 'evm_address', address: '0x0000000000000000000000000000000000000def' };
	const call = async (path, payload) => {
		const response = await coordinator.fetch(createCoordinatorRequest(path, { slug: 'session-a', ...payload }));
		return { status: response.status, body: await response.json() };
	};
	const mutate = (operation, payload = {}) => call('/worker-groups/mutate', { operation, actorPrincipal: admin, groupId: 'group-alpha', ...payload });
	const create = () => mutate('create', { input: { groupId: 'group-alpha', label: 'Alpha', joinMode: 'admin_add', memberVisibility: 'members' } });
	const authorize = () => call('/worker-groups/authorize', { groupId: 'group-alpha', principal: member });
	const groupPhase = () => store.get('worker-group-capacity-group-v3:group-alpha')?.phase;
	return { kv, store, failNext, mutate, create, authorize, call, member, groupPhase };
};

test('SessionWriteCoordinator settles a group update stranded by a transient KV read failure', async () => {
	const h = createGroupRecoveryHarness();
	assert.equal((await h.create()).status, 200);
	assert.equal((await h.mutate('add-member', { principal: h.member })).status, 200);

	h.failNext('get', (key) => key.startsWith('ce-worker-group:') && key.endsWith(':group-alpha'));
	const first = await h.mutate('update', { input: { label: 'Renamed' } });
	assert.equal(first.status, 503);
	assert.equal(first.body.reason, 'worker_group_mutation_ambiguous');

	const retry = await h.mutate('update', { input: { label: 'Renamed again' } });
	assert.equal(retry.status, 200, JSON.stringify(retry.body));
	assert.equal(retry.body.group.label, 'Renamed again');
	assert.equal((await h.authorize()).status, 200);
	assert.equal(h.groupPhase(), 'active');
	const memberships = await h.call('/worker-groups/memberships', { principal: h.member });
	assert.equal(memberships.status, 200, JSON.stringify(memberships.body));
	assert.deepEqual(memberships.body.groups.map((group) => group.groupId), ['group-alpha']);
});

test('SessionWriteCoordinator keeps an unrecovered group pending and reports it as ambiguous, not missing', async () => {
	const h = createGroupRecoveryHarness();
	assert.equal((await h.create()).status, 200);
	h.failNext('put', (key) => key.startsWith('ce-worker-group:') && key.endsWith(':group-alpha'));
	h.failNext('put', (key) => key.startsWith('ce-worker-group:') && key.endsWith(':group-alpha'));
	assert.equal((await h.mutate('update', { input: { label: 'Renamed' } })).status, 503);
	const stillDown = await h.authorize();
	assert.equal(stillDown.status, 503);
	assert.equal(stillDown.body.reason, 'worker_group_mutation_ambiguous');
	assert.equal(h.groupPhase(), 'updating');
	assert.equal((await h.authorize()).status, 403);
	assert.equal(h.groupPhase(), 'active');
});

test('SessionWriteCoordinator settles creates, deletes, and member changes whose KV effect may have landed', async () => {
	const lostCreate = createGroupRecoveryHarness();
	lostCreate.failNext('put-lost', (key) => key.startsWith('ce-worker-group:') && key.endsWith(':group-alpha'));
	assert.equal((await lostCreate.create()).status, 503);
	// The retry learns its own create landed, rather than that the group already exists.
	const sameCreate = await lostCreate.create();
	assert.equal(sameCreate.status, 200, JSON.stringify(sameCreate.body));
	assert.equal(sameCreate.body.group.groupId, 'group-alpha');
	assert.equal(lostCreate.groupPhase(), 'active');
	assert.equal(lostCreate.store.get('worker-group-capacity-meta-v3').groupCount, 1);
	assert.equal((await lostCreate.mutate('update', { input: { label: 'Renamed' } })).status, 200);

	const neverCreated = createGroupRecoveryHarness();
	neverCreated.failNext('put', (key) => key.startsWith('ce-worker-group:') && key.endsWith(':group-alpha'));
	assert.equal((await neverCreated.create()).status, 503);
	assert.equal((await neverCreated.create()).status, 200);
	assert.equal(neverCreated.store.get('worker-group-capacity-meta-v3').groupCount, 1);

	const addition = createGroupRecoveryHarness();
	assert.equal((await addition.create()).status, 200);
	addition.failNext('put', (key) => key.startsWith('ce-worker-group-member:'));
	assert.equal((await addition.mutate('add-member', { principal: addition.member })).status, 503);
	assert.equal((await addition.authorize()).status, 200);
	assert.equal(addition.store.get('worker-group-capacity-group-v3:group-alpha').memberCount, 1);

	const removal = createGroupRecoveryHarness();
	assert.equal((await removal.create()).status, 200);
	assert.equal((await removal.mutate('add-member', { principal: removal.member })).status, 200);
	removal.failNext('delete', (key) => key.startsWith('ce-worker-group-principal:'));
	assert.equal((await removal.mutate('remove-member', { principal: removal.member, remover: 'admin' })).status, 503);
	const removalRetry = await removal.mutate('remove-member', { principal: removal.member, remover: 'admin' });
	assert.equal(removalRetry.status, 200, JSON.stringify(removalRetry.body));
	assert.equal(removalRetry.body.memberCount, 0);
	assert.equal((await removal.authorize()).status, 403);
	assert.equal(removal.store.get('worker-group-capacity-group-v3:group-alpha').memberCount, 0);
	assert.equal([...removal.kv.values.keys()].some((key) => key.startsWith('ce-worker-group-principal:')), false);

	const deletion = createGroupRecoveryHarness();
	assert.equal((await deletion.create()).status, 200);
	deletion.failNext('delete', (key) => key.startsWith('ce-worker-group-index:'));
	assert.equal((await deletion.mutate('delete')).status, 503);
	assert.equal((await deletion.mutate('delete')).status, 200);
	assert.equal((await deletion.authorize()).status, 404);
	assert.equal(deletion.groupPhase(), 'deleted');
	assert.equal(deletion.store.get('worker-group-capacity-meta-v3').groupCount, 0);
	assert.equal([...deletion.kv.values.keys()].some((key) => key.startsWith('ce-worker-group-index:')), false);
});

test('SessionWriteCoordinator settles a group update stranded before intents were recorded', async () => {
	const h = createGroupRecoveryHarness();
	assert.equal((await h.create()).status, 200);
	assert.equal((await h.mutate('add-member', { principal: h.member })).status, 200);
	const key = 'worker-group-capacity-group-v3:group-alpha';
	h.store.set(key, { ...h.store.get(key), phase: 'updating', joinMode: 'admin_add' });
	assert.equal((await h.authorize()).status, 200);
	assert.equal(h.groupPhase(), 'active');
});

test('SessionWriteCoordinator keeps only the group fields it replays in a pending intent', async () => {
	const h = createGroupRecoveryHarness();
	h.failNext('put', (key) => key.startsWith('ce-worker-group:') && key.endsWith(':group-alpha'));
	const create = await h.mutate('create', {
		input: { groupId: 'group-alpha', label: 'Alpha', joinMode: 'admin_add', memberVisibility: 'members', notes: 'x'.repeat(200_000) },
	});
	assert.equal(create.status, 503);
	assert.deepEqual(Object.keys(h.store.get('worker-group-capacity-group-v3:group-alpha').pending.input).sort(), [
		'groupId', 'joinMode', 'label', 'memberVisibility',
	]);
	const oversized = await h.mutate('update', { input: { description: 'x'.repeat(40_000) } });
	assert.equal(oversized.status, 400);
	assert.equal(oversized.body.reason, 'worker_group_input_too_large');
	assert.equal(h.groupPhase(), 'creating');
});


const receiptRequest = (operation, payload) => new Request(`https://session-coordinator.internal/upload-receipts/${operation}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
});
const receiptRef = { backend: 'cloudflare', id: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA', resource: 'responses' };

for (const target of [{}, { storageId: receiptRef.id }, { createdAt: new Date(1000).toISOString() }]) {
  test(`an upload reservation requires both target fields: ${JSON.stringify(target)}`, async () => {
    const { state, store } = createTransactionalState();
    const coordinator = new SessionWriteCoordinator(state, { TOKEN_HMAC_SECRET: 'synthetic-receipt-secret' });
    const response = await coordinator.fetch(receiptRequest('reserve', { requestId: 'missing-target', payloadDigest: 'a'.repeat(64), ...target }));
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /Invalid upload receipt target/);
    assert.equal(store.size, 0);
  });
}

// Receipts only; a person's stored-answer counts live beside them and never expire.
const receiptEntries = (store) => [...store].filter(([key]) => key.startsWith('upload-receipt-v1:'));

test('response upload receipts reserve atomically, replay settled writes and reject digest conflicts', async () => {
  const { state, store } = createTransactionalState();
  const coordinator = new SessionWriteCoordinator(state, { TOKEN_HMAC_SECRET: 'synthetic-receipt-secret' }, { now: () => 1_000 });
  const payload = { requestId: 'answer:v1:test', payloadDigest: 'a'.repeat(64), storageId: receiptRef.id, createdAt: new Date(1000).toISOString() };
  const responses = await Promise.all([1, 2].map(() => coordinator.fetch(receiptRequest('reserve', payload))));
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 503]);
  const results = await Promise.all(responses.map((response) => response.json()));
  const reservation = results.find((result) => result.kind === 'execute');
  assert.equal(results.find((result) => result.reason)?.reason, 'upload_in_progress');
  assert.equal((await coordinator.fetch(receiptRequest('settle', { requestId: payload.requestId, attemptId: reservation.attemptId, storageRef: receiptRef }))).status, 200);
  const replay = await (await coordinator.fetch(receiptRequest('reserve', payload))).json();
  assert.equal(replay.kind, 'replay');
  assert.equal(replay.storageRef.id, receiptRef.id);
  const conflict = await coordinator.fetch(receiptRequest('reserve', { ...payload, payloadDigest: 'b'.repeat(64) }));
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).reason, 'upload_request_conflict');
  assert.equal(receiptEntries(store).length, 1);
  assert.notEqual(receiptEntries(store)[0][1].payloadDigest, payload.payloadDigest);
  assert.match(receiptEntries(store)[0][0], /^upload-receipt-v1:[a-f0-9]{64}$/);
  assert.equal(JSON.stringify([...store]).includes(payload.requestId), false);
  assert.equal(JSON.stringify([...store]).includes(payload.payloadDigest), false);
});

test('expired upload leases use a new attempt and cannot be settled by the old attempt', async () => {
  const { state } = createTransactionalState();
  let now = 1_000;
  const coordinator = new SessionWriteCoordinator(state, { TOKEN_HMAC_SECRET: 'synthetic-receipt-secret' }, { now: () => now });
  const payload = { requestId: 'expired', payloadDigest: 'a'.repeat(64), storageId: receiptRef.id, createdAt: new Date(1000).toISOString() };
  const first = await (await coordinator.fetch(receiptRequest('reserve', payload))).json();
  now += 120_001;
  const second = await (await coordinator.fetch(receiptRequest('reserve', payload))).json();
  assert.equal(second.kind, 'execute');
  assert.notEqual(second.attemptId, first.attemptId);
  const stale = await coordinator.fetch(receiptRequest('settle', { requestId: payload.requestId, attemptId: first.attemptId, storageRef: receiptRef }));
  assert.equal(stale.status, 409);
  assert.equal((await coordinator.fetch(receiptRequest('settle', { requestId: payload.requestId, attemptId: second.attemptId, storageRef: receiptRef }))).status, 200);
});

test('a released upload lease retries at once on the same target, and one refused before any write frees its request id', async () => {
  const { state, store } = createTransactionalState();
  const coordinator = new SessionWriteCoordinator(state, { TOKEN_HMAC_SECRET: 'synthetic-receipt-secret' }, { now: () => 1_000 });
  const ask = async (operation, body) => {
    const response = await coordinator.fetch(receiptRequest(operation, body));
    return { status: response.status, ...await response.json() };
  };
  const otherId = `B${receiptRef.id.slice(1)}`;
  const payload = { requestId: 'released', payloadDigest: 'a'.repeat(64), storageId: receiptRef.id, createdAt: new Date(1000).toISOString() };
  const first = await ask('reserve', payload);
  // Only the attempt that holds the lease gives it up.
  assert.equal((await ask('release', { requestId: 'released', attemptId: 'another-attempt' })).status, 409);
  assert.equal((await ask('reserve', payload)).reason, 'upload_in_progress');
  assert.equal((await ask('release', { requestId: 'released', attemptId: first.attemptId })).status, 200);
  assert.equal((await ask('reserve', { ...payload, payloadDigest: 'b'.repeat(64) })).reason, 'upload_request_conflict');
  // The retry keeps the first target and is told to look for a row already under it.
  const second = await ask('reserve', { ...payload, storageId: otherId, createdAt: new Date(5000).toISOString() });
  assert.deepEqual([second.kind, second.storageId, second.createdAt, second.priorStorageIds, second.resumed],
    ['execute', receiptRef.id, payload.createdAt, [receiptRef.id], true]);
  assert.notEqual(second.attemptId, first.attemptId);
  assert.equal((await ask('settle', { requestId: 'released', attemptId: first.attemptId, storageRef: receiptRef })).status, 409);
  // A write to that target may have landed, so even an outright refusal of the retry keeps it.
  assert.equal((await ask('release', { requestId: 'released', attemptId: second.attemptId, remove: true })).status, 200);
  const third = await ask('reserve', { ...payload, storageId: otherId });
  assert.equal(third.storageId, receiptRef.id);
  assert.equal((await ask('settle', { requestId: 'released', attemptId: third.attemptId, storageRef: receiptRef })).status, 200);

  // A first attempt refused before any write gives its request id back, for other content too.
  const fresh = { ...payload, requestId: 'refused' };
  const refused = await ask('reserve', fresh);
  assert.equal((await ask('release', { requestId: 'refused', attemptId: refused.attemptId, remove: true })).status, 200);
  assert.equal(receiptEntries(store).length, 1);
  const smaller = await ask('reserve', { ...fresh, payloadDigest: 'c'.repeat(64), storageId: otherId });
  assert.deepEqual([smaller.kind, smaller.storageId, smaller.resumed], ['execute', otherId, false]);
});

test('upload receipt writes prune the oldest settlements and expire them after seven days', async () => {
  const { state, store } = createTransactionalState();
  let now = 10_000;
  const coordinator = new SessionWriteCoordinator(state, { TOKEN_HMAC_SECRET: 'synthetic-receipt-secret' }, { now: () => now });
  for (let index = 0; index < 2000; index += 1) store.set(`upload-receipt-v1:old-${index}`, {
    state: 'settled', payloadDigest: 'a'.repeat(64), storageRef: receiptRef, settledAt: index + 1,
  });
  const payload = { requestId: 'new', payloadDigest: 'b'.repeat(64), storageId: receiptRef.id, createdAt: new Date(1000).toISOString() };
  const reservation = await (await coordinator.fetch(receiptRequest('reserve', payload))).json();
  await coordinator.fetch(receiptRequest('settle', { requestId: 'new', attemptId: reservation.attemptId, storageRef: receiptRef }));
  assert.equal(receiptEntries(store).length, 2000);
  assert.equal(store.has('upload-receipt-v1:old-0'), false);
  assert.equal(store.has('upload-receipt-v1:old-1'), true);
  now += 7 * 24 * 60 * 60 * 1000 + 1;
  const expired = await (await coordinator.fetch(receiptRequest('reserve', payload))).json();
  assert.equal(expired.kind, 'execute');
  assert.equal(receiptEntries(store).length, 1);
});


test('automatic upload enqueue is idempotent across completion and restarts', async () => {
  let now = 1_000;
  const { state, store } = createTransactionalState();
  let runs = 0;
  const deps = { now: () => now, runResultsAnalysisAutoJob: async () => { runs += 1; return { ok: true }; } };
  const first = new SessionWriteCoordinator(state, {}, deps);
  const restarted = new SessionWriteCoordinator(state, {}, deps);
  const job = { slug: 'session-a', requestId: 'auto-upload:stored-response' };
  const results = await Promise.all([first.enqueueResultsAnalysisAutoJob(job), restarted.enqueueResultsAnalysisAutoJob(job)]);
  assert.equal(results.filter((result) => result.replayed).length, 1);
  await first.alarm();
  assert.equal(runs, 1);
  assert.equal(store.has('results-analysis-auto-job-v1'), false);
  assert.equal((await restarted.enqueueResultsAnalysisAutoJob(job)).replayed, true);
  await restarted.alarm();
  assert.equal(runs, 1);
  now += 7 * 24 * 60 * 60 * 1000 + 1;
  await restarted.alarm();
  assert.equal([...store.keys()].some((key) => key.startsWith('results-analysis-upload-v1:')), false);
});


test('receipt alarms remove expired pending and settled entries without another write', async () => {
  let now = 1_000;
  const { state, store } = createTransactionalState();
  let alarmAt;
  state.storage.setAlarm = async (time) => { alarmAt = time; };
  const env = { TOKEN_HMAC_SECRET: 'synthetic-receipt-secret' };
  const coordinator = new SessionWriteCoordinator(state, env, { now: () => now });
  const payload = { requestId: 'private-answer-request', payloadDigest: 'a'.repeat(64), storageId: receiptRef.id, createdAt: new Date(1000).toISOString() };
  const pending = await (await coordinator.fetch(receiptRequest('reserve', payload))).json();
  assert.equal(pending.kind, 'execute');
  assert.equal(alarmAt, now + 7 * 24 * 60 * 60 * 1000);
  now = alarmAt;
  await new SessionWriteCoordinator(state, env, { now: () => now }).alarm();
  assert.equal(store.size, 0);
  const reservation = await (await coordinator.fetch(receiptRequest('reserve', payload))).json();
  await coordinator.fetch(receiptRequest('settle', { requestId: payload.requestId, attemptId: reservation.attemptId, storageRef: receiptRef }));
  assert.equal(alarmAt, now + 7 * 24 * 60 * 60 * 1000);
  now = alarmAt;
  await new SessionWriteCoordinator(state, env, { now: () => now }).alarm();
  assert.equal(receiptEntries(store).length, 0);
  // The stored answer still counts toward the person's limit after its receipt expires.
  assert.deepEqual([...store].filter(([key]) => /^upload-count-v1:[a-f0-9]{64}:total$/.test(key)).map(([, count]) => count), [1]);
});

test('receipt identifiers depend on the deployment secret and fail closed without it', async () => {
  const payload = { requestId: 'private-answer-request', payloadDigest: 'a'.repeat(64), storageId: receiptRef.id, createdAt: new Date(1000).toISOString() };
  const stored = [];
  for (const secret of ['synthetic-receipt-secret-one', 'synthetic-receipt-secret-two', '']) {
    const { state, store } = createTransactionalState();
    const coordinator = new SessionWriteCoordinator(state, { TOKEN_HMAC_SECRET: secret }, { now: () => 1_000 });
    const response = await coordinator.fetch(receiptRequest('reserve', payload));
    assert.equal(response.status, secret ? 200 : 503);
    if (secret) stored.push([...store][0]);
    else assert.equal(store.size, 0);
  }
  assert.notEqual(stored[0][0], stored[1][0]);
  assert.notEqual(stored[0][1].payloadDigest, stored[1][1].payloadDigest);
});

for (const concurrent of [false, true]) {
  test(`duplicate ${concurrent ? 'concurrent' : 'sequential'} alarms call the analysis provider once across restarts`, { timeout: 5_000 }, async () => {
    const { state, store } = createTransactionalState();
    state.storage.setAlarm = async () => {};
    let providerCalls = 0;
    let releaseProvider;
    let enteredProvider;
    const providerStarted = new Promise((resolve) => { enteredProvider = resolve; });
    const providerGate = new Promise((resolve) => { releaseProvider = resolve; });
    const config = {
      sessionIdHex: workerSessionId,
      sessionModeProfile: { authority: { mode: 'worker_canonical' }, storage: { backend: 'cloudflare' } },
      resultsAnalysis: { generationMode: 'automatic', views: { circles: false, breakdown: true, riskMatrix: false } },
    };
    const loadedSource = await loadAdminSnapshotResultsAnalysisSource({ slug: 'session-a', config,
      body: { source: { snapshot: {
        sessionSlug: 'session-a', sessionId: workerSessionId,
        questions: [{ id: 'q1', type: 'text', prompt: 'Question?' }],
        responses: [1, 2, 3].map((id) => ({ questionId: 'q1', participantId: `participant-${id}`, answer: `Answer ${id}` })),
      } } },
    });
    assert.equal(loadedSource.ok, true);
    // Supply the same synthetic source to real generation/reservation code;
    // only the external provider is held open to overlap the alarm deliveries.
    const deps = {
      now: () => 1_000,
      runResultsAnalysisAutoJob: async ({ job, deps: coordination }) => generateResultsAnalysisDraft({
        env: {}, slug: job.slug, config, trigger: 'automatic',
        body: { requestId: job.requestId }, loadedSource,
        deps: { ...coordination, generateAnalysisArtifact: async () => {
          providerCalls += 1;
          enteredProvider();
          if (concurrent) await providerGate;
          return { ok: true, value: { breakdown: { summary: { overview: 'Synthetic analysis' }, groups: [] } } };
        } },
      }),
    };
    const first = new SessionWriteCoordinator(state, {}, deps);
    const restarted = new SessionWriteCoordinator(state, {}, deps);
    await first.enqueueResultsAnalysisAutoJob({ slug: 'session-a', requestId: 'duplicate-alarm' });
    if (concurrent) {
      const pending = first.alarm();
      await providerStarted;
      await restarted.alarm();
      releaseProvider();
      await pending;
    } else {
      await first.alarm();
      await restarted.alarm();
    }
    assert.equal(providerCalls, 1);
    const status = await restarted.readResultsAnalysisStatus();
    assert.equal(status.jobState, 'succeeded', JSON.stringify(status));
    assert.equal(status.queued, null);
    assert.equal(store.has('results-analysis-auto-job-v1'), false);
  });
}

test('expired pending receipts keep their timestamp, move to the retry target and reject different bytes', async () => {
  const { state, store } = createTransactionalState();
  let now = 1000;
  const coordinator = new SessionWriteCoordinator(state, { TOKEN_HMAC_SECRET: 'fixture-receipt-secret' }, { now: () => now });
  const payload = { requestId: 'resume-target', payloadDigest: 'a'.repeat(64), storageId: receiptRef.id, createdAt: new Date(now).toISOString() };
  const first = await (await coordinator.fetch(receiptRequest('reserve', payload))).json();
  assert.equal(first.storageId, payload.storageId);
  assert.deepEqual(first.priorStorageIds, []);
  now += 120001;
  await coordinator.scheduleUploadReceiptCleanup();
  assert.equal(store.size, 1);
  const conflict = await coordinator.fetch(receiptRequest('reserve', { ...payload, payloadDigest: 'b'.repeat(64) }));
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).reason, 'upload_request_conflict');
  const next = await (await coordinator.fetch(receiptRequest('reserve', { ...payload, storageId: 'different-target', createdAt: new Date(now).toISOString() }))).json();
  assert.equal(next.kind, 'execute'); assert.equal(next.resumed, true);
  // The superseded attempt may still write its own target, so the retry gets a
  // different one and may only adopt the earlier target once it is published.
  assert.equal(next.storageId, 'different-target'); assert.equal(next.createdAt, payload.createdAt);
  assert.deepEqual(next.priorStorageIds, [payload.storageId]);
  assert.notEqual(next.attemptId, first.attemptId);
  const stale = await coordinator.fetch(receiptRequest('settle', { requestId: payload.requestId, attemptId: first.attemptId, storageRef: receiptRef }));
  assert.equal(stale.status, 409);
  const unrelated = { ...receiptRef, id: 'unrelated-target' };
  const mismatch = await coordinator.fetch(receiptRequest('settle', { requestId: payload.requestId, attemptId: next.attemptId, storageRef: unrelated }));
  assert.equal((await mismatch.json()).reason, 'upload_receipt_target_mismatch');
  now = 1000 + 7 * 24 * 60 * 60 * 1000;
  await coordinator.scheduleUploadReceiptCleanup();
  assert.equal(store.size, 0, 'retention starts at the original reservation');
});

test('a superseded target is adoptable once published and can be withdrawn only while unadopted', async () => {
  const { state } = createTransactionalState();
  let now = 1000;
  const coordinator = new SessionWriteCoordinator(state, { TOKEN_HMAC_SECRET: 'fixture-receipt-secret' }, { now: () => now });
  const call = async (operation, body) => {
    const response = await coordinator.fetch(receiptRequest(operation, body));
    return { status: response.status, ...(await response.json()) };
  };
  const retryRef = { ...receiptRef, id: 'retry-target' };
  const takeOver = async (requestId) => {
    const target = { requestId, payloadDigest: 'a'.repeat(64), createdAt: new Date(now).toISOString() };
    const first = await call('reserve', { ...target, storageId: receiptRef.id });
    now += 120001;
    const next = await call('reserve', { ...target, storageId: retryRef.id });
    assert.deepEqual(next.priorStorageIds, [receiptRef.id]);
    return { first, next, withdraw: (attempt, storageId = receiptRef.id) => call('withdraw', { requestId, attemptId: attempt.attemptId, storageId }) };
  };
  const adopted = await takeOver('adopted');
  assert.equal((await call('settle', { requestId: 'adopted', attemptId: adopted.next.attemptId, storageRef: receiptRef })).status, 200);
  assert.equal((await adopted.withdraw(adopted.first)).reason, 'upload_target_in_use', 'an adopted target stays');
  const withdrawn = await takeOver('withdrawn');
  assert.equal((await withdrawn.withdraw(withdrawn.next, retryRef.id)).reason, 'upload_target_in_use', 'the current attempt settles instead');
  assert.equal((await withdrawn.withdraw(withdrawn.first)).status, 200);
  assert.equal((await call('settle', { requestId: 'withdrawn', attemptId: withdrawn.next.attemptId, storageRef: receiptRef })).reason,
    'upload_receipt_target_mismatch', 'a withdrawn target can no longer be adopted');
  assert.equal((await call('settle', { requestId: 'withdrawn', attemptId: withdrawn.next.attemptId, storageRef: retryRef })).status, 200);
  assert.equal((await withdrawn.withdraw(withdrawn.first)).status, 200);
});

test('receipt cap counts retained pending records and never evicts a live lease', async () => {
  const { state, store } = createTransactionalState();
  const now = 200000;
  const coordinator = new SessionWriteCoordinator(state, { TOKEN_HMAC_SECRET: 'fixture-receipt-secret' }, { now: () => now });
  for (let index = 0; index < 1999; index++) store.set(`upload-receipt-v1:settled-${index}`, { state: 'settled', settledAt: index + 10 });
  store.set('upload-receipt-v1:expired', { state: 'pending', storageId: receiptRef.id, createdAt: new Date(1).toISOString(), reservedAt: 1, leaseUntil: 120001 });
  store.set('upload-receipt-v1:live', { state: 'pending', storageId: receiptRef.id, createdAt: new Date(1).toISOString(), reservedAt: 1, leaseUntil: now + 120000 });
  await coordinator.scheduleUploadReceiptCleanup();
  assert.equal(store.size, 2000);
  assert.equal(store.has('upload-receipt-v1:expired'), false);
  assert.equal(store.has('upload-receipt-v1:live'), true);
  store.clear();
  for (let index = 0; index < 2000; index++) store.set(`upload-receipt-v1:live-${index}`, { state: 'pending', storageId: receiptRef.id, createdAt: new Date(now).toISOString(), reservedAt: now, leaseUntil: now + 120000 });
  const response = await coordinator.fetch(receiptRequest('reserve', { requestId: 'full', payloadDigest: 'a'.repeat(64), storageId: receiptRef.id, createdAt: new Date(now).toISOString() }));
  assert.equal(response.status, 503); assert.equal(store.size, 2000);
});

const createGroupWithRemovalAuth = (h, removalAuth) =>
	h.mutate('create', {
		input: { groupId: 'group-alpha', label: 'Alpha', joinMode: 'admin_add', memberVisibility: 'members', removalAuth },
	});
const memberLeave = (h) => ({ principal: h.member, actorPrincipal: h.member, remover: 'member' });

test('a group\'s removal setting lets only its removers end a membership, and delete still works', async () => {
	const refusals = {
		both: { member: '', admin: '' },
		admin_only: { member: 'worker_group_leave_denied', admin: '' },
		member_only: { member: '', admin: 'worker_group_removal_denied' },
		neither: { member: 'worker_group_leave_denied', admin: 'worker_group_removal_denied' },
	};
	for (const [removalAuth, byRemover] of Object.entries(refusals)) {
		for (const [remover, reason] of Object.entries(byRemover)) {
			const label = `${removalAuth}, ${remover}`;
			const h = createGroupRecoveryHarness();
			const created = await createGroupWithRemovalAuth(h, removalAuth);
			assert.equal(created.body.group.removalAuth, removalAuth, label);
			assert.equal((await h.mutate('add-member', { principal: h.member })).status, 200, label);
			const removal = await h.mutate('remove-member', remover === 'member' ? memberLeave(h) : { principal: h.member, remover });
			assert.equal(removal.status, reason ? 403 : 200, label);
			assert.equal(removal.body.reason, reason || undefined, label);
			assert.equal((await h.authorize()).status, reason ? 200 : 403, label);
			assert.equal((await h.mutate('delete')).status, 200, label);
		}
	}
});

test('only a group\'s members learn its removal setting from a refusal', async () => {
	for (const [removalAuth, remover] of [['admin_only', 'member'], ['neither', 'member'], ['member_only', 'admin'], ['neither', 'admin']]) {
		const label = `${removalAuth}, ${remover}`;
		const h = createGroupRecoveryHarness();
		assert.equal((await createGroupWithRemovalAuth(h, removalAuth)).status, 200, label);
		const removal = await h.mutate('remove-member', remover === 'member' ? memberLeave(h) : { principal: h.member, remover });
		assert.equal(removal.status, 404, label);
		assert.equal(removal.body.reason, 'worker_group_member_not_found', label);
	}
});

test('a group stored before the removal setting acts as Admins and the member', async () => {
	for (const remover of ['member', 'admin']) {
		const h = createGroupRecoveryHarness();
		assert.equal((await h.create()).status, 200);
		assert.equal((await h.mutate('add-member', { principal: h.member })).status, 200);
		// Both stores as a Worker without the setting left them.
		const groupKey = [...h.kv.values.keys()].find((key) => key.startsWith('ce-worker-group:') && key.endsWith(':group-alpha'));
		const { removalAuth: _storedAuth, ...record } = JSON.parse(h.kv.values.get(groupKey));
		h.kv.values.set(groupKey, JSON.stringify(record));
		const capacityKey = 'worker-group-capacity-group-v3:group-alpha';
		const { removalAuth: _capacityAuth, ...capacity } = h.store.get(capacityKey);
		h.store.set(capacityKey, capacity);

		const removal = await h.mutate('remove-member', remover === 'member' ? memberLeave(h) : { principal: h.member, remover });
		assert.equal(removal.status, 200, `${remover}: ${JSON.stringify(removal.body)}`);
		assert.equal(removal.body.group.removalAuth, 'both');
		assert.equal((await h.authorize()).status, 403);
	}
});

test('a removal allowed when it began finishes on replay after an admin changes the setting', async () => {
	const h = createGroupRecoveryHarness();
	assert.equal((await createGroupWithRemovalAuth(h, 'both')).status, 200);
	assert.equal((await h.mutate('add-member', { principal: h.member })).status, 200);
	h.failNext('delete', (key) => key.startsWith('ce-worker-group-principal:'));
	assert.equal((await h.mutate('remove-member', memberLeave(h))).status, 503);
	const update = await h.mutate('update', { input: { removalAuth: 'admin_only' } });
	assert.equal(update.status, 200, JSON.stringify(update.body));
	assert.equal(update.body.group.removalAuth, 'admin_only');

	const retry = await h.mutate('remove-member', memberLeave(h));
	assert.equal(retry.status, 200, JSON.stringify(retry.body));
	assert.equal(retry.body.memberCount, 0);
	assert.equal((await h.authorize()).status, 403);
	// A new leave meets the new setting.
	assert.equal((await h.mutate('add-member', { principal: h.member })).status, 200);
	const refused = await h.mutate('remove-member', memberLeave(h));
	assert.equal(refused.status, 403);
	assert.equal(refused.body.reason, 'worker_group_leave_denied');
});

test('a refused leave is refused before it reserves, so a failed read cannot let it through later', async () => {
	const h = createGroupRecoveryHarness();
	assert.equal((await createGroupWithRemovalAuth(h, 'admin_only')).status, 200);
	assert.equal((await h.mutate('add-member', { principal: h.member })).status, 200);
	h.failNext('get', (key) => key.startsWith('ce-worker-group:') && key.endsWith(':group-alpha'));
	const leave = await h.mutate('remove-member', memberLeave(h));
	assert.equal(leave.status, 403, JSON.stringify(leave.body));
	assert.equal(leave.body.reason, 'worker_group_leave_denied');
	// Authorizing replays any pending removal first; there must be none.
	assert.equal((await h.authorize()).status, 200);
});

test('the Worker refuses any other removal setting and keeps the chosen one through updates and replays', async () => {
	const h = createGroupRecoveryHarness();
	// A removal must say whether the member or an admin ends the membership.
	assert.equal((await h.mutate('remove-member', { principal: h.member })).body.reason, 'worker_group_mutation_invalid');
	const refused = await createGroupWithRemovalAuth(h, 'owner_only');
	assert.equal(refused.status, 400);
	assert.equal(refused.body.reason, 'invalid_removal_auth');
	assert.equal(h.store.get('worker-group-capacity-meta-v3').groupCount, 0);
	assert.equal(h.groupPhase(), undefined);

	// A create whose KV write fails replays from its journaled input.
	h.failNext('put', (key) => key.startsWith('ce-worker-group:') && key.endsWith(':group-alpha'));
	assert.equal((await createGroupWithRemovalAuth(h, 'neither')).status, 503);
	const created = await createGroupWithRemovalAuth(h, 'neither');
	assert.equal(created.status, 200, JSON.stringify(created.body));
	assert.equal(created.body.group.removalAuth, 'neither');

	const badUpdate = await h.mutate('update', { input: { removalAuth: 'everyone' } });
	assert.equal(badUpdate.status, 400);
	assert.equal(badUpdate.body.reason, 'invalid_removal_auth');
	assert.equal(h.store.get('worker-group-capacity-group-v3:group-alpha').removalAuth, 'neither');
	const update = await h.mutate('update', { input: { removalAuth: 'member_only' } });
	assert.equal(update.body.group.removalAuth, 'member_only');
	assert.equal(h.store.get('worker-group-capacity-group-v3:group-alpha').removalAuth, 'member_only');
	// An update that leaves the setting out keeps it.
	assert.equal((await h.mutate('update', { input: { label: 'Renamed' } })).body.group.removalAuth, 'member_only');
});

test('SessionWriteCoordinator bounds automatic analysis markers past 600 responses and prunes settled markers on follow-up', async () => {
	let now = 1_000;
	const { state, store } = createTransactionalState();
	let releaseRun;
	let runStarted;
	const entered = new Promise((resolve) => { runStarted = resolve; });
	const held = new Promise((resolve) => { releaseRun = resolve; });
	let runs = 0;
	const coordinator = new SessionWriteCoordinator(state, {}, {
		now: () => now,
		runResultsAnalysisAutoJob: async () => {
			runs += 1;
			if (runs === 1) {
				runStarted();
				await held;
			}
			return { ok: true };
		},
	});
	for (let index = 0; index < 300; index += 1) {
		const id = `r-initial-${String(index).padStart(4, '0')}-${'x'.repeat(24)}`;
		const queued = await coordinator.enqueueResultsAnalysisAutoJob({
			slug: 'session-a',
			requestId: `auto-upload:initial-${index}`,
			committedResponses: [{
				metadata: { id, responder: '0x1111111111111111111111111111111111111111', createdAt: '2026-09-17T00:00:00.000Z' },
				payload: { sessionSlug: 'session-a', questionId: 'q1', answer: 'agree' },
			}],
		});
		assert.equal(queued.ok, true, JSON.stringify(queued));
	}
	const firstRun = coordinator.runQueuedResultsAnalysisAutoJob();
	await entered;
	for (let index = 0; index < 400; index += 1) {
		now += 10;
		const id = `r-during-${String(index).padStart(4, '0')}-${'y'.repeat(24)}`;
		const queued = await coordinator.enqueueResultsAnalysisAutoJob({
			slug: 'session-a',
			requestId: `auto-upload:during-${index}`,
			committedResponses: [{
				metadata: { id, responder: '0x2222222222222222222222222222222222222222', createdAt: '2026-09-17T00:01:00.000Z' },
				payload: { sessionSlug: 'session-a', questionId: 'q1', answer: 'disagree' },
			}],
		});
		assert.equal(queued.ok, true, JSON.stringify(queued));
	}
	releaseRun();
	assert.equal((await firstRun).ok, true);
	const followUp = store.get('results-analysis-auto-job-v1');
	assert.ok(followUp, 'follow-up job must stay queued for answers uploaded during the run');
	assert.equal(followUp.requestId, 'auto-upload:during-399');
	assert.equal(followUp.committedResponses.some((entry) => entry.metadata?.id?.startsWith('r-initial-')), false);
	assert.equal((await coordinator.runQueuedResultsAnalysisAutoJob()).ok, true);
	assert.equal(store.has('results-analysis-auto-job-v1'), false);
});

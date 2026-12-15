import test from 'node:test';
import assert from 'node:assert/strict';

import {
	exportCloudflareEncryptedPayloadEnvelopes,
	listCloudflareMetadataRows,
	listLatestResponseRows,
	readStorageUploadRequestPayload,
	setCloudflareStorageResourceHidden,
	publishCloudflareOwnedStorageMetadata,
	storageRoute as storageRouteBoundary,
	authorizeCloudflareStorageResourceRead,
} from './storageRouteExecution.js';
import { createResultsAnalysisScanBudget } from './storageScanBudget.js';
import { dispatchAuthenticatedSecretPathRoute } from './authenticatedSecretPathRouteDispatch.js';
import { getSessionSecrets } from './sessionConfigSecretsStore.js';
import { wrapResponseFieldKey, writeStorageEnvelopeKeyReleaseAudit } from './storageEnvelopeEncryption.js';
import { createWorkerExecutionServicesWithWorkerDeps } from './workerExecutionServiceBinding.js';
import { resolveRpcUrlListForGate } from './gateRpcResolution.js';
import { createEthersInterfaceProviderGateHelpersWithWorkerDeps } from './ethersInterfaceProviderGateBinding.js';
import { PRIVATE_SESSION_RPC_LABEL } from './rpcDiagnosticSafety.js';
import { addWorkerGroupMember, createWorkerGroup, deleteWorkerGroup } from './workerGroups.js';
import { readWorkerGroupMembershipProjection } from './workerGroupProjectionFixture.mjs';
import { SessionWriteCoordinator, enqueueCoordinatedResultsAnalysisAutoJob } from './sessionWriteCoordinator.js';
import { resolveWorkerCanonicalLoginScopes } from './workerCanonicalAuthority.js';
import { validateWorkerConfigModeValues } from '../shared/workerConfigModeValidation.mjs';

const TX_ID = 'abc123abc123abc123abc123abc123abc123abc1230';
const QUESTION_FIXTURE = Object.freeze({ id: 'q-fixture', type: 'binary', prompt: 'Should the pilot continue?' });
const CF_ID = 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA';
const WORKER_GROUP_SESSION_ID = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const CLOUDFLARE_WORKER_GATE_CONFIG = {
	storageProfile: {
		backend: 'cloudflare',
		payloadAccessControl: { mode: 'worker_sbt_gate' },
	},
	__registry: {
		gatesByResource: {
			docUploads: { sbtAddresses: [], chainId: 84532, mode: 0 },
			questionResponses: { sbtAddresses: [], chainId: 84532, mode: 0 },
			surveyResponses: { sbtAddresses: [], chainId: 84532, mode: 0 },
		},
	},
};

const fixedRandomBytes = () => Uint8Array.from({ length: 32 }, (_, index) => index + 1);
const fixedGetRandomValues = (target) => {
	target.set(fixedRandomBytes());
	return target;
};
const shortRandomBytes = () => Uint8Array.from({ length: 31 }, (_, index) => index + 1);
const createSequenceRandomBytes = (initial = 1) => {
	let seed = initial;
	return (length) =>
		Uint8Array.from({ length }, () => {
			const value = seed % 251;
			seed += 1;
			return value;
		});
};
const createCryptoDecryptSpy = () => {
	const cryptoImpl = globalThis.crypto;
	let decryptCalls = 0;
	return {
		crypto: {
			getRandomValues: cryptoImpl.getRandomValues.bind(cryptoImpl),
			subtle: {
				digest: (...args) => cryptoImpl.subtle.digest(...args),
				importKey: (...args) => cryptoImpl.subtle.importKey(...args),
				encrypt: (...args) => cryptoImpl.subtle.encrypt(...args),
				decrypt: (...args) => {
					decryptCalls += 1;
					return cryptoImpl.subtle.decrypt(...args);
				},
			},
		},
		get decryptCalls() {
			return decryptCalls;
		},
	};
};

const json = (body, status = 200, headers = {}) =>
	new Response(JSON.stringify(body), {
		status,
		headers: new Headers([...new Headers(headers), ['Content-Type', 'application/json']]),
	});

const readJson = async (response) => JSON.parse(await response.text());

// These route-unit cases isolate storage behavior from the authority service.
// sessionConfigCurrentness covers the real admission/dispatch/coordinator path.
const storageRoute = (args) => storageRouteBoundary({
	...args,
	deps: {
		executeCoordinatedStoragePublication: async (publication) => {
			await publishCloudflareOwnedStorageMetadata({ ...publication, config: args.config, actor: args.uploaderAddress });
			return { ok: true, status: 200, body: { ok: true } };
		},
		...args.deps,
	},
});

const createMockR2 = () => {
	const store = new Map();
	return {
		store,
		async put(key, value, opts = {}) {
			const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
			store.set(key, {
				httpMetadata: opts.httpMetadata || {},
				customMetadata: opts.customMetadata || {},
				async arrayBuffer() {
					return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
				},
				async text() {
					return new TextDecoder().decode(bytes);
				},
			});
		},
		async get(key) {
			if (Array.isArray(key)) return new Map(key.map((name) => [name, store.get(name) || null]));
			return store.get(key) || null;
		},
		async delete(key) {
			store.delete(key);
		},
	};
};

// Cloudflare KV takes one write per key per second and fails others with 429.
// Given a request clock that tests advance between requests, the mock enforces
// that, so a request that writes one key twice fails here as it would live.
const createMockKv = ({ requestClock } = {}) => {
	const store = new Map();
	const lastWriteMs = new Map();
	const recordWrite = (key) => {
		if (!requestClock) return;
		const nowMs = requestClock();
		if (lastWriteMs.has(key) && nowMs - lastWriteMs.get(key) < 1_000) {
			throw new Error('KV PUT failed: 429 Too Many Requests');
		}
		lastWriteMs.set(key, nowMs);
	};
	return {
		store,
		async put(key, value) {
			recordWrite(key);
			store.set(key, value);
		},
		async get(key) {
			// Cloudflare's bulk get: up to 100 keys in one call, answered as a Map.
			if (Array.isArray(key)) return new Map(key.map((name) => [name, store.get(name) || null]));
			return store.get(key) || null;
		},
		async delete(key) {
			recordWrite(key);
			store.delete(key);
		},
		async list({ prefix = '' } = {}) {
			return { keys: [...store.keys()].filter((name) => name.startsWith(prefix)).map((name) => ({ name })) };
		},
	};
};

const attachSessionCoordinator = (env, setConfig, coordinatorDeps = {}) => {
	env.__testProjectSessionConfig = setConfig;
	if (env.CE_SESSION_COORDINATOR) return;
	const instances = new Map();
	env.CE_SESSION_COORDINATOR = {
		idFromName: (name) => `test-coordinator:${name}`,
		get: (id) => {
			if (!instances.has(id)) {
				const values = new Map();
				let tail = Promise.resolve();
				const storage = {
					list: async ({ prefix = '' } = {}) => new Map([...values].filter(([key]) => key.startsWith(prefix))),
					get: async (key) => structuredClone(values.get(key)),
					put: async (key, value) => values.set(key, structuredClone(value)),
					transaction: (callback) => {
						const run = tail.then(async () => {
							const staged = new Map([...values].map(([key, value]) => [key, structuredClone(value)]));
							const result = await callback({
								get: async (key) => structuredClone(staged.get(key)),
								put: async (key, value) => {
									staged.set(key, structuredClone(value));
								},
								delete: async (key) => staged.delete(key),
								list: async ({ prefix = '' } = {}) => new Map([...staged].filter(([key]) => key.startsWith(prefix))),
							});
							values.clear();
							for (const [key, value] of staged) values.set(key, value);
							return result;
						});
						tail = run.catch(() => undefined);
						return run;
					},
				};
				const coordinator = new SessionWriteCoordinator({ storage }, env, {
					putSessionConfig: async (_env, _slug, nextConfig) => env.__testProjectSessionConfig(nextConfig),
					...coordinatorDeps,
				});
				instances.set(id, {
					values,
					fetch: (input, init) => coordinator.fetch(input instanceof Request ? input : new Request(input, init)),
				});
			}
			return instances.get(id);
		},
		instances,
	};
};

// A value any test coordinator instance has stored under this key.
const readCoordinatorValue = (env, key) => {
	for (const instance of env.CE_SESSION_COORDINATOR.instances.values()) {
		if (instance.values.has(key)) return structuredClone(instance.values.get(key));
	}
	return undefined;
};

const readStorageIndexMetadata = async (kv, slug, resource, id) => JSON.parse(await kv.get(`ce-storage:${slug}:${resource}:${id}`));

// A Worker-canonical session accepts answers only to questions it has stored.
const seedStoredQuestion = (kv, slug, questionId) => kv.put(`ce-storage:${slug}:questions:seeded-${questionId}`, JSON.stringify({
	id: `seeded-${questionId}`, resource: 'questions', resourceId: questionId, createdAt: '2026-01-01T00:00:00.000Z',
}));

const writeStorageIndexMetadata = async (kv, slug, resource, metadata) => {
	await kv.put(`ce-storage:${slug}:${resource}:${metadata.id}`, JSON.stringify(metadata));
	const payloadKey = `ce-storage-payload:${slug}:${metadata.id}`;
	const payloadEnvelope = JSON.parse(await kv.get(payloadKey));
	if (payloadEnvelope?.metadata) {
		payloadEnvelope.metadata = metadata;
		await kv.put(payloadKey, JSON.stringify(payloadEnvelope));
	}
};

const createEnvelopeConfig = (overrides = {}) => ({
	storageProfile: {
		backend: 'cloudflare',
		payloadAccessControl: {
			gate: 'none',
			encryption: 'worker_envelope',
			...(overrides.payloadAccessControl || {}),
		},
	},
	adminAddress: '0x0000000000000000000000000000000000000abc',
	workerRoles: {
		reviewer: ['0x0000000000000000000000000000000000000def'],
	},
	...overrides.config,
});

const uploadEnvelopePayload = async ({
	env,
	config,
	setConfig,
	data = 'classified payload',
	resource = 'docsContext',
	uploaderAddress = '0x0000000000000000000000000000000000000abc',
	deps = {},
} = {}) => {
	attachSessionCoordinator(env, setConfig);
	const response = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data, contentType: 'text/plain', resource }),
		}),
		env,
		config,
		slug: 'session-a',
		uploaderAddress,
		baseHeaders: {},
		deps: {
			json,
			randomBytes: createSequenceRandomBytes(),
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
			...deps,
		},
	});
	return { response, body: await readJson(response) };
};

const createPolicyUploadRequest = (encoding, fields) => {
	if (encoding === 'json') {
		return new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'group payload', contentType: 'text/plain', ...fields }),
		});
	}
	const form = new FormData();
	form.append('file', new Blob(['group payload'], { type: 'text/plain' }), 'payload.txt');
	for (const [key, value] of Object.entries(fields)) {
		const values = key === 'groupIds' && Array.isArray(value) ? value : [value];
		for (const entry of values) form.append(key, typeof entry === 'string' ? entry : JSON.stringify(entry));
	}
	return new Request('https://worker.example/storage/upload', { method: 'POST', body: form });
};

test('storage upload policy parser preserves JSON/multipart group aliases through upload and read authorization', async (t) => {
	const cases = [
		['groupId', { groupId: 'finance' }, ['finance']],
		['workerGroupId', { workerGroupId: 'finance' }, ['finance']],
		['groups alias', { groups: ['finance', 'legal'] }, ['finance', 'legal']],
		['scalar groupIds', { groupIds: 'finance' }, ['finance']],
		['repeated groupIds', { groupIds: ['finance', 'legal'] }, ['finance', 'legal']],
		['JSON array groupIds', { groupIds: '["finance","legal"]' }, ['finance', 'legal']],
		['mixed encoded/repeated groupIds', { groupIds: ['["finance","legal"]', 'FINANCE'] }, ['finance', 'legal']],
		['singular fallback', { groupIds: '', groupId: 'finance' }, ['finance']],
		['alias precedence', { groupIds: ['finance'], groupId: 'legal' }, ['finance']],
	];
	for (const [name, fields, groupIds] of cases) {
		for (const encoding of ['json', 'multipart']) {
			await t.test(`${name}: ${encoding}`, async () => {
				const kv = createMockKv();
				const env = { CE_STORAGE_INDEX_KV: kv };
				const member = '0x0000000000000000000000000000000000000def';
				const outsider = '0x0000000000000000000000000000000000000bad';
				const actorPrincipal = { kind: 'evm_address', address: member };
				await createWorkerGroup({
					env,
					slug: 'session-a',
					sessionId: WORKER_GROUP_SESSION_ID,
					input: { groupId: 'finance', label: 'Finance', joinMode: 'admin_add' },
					actorPrincipal,
				});
				await addWorkerGroupMember({
					env,
					slug: 'session-a',
					sessionId: WORKER_GROUP_SESSION_ID,
					groupId: 'finance',
					principal: actorPrincipal,
					actorPrincipal,
				});
				const config = {
					sessionId: WORKER_GROUP_SESSION_ID,
					storageProfile: {
						backend: 'cloudflare',
						payloadAccessControl: { gate: 'group_gate', encryption: 'none', groupIds: ['finance'] },
					},
				};
				const common = {
					env,
					config,
					slug: 'session-a',
					baseHeaders: {},
					deps: { json, randomBytes: fixedRandomBytes, isWorkerGroupMember: readWorkerGroupMembershipProjection },
				};
				const denied = await storageRoute({
					...common,
					path: '/storage/upload',
					method: 'POST',
					request: createPolicyUploadRequest(encoding, fields),
					uploaderAddress: outsider,
				});
				assert.equal(denied.status, 403);
				assert.equal(
					[...kv.store.keys()].some((key) => key.startsWith('ce-storage:')),
					false,
				);
				const uploaded = await storageRoute({
					...common,
					path: '/storage/upload',
					method: 'POST',
					request: createPolicyUploadRequest(encoding, fields),
					uploaderAddress: member,
				});
				assert.equal(uploaded.status, 200, JSON.stringify(await uploaded.clone().json()));
				const { id } = await readJson(uploaded);
				const metadata = await readStorageIndexMetadata(kv, 'session-a', 'docsContext', id);
				assert.deepEqual(metadata.groupIds, groupIds);
				assert.deepEqual(metadata.payloadAccessControl.groupIds, groupIds);
				for (const [address, status] of [
					[member, 200],
					[outsider, 403],
				]) {
					const read = await storageRoute({
						...common,
						path: '/storage/read',
						method: 'GET',
						uploaderAddress: address,
						request: new Request(`https://worker.example/storage/read?id=${id}`),
					});
					assert.equal(read.status, status);
					if (status === 200) assert.equal(await read.text(), 'group payload');
				}
			});
		}
	}
});

test('storage upload policy parser rejects malformed explicit policies before storage writes', async (t) => {
	const role = { kind: 'worker_role', role: 'admin' };
	const cases = [
		['invalid JSON', { accessConditions: 'NOT VALID JSON' }],
		['nonobject document', { accessConditions: [] }],
		['false document', { accessConditions: false }],
		['missing rules', { accessConditions: {} }],
		['empty rules', { accessConditions: { match: 'all', conditions: [] } }],
		['invalid operator', { accessConditions: { match: 'al', conditions: [role] } }],
		['blank operator', { accessConditions: { match: '', conditions: [role] } }],
		['invalid rules type', { accessConditions: { conditions: role } }],
		['unknown rule', { accessConditions: { conditions: [{ kind: 'future_kind' }] } }],
		['malformed all rule', { accessConditions: { match: 'all', conditions: [role, null] } }],
		['malformed any rule', { accessConditions: { match: 'any', conditions: [role, {}] } }],
		['blank role', { accessConditions: { conditions: [{ kind: 'worker_role', role: '' }] } }],
		['missing scope', { accessConditions: { conditions: [{ kind: 'agent_grant_scope' }] } }],
		['invalid scope', { accessConditions: { conditions: [{ kind: 'agent_grant_scope', scope: {} }] } }],
		['missing group', { accessConditions: { conditions: [{ kind: 'worker_group' }] } }],
		['missing SBT contract', { accessConditions: { conditions: [{ kind: 'sbt_onchain', chainId: 11155420 }] } }],
		['invalid SBT contract', { accessConditions: { conditions: [{ kind: 'sbt_onchain', contract: 'bad' }] } }],
		[
			'invalid SBT chain',
			{
				accessConditions: { conditions: [{ kind: 'sbt_onchain', contract: '0x00000000000000000000000000000000000000aa', chainId: 'bad' }] },
			},
		],
		[
			'invalid SBT operator',
			{
				accessConditions: { conditions: [{ kind: 'sbt_onchain', contract: '0x00000000000000000000000000000000000000aa', anyOrAll: 'al' }] },
			},
		],
		['malformed primary with valid alias', { accessConditions: false, conditions: { conditions: [role] } }],
		['malformed alias with valid primary', { accessConditions: { conditions: [role] }, conditions: 'broken' }],
		['malformed group JSON', { groupIds: '["finance"', groupId: 'finance' }],
		['nested group array', { groupIds: '[ ["finance"] ]' }],
		['object group ID', { groupIds: '[{"id":"finance"}]' }],
		['invalid group alias', { groupIds: ['finance'], groupId: { id: 'legal' } }],
		['malformed rule group', { accessConditions: { conditions: [{ kind: 'worker_group', groupIds: '["finance"' }] } }],
		['malformed uploadPolicy group', { uploadPolicy: { mode: 'group_allowlist', groupIds: '["finance"' } }],
		['missing upload policy mode', { uploadPolicy: { groupIds: ['finance'] } }],
		['invalid upload policy type', { uploadPolicy: false }],
		['array upload policy', { uploadPolicy: [] }],
		['invalid upload policy mode type', { uploadPolicy: { mode: ['group_allowlist'], groupIds: ['finance'] } }],
		['hidden malformed policy alias', { uploadPolicy: { mode: 'group_allowlist', groupIds: ['finance'] }, policy: {} }],
		['malformed policy JSON', { uploadPolicy: '{broken' }],
	];
	for (const [name, fields] of cases) {
		for (const encoding of ['json', 'multipart']) {
			await t.test(`${name}: ${encoding}`, async () => {
				const kv = createMockKv();
				const r2 = createMockR2();
				const response = await storageRoute({
					path: '/storage/upload',
					method: 'POST',
					request: createPolicyUploadRequest(encoding, fields),
					env: { CE_STORAGE_INDEX_KV: kv, CE_STORAGE_R2: r2 },
					config: {
						adminAddress: '0xabc',
						storageProfile: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } },
					},
					slug: 'session-a',
					uploaderAddress: '0xabc',
					baseHeaders: {},
					deps: { json, randomBytes: fixedRandomBytes },
				});
				assert.equal(response.status, 400, JSON.stringify(await response.clone().json()));
				assert.match((await readJson(response)).error, /accessConditions|group|uploadPolicy/i);
				assert.equal(kv.store.size, 0);
				assert.equal(r2.store.size, 0);
			});
		}
	}
});

test('multipart uploads reject repeated singular policy fields before storage writes', async (t) => {
	for (const field of ['accessConditions', 'conditions', 'uploadPolicy', 'documentUploadPolicy', 'policy', 'groupId', 'workerGroupId']) {
		await t.test(field, async () => {
			const form = new FormData();
			form.append('file', new Blob(['restricted payload']), 'payload.txt');
			form.append(field, '');
			form.append(field, 'malformed second value');
			const kv = createMockKv();
			const r2 = createMockR2();
			const response = await storageRoute({
				path: '/storage/upload', method: 'POST',
				request: new Request('https://worker.example/storage/upload', { method: 'POST', body: form }),
				env: { CE_STORAGE_INDEX_KV: kv, CE_STORAGE_R2: r2 },
				config: { storageProfile: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } } },
				slug: 'session-a', uploaderAddress: '0xabc', baseHeaders: {},
				deps: { json, randomBytes: fixedRandomBytes },
			});
			assert.equal(response.status, 400);
			assert.match((await readJson(response)).error, /must occur at most once/);
			assert.equal(kv.store.size, 0);
			assert.equal(r2.store.size, 0);
		});
	}
});

test('storage upload policy parser preserves absent conditions, rule aliases, and legacy defaults', async () => {
	for (const encoding of ['json', 'multipart']) {
		for (const fields of [{}, { accessConditions: null }, { accessConditions: '' }, { accessConditions: '  ' }]) {
			const parsed = await readStorageUploadRequestPayload(createPolicyUploadRequest(encoding, fields));
			assert.equal(parsed.ok, true);
			assert.equal(parsed.payload.accessConditions, null);
		}
		const conditions = [
			{ kind: 'WORKER_ROLE', name: 'admin' },
			{ kind: 'worker_role' },
			{ kind: 'agent_grant_scope', value: 'storage' },
			{ kind: 'worker_group', groups: ['finance'] },
			{ kind: 'sbt_onchain', address: '0x00000000000000000000000000000000000000aa', networkChainId: '11155420', mode: 1 },
			{ kind: 'sbt_onchain', sbtAddresses: ['0x00000000000000000000000000000000000000aa'] },
		];
		const parsed = await readStorageUploadRequestPayload(createPolicyUploadRequest(encoding, { conditions: { conditions } }));
		assert.equal(parsed.ok, true);
		assert.deepEqual(parsed.payload.accessConditions, {
			match: 'any',
			conditions: [
				{ kind: 'worker_role', name: 'admin' },
				{ kind: 'worker_role' },
				{ kind: 'agent_grant_scope', value: 'storage' },
				{ kind: 'worker_group', groups: ['finance'], groupIds: ['finance'] },
				{ kind: 'sbt_onchain', address: '0x00000000000000000000000000000000000000aa', networkChainId: '11155420', mode: 1 },
				{ kind: 'sbt_onchain', sbtAddresses: ['0x00000000000000000000000000000000000000aa'] },
			],
		});
	}
});

test('upload policies retain optional values, mode strings, and legacy aliases in both encodings', async () => {
	for (const encoding of ['json', 'multipart']) {
		for (const value of [null, '', '  ']) {
			const parsed = await readStorageUploadRequestPayload(createPolicyUploadRequest(encoding, { uploadPolicy: value }));
			assert.equal(parsed.ok, true);
			assert.equal(parsed.payload.uploadPolicy, null);
		}
		for (const fields of [
			{ uploadPolicy: 'group_allowlist', groupId: 'finance' },
			{ documentUploadPolicy: { kind: 'group_allowlist', groupId: 'finance' } },
			{ policy: { type: 'group_allowlist', groups: ['finance'] } },
		]) {
			const parsed = await readStorageUploadRequestPayload(createPolicyUploadRequest(encoding, fields));
			assert.equal(parsed.ok, true);
			assert.equal(parsed.payload.uploadPolicy.mode, 'group_allowlist');
			assert.deepEqual([...parsed.payload.groupIds, ...parsed.payload.uploadPolicy.groupIds], ['finance']);
		}
	}
});

test('storage upload policy parser persists all conditions and enforces them on subsequent reads', async () => {
	// Sign-in subjects are always full addresses; the admin list reads only those.
	const ADMIN_ABC = `0x${'ab'.repeat(20)}`;
	const OTHER_DEF = `0x${'de'.repeat(20)}`;
	for (const encoding of ['json', 'multipart']) {
		const kv = createMockKv();
		const common = {
			env: { CE_STORAGE_INDEX_KV: kv },
			slug: 'session-a',
			baseHeaders: {},
			config: {
				adminAddress: ADMIN_ABC,
				storageProfile: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } },
			},
			deps: { json, randomBytes: fixedRandomBytes },
		};
		const accessConditions = {
			match: 'all',
			conditions: [
				{ kind: 'worker_role', name: 'admin' },
				{ kind: 'agent_grant_scope', value: 'storage' },
			],
		};
		const uploaded = await storageRoute({
			...common,
			path: '/storage/upload',
			method: 'POST',
			uploaderAddress: ADMIN_ABC,
			authScopes: { storage: true },
			request: createPolicyUploadRequest(encoding, { accessConditions: null, conditions: accessConditions }),
		});
		assert.equal(uploaded.status, 200);
		const { id } = await readJson(uploaded);
		assert.deepEqual((await readStorageIndexMetadata(kv, 'session-a', 'docsContext', id)).accessConditions, accessConditions);
		for (const [uploaderAddress, authScopes, status] of [
			[ADMIN_ABC, {}, 403],
			[OTHER_DEF, { storage: true }, 403],
			[ADMIN_ABC, { storage: true }, 200],
		]) {
			const read = await storageRoute({
				...common,
				path: '/storage/read',
				method: 'GET',
				uploaderAddress,
				authScopes,
				request: new Request(`https://worker.example/storage/read?id=${id}`),
			});
			assert.equal(read.status, status);
			if (status === 200) assert.equal(await read.text(), 'group payload');
		}
	}
});

test('private response reads separate participant submission scope from non-owner raw access', async (t) => {
	for (const storage of ['kv', 'r2']) {
		await t.test(storage, async () => {
			const admin = '0x1111111111111111111111111111111111111111';
			const first = '0x2222222222222222222222222222222222222222';
			const second = '0x3333333333333333333333333333333333333333';
			const payloadAccessControl = {
				gate: 'role_gate', encryption: 'worker_envelope',
				accessConditions: { match: 'any', conditions: [
					{ kind: 'worker_role', role: 'admin' },
					{ kind: 'agent_grant_scope', scope: 'storage' },
				] },
			};
			let config = {
				slug: 'session-a', sessionId: WORKER_GROUP_SESSION_ID, adminAddress: admin,
				storageProfile: { backend: 'cloudflare', payloadAccessControl },
				workerAuthority: { version: 1, participantScopes: ['storage'], anonymousScopes: [] },
				sessionModeProfile: {
					profileVersion: 1, preset: 'fast_cheap_cloudflare', authority: { mode: 'worker_canonical' },
					evm: { registryChainId: null }, storage: { backend: 'cloudflare', payloadAccessControl },
					identity: { default: 'passkey', enabled: ['passkey'] }, authorization: { mechanisms: ['worker_roles'] },
					encryption: { mode: 'worker_envelope', keyProvider: 'worker_secret' },
					surfaces: { web: true, telegram: false, miniApp: false, agentHttp: false, mcp: false, ceCc: false },
					results: { visibility: 'participant_aggregate', exposure: { aggregateResultsEnabled: true, anonymizedGroupsEnabled: false, minGroupSize: 2 } },
					export: { scope: 'admin_raw' },
				},
			};
			assert.equal(validateWorkerConfigModeValues(config).ok, true);
			const kv = createMockKv();
			const env = { GROUP_KV: kv, CE_STORAGE_INDEX_KV: kv, CE_STORAGE_ENVELOPE_KEK: 'synthetic-private-response-test-key', TOKEN_HMAC_SECRET: 'synthetic-receipt-secret' };
			if (storage === 'r2') env.CE_STORAGE_R2 = createMockR2();
			attachSessionCoordinator(env, (next) => { config = next; });
			await seedStoredQuestion(kv, 'session-a', '0xq1');
			const scopesFor = (address) => resolveWorkerCanonicalLoginScopes({ address, config, env, slug: config.slug });
			const firstScopes = await scopesFor(first);
			const secondScopes = await scopesFor(second);
			assert.deepEqual(firstScopes, { storage: true });
			const cryptoSpy = createCryptoDecryptSpy();
			const deps = { json, randomBytes: createSequenceRandomBytes(), crypto: cryptoSpy.crypto };
			const route = (path, request, uploaderAddress, authScopes, slug = config.slug) => storageRoute({
				path, method: request.method, request, env, config, slug, uploaderAddress, authScopes, baseHeaders: {}, deps,
			});
			const upload = async (address, authScopes, extra = {}) => {
				const response = await route('/storage/upload', new Request('https://worker.example/storage/upload', {
					method: 'POST', headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ data: { questionID: '0xq1', answer: { value: `private answer from ${address}` }, responder: first }, resource: 'responses', ...extra }),
				}), address, authScopes);
				assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
				return (await response.json()).storageRef.id;
			};
			const firstId = await upload(first, firstScopes);
			const secondId = await upload(second, secondScopes);
			assert.equal((await readStorageIndexMetadata(kv, 'session-a', 'responses', secondId)).responder, second);
			assert.equal([...kv.store.values()].join('').includes('private answer from'), false);
			const read = (id, address, scopes, slug) => route('/storage/read', new Request(`https://worker.example/storage/read?id=${id}`), address, scopes, slug);
			const list = (address, scopes) => route('/storage/list', new Request('https://worker.example/storage/list?resource=responses'), address, scopes);
			for (const [address, scopes, ownId, otherId] of [[first, firstScopes, firstId, secondId], [second, secondScopes, secondId, firstId]]) {
				const listed = await list(address, scopes);
				assert.equal(listed.status, 200);
				assert.deepEqual((await listed.json()).items.map((item) => item.storageRef.id), [ownId]);
				assert.equal((await read(ownId, address, scopes)).status, 200);
				const beforeDenied = cryptoSpy.decryptCalls;
				assert.equal((await read(otherId, address, scopes)).status, 403);
				assert.equal(cryptoSpy.decryptCalls, beforeDenied, 'deny before envelope decryption');
			}
			assert.equal((await read(firstId, '', {})).status, 403);
			assert.equal((await read(firstId, first, {})).status, 403);
			assert.equal((await read(firstId, first, firstScopes, 'different-session')).status, 404);
			const adminScopes = await scopesFor(admin);
			assert.equal((await read(firstId, admin, adminScopes)).status, 200);
			assert.equal((await (await list(admin, adminScopes)).json()).items.length, 2);
			// Login tokens carry no grant claims, and these would not open other people's answers.
			for (const claims of [
				{ delegationScopes: ['storage'] },
				{ agentGrant: ['storage'] },
				{ agent_grant: ['storage'] },
				{ principal: { kind: 'agent', grantId: 'synthetic-grant' } },
				{ grantId: 'synthetic-grant' },
				{ delegation: { grantId: 'synthetic-grant' } },
			]) {
				const claimed = { storage: true, ...claims };
				assert.equal((await read(firstId, second, claimed)).status, 403, JSON.stringify(claims));
				assert.deepEqual((await (await list(second, claimed)).json()).items.map((item) => item.storageRef.id), [secondId]);
			}
			// Old rows without a server-recorded owner fail closed for participants.
			const missingOwner = await readStorageIndexMetadata(kv, 'session-a', 'responses', firstId);
			delete missingOwner.responder;
			await writeStorageIndexMetadata(kv, 'session-a', 'responses', missingOwner);
			assert.equal((await read(firstId, first, firstScopes)).status, 403);
			assert.equal((await read(firstId, admin, adminScopes)).status, 200);
			// Per-item restrictions still apply to an owner who otherwise qualifies.
			const adminOnlyId = await upload(second, secondScopes, { accessConditions: { match: 'all', conditions: [{ kind: 'worker_role', role: 'admin' }] } });
			assert.equal((await read(adminOnlyId, second, secondScopes)).status, 403);
			assert.equal((await read(adminOnlyId, admin, adminScopes)).status, 200);
			// Public EDDY-style policy still permits anonymous raw reads and lists.
			const publicAccess = { gate: 'none', encryption: 'none' };
			config = { ...config, storageProfile: { backend: 'cloudflare', payloadAccessControl: publicAccess }, sessionModeProfile: {
				...config.sessionModeProfile, preset: 'custom', storage: { backend: 'cloudflare', payloadAccessControl: publicAccess },
				encryption: { mode: 'none' }, results: { ...config.sessionModeProfile.results, visibility: 'public_full_if_storage_public' },
			} };
			assert.equal(validateWorkerConfigModeValues(config).ok, true);
			const publicId = await upload(second, secondScopes);
			assert.equal((await read(publicId, '', {})).status, 200);
			assert.deepEqual((await (await list('', {})).json()).items.map((item) => item.storageRef.id), [publicId]);
			// Storage routes retain the legacy arweave scope alias for own responses.
			config = { ...config, workerAuthority: { version: 1, participantScopes: ['arweave'], anonymousScopes: [] },
				sessionModeProfile: { ...config.sessionModeProfile, results: { ...config.sessionModeProfile.results, visibility: 'participant_aggregate' } } };
			assert.equal(validateWorkerConfigModeValues(config).ok, true);
			const legacyScopes = await scopesFor(first);
			assert.deepEqual(legacyScopes, { arweave: true });
			const legacyId = await upload(first, legacyScopes);
			const legacyRead = await read(legacyId, first, legacyScopes);
			assert.equal(legacyRead.status, 200);
			assert.equal(legacyRead.headers.get('Cache-Control'), 'private, no-store');
			const legacyList = await list(first, legacyScopes);
			assert.equal(legacyList.status, 200);
			assert.equal(legacyList.headers.get('Cache-Control'), 'private, no-store');
			assert.deepEqual((await legacyList.json()).items.map((item) => item.storageRef.id), [legacyId]);
			assert.equal((await read(publicId, first, legacyScopes)).status, 403);
		});
	}
});

test('members-only results show every answer to signed-in session members, never to visitors', async (t) => {
	for (const storage of ['kv', 'r2']) {
		await t.test(storage, async () => {
			const admin = '0x1111111111111111111111111111111111111111';
			const first = '0x2222222222222222222222222222222222222222';
			const second = '0x3333333333333333333333333333333333333333';
			const outsider = '0x4444444444444444444444444444444444444444';
			// The /new default: unencrypted answers behind the Session Worker's default rules.
			const payloadAccessControl = {
				gate: 'role_gate', encryption: 'none',
				accessConditions: { match: 'any', conditions: [
					{ kind: 'worker_role', role: 'admin' },
					{ kind: 'agent_grant_scope', scope: 'storage' },
				] },
			};
			const profile = {
				profileVersion: 1, preset: 'custom', authority: { mode: 'worker_canonical' },
				evm: { registryChainId: null }, storage: { backend: 'cloudflare', payloadAccessControl },
				identity: { default: 'passkey', enabled: ['passkey'] }, authorization: { mechanisms: ['worker_roles'] },
				encryption: { mode: 'none' },
				surfaces: { web: true, telegram: false, miniApp: false, agentHttp: false, mcp: false, ceCc: false },
				results: { visibility: 'session_member_full', exposure: { aggregateResultsEnabled: true, anonymizedGroupsEnabled: false, minGroupSize: 2 } },
				export: { scope: 'admin_raw' },
			};
			let config = {
				slug: 'session-a', sessionId: WORKER_GROUP_SESSION_ID, adminAddress: admin,
				storageProfile: { backend: 'cloudflare', payloadAccessControl },
				// Only the two participants pass the sign-in rules.
				workerRoles: { member: [first, second] },
				workerAuthority: { version: 1, loginGate: { conditions: [{ kind: 'worker_role', role: 'member' }] }, participantScopes: ['storage'], anonymousScopes: [] },
				sessionModeProfile: profile,
			};
			assert.equal(validateWorkerConfigModeValues(config).ok, true);
			const kv = createMockKv();
			const env = { GROUP_KV: kv, CE_STORAGE_INDEX_KV: kv, CE_STORAGE_ENVELOPE_KEK: 'synthetic-member-results-test-key', TOKEN_HMAC_SECRET: 'synthetic-receipt-secret' };
			if (storage === 'r2') env.CE_STORAGE_R2 = createMockR2();
			attachSessionCoordinator(env, (next) => { config = next; });
			await seedStoredQuestion(kv, 'session-a', '0xq1');
			const scopesFor = (address) => resolveWorkerCanonicalLoginScopes({ address, config, env, slug: config.slug });
			const firstScopes = await scopesFor(first);
			const secondScopes = await scopesFor(second);
			await assert.rejects(scopesFor(outsider), /login gate failed/);
			const deps = { json, randomBytes: createSequenceRandomBytes() };
			const route = (path, request, uploaderAddress, authScopes) => storageRoute({
				path, method: request.method, request, env, config, slug: config.slug, uploaderAddress, authScopes, baseHeaders: {}, deps,
			});
			const upload = async (address, authScopes, extra = {}) => {
				const response = await route('/storage/upload', new Request('https://worker.example/storage/upload', {
					method: 'POST', headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ data: { questionID: '0xq1', answer: { value: `answer from ${address}` } }, resource: 'responses', ...extra }),
				}), address, authScopes);
				assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
				return (await response.json()).storageRef.id;
			};
			const firstId = await upload(first, firstScopes);
			const secondId = await upload(second, secondScopes);
			const read = (id, address, scopes) => route('/storage/read', new Request(`https://worker.example/storage/read?id=${id}`), address, scopes);
			const list = (address, scopes) => route('/storage/list', new Request('https://worker.example/storage/list?resource=responses'), address, scopes);
			for (const [address, scopes] of [[first, firstScopes], [second, secondScopes]]) {
				const listed = await list(address, scopes);
				assert.equal(listed.status, 200);
				assert.deepEqual((await listed.json()).items.map((item) => item.storageRef.id).sort(), [firstId, secondId].sort());
				for (const id of [firstId, secondId]) {
					const answer = await read(id, address, scopes);
					assert.equal(answer.status, 200);
					assert.equal(answer.headers.get('Cache-Control'), 'private, no-store');
				}
			}
			// Signed-out visitors and sign-ins without the participant scope read nothing.
			const denied = await read(firstId, '', {});
			assert.equal(denied.status, 403);
			assert.deepEqual(await denied.json(), {
				error: 'Access denied: answers are visible to signed-in session members.',
				reason: 'private_response_owner_required',
			});
			assert.equal((await list('', {})).status, 403);
			assert.equal((await read(firstId, first, {})).status, 403);
			// Per-answer rules still apply after the visibility rule.
			const adminOnlyId = await upload(second, secondScopes, { accessConditions: { match: 'all', conditions: [{ kind: 'worker_role', role: 'admin' }] } });
			assert.equal((await read(adminOnlyId, first, firstScopes)).status, 403);
			assert.equal((await read(adminOnlyId, admin, await scopesFor(admin))).status, 200);
			// Each person's own answers only, once the session is switched back.
			config = { ...config, sessionModeProfile: { ...profile, results: { ...profile.results, visibility: 'participant_aggregate' } } };
			assert.equal((await read(secondId, first, firstScopes)).status, 403);
			assert.deepEqual((await (await list(first, firstScopes)).json()).items.map((item) => item.storageRef.id), [firstId]);
		});
	}
});

test('members-only results need the Session Worker and its Cloudflare storage', () => {
	const results = { visibility: 'session_member_full', exposure: { aggregateResultsEnabled: true, anonymizedGroupsEnabled: false, minGroupSize: 2 } };
	const onChain = {
		profileVersion: 1, preset: 'custom', authority: { mode: 'evm_registry_canonical' }, evm: { registryChainId: 11155420 },
		storage: { backend: 'arweave' }, identity: { default: 'wallet', enabled: ['wallet', 'passkey'] },
		authorization: { mechanisms: ['sbt_onchain'] }, encryption: { mode: 'none' },
		surfaces: { web: true, telegram: false, miniApp: false, agentHttp: false, mcp: false, ceCc: false },
		results, export: { scope: 'all_session' },
	};
	const storageProfile = { backend: 'arweave' };
	assert.deepEqual(validateWorkerConfigModeValues({ storageProfile, sessionModeProfile: onChain }), {
		ok: false, path: 'sessionModeProfile.results.visibility',
	});
	assert.equal(validateWorkerConfigModeValues({
		storageProfile, sessionModeProfile: { ...onChain, results: { ...results, visibility: 'public_full_if_storage_public' } },
	}).ok, true);
});

test('storageRoute delegates Arweave uploads and returns storageRef compatibility fields', async () => {
	const env = { marker: 'worker-env' };
	const request = new Request('https://worker.example/storage/upload', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ data: QUESTION_FIXTURE, contentType: 'application/json', resource: 'questions' }),
	});
	let uploadContext = null;

	const response = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request,
		env,
		config: { storageProfile: { backend: 'arweave' } },
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: { 'Access-Control-Allow-Origin': 'https://app.example' },
		deps: {
			json,
			getSessionSecrets: async (receivedEnv, receivedSlug) => {
				assert.equal(receivedEnv, env);
				assert.equal(receivedSlug, 'session-a');
				return { arweaveJwk: '{}' };
			},
			arweaveUpload: async (value) => {
				uploadContext = value;
				return json({ id: TX_ID });
			},
		},
	});

	assert.equal(uploadContext.slug, 'session-a');
	assert.equal(uploadContext.uploaderAddress, '0xabc');
	const body = await readJson(response);
	assert.equal(body.id, TX_ID);
	assert.equal(body.arweaveTxId, TX_ID);
	assert.deepEqual(body.storageRef, {
		backend: 'arweave',
		id: TX_ID,
		uri: `ar://${TX_ID}`,
		contentType: 'application/json',
		resource: 'questions',
	});
});

test('storageRoute returns lit-arweave storageRef for encrypted Arweave session storage', async () => {
	const env = { marker: 'worker-env' };
	const request = new Request('https://worker.example/storage/upload', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ data: { ok: true }, payloadEncrypted: true, resource: 'responses' }),
	});

	const response = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request,
		env,
		config: { storageProfile: { backend: 'lit-arweave' } },
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			getSessionSecrets: async (receivedEnv, receivedSlug) => {
				assert.equal(receivedEnv, env);
				assert.equal(receivedSlug, 'session-a');
				return { arweaveJwk: '{}' };
			},
			arweaveUpload: async () => json({ id: TX_ID }),
		},
	});

	const body = await readJson(response);
	assert.deepEqual(body.storageRef, {
		backend: 'lit-arweave',
		id: TX_ID,
		uri: `lit-arweave://${TX_ID}`,
		contentType: 'application/json',
		encrypted: true,
		resource: 'responses',
	});
});

test('authenticated storage binding loads production session secrets with env and slug', async () => {
	const kvReads = [];
	const env = {
		GROUP_KV: {
			async get(key) {
				kvReads.push(key);
				return JSON.stringify({ arweaveJwk: '{}' });
			},
		},
	};
	let uploadContext = null;
	const services = createWorkerExecutionServicesWithWorkerDeps({
		deps: {
			json,
			getSessionSecrets,
			arweaveUpload: async (value) => {
				uploadContext = value;
				return json({ id: TX_ID }, 200);
			},
		},
	});

	const result = await dispatchAuthenticatedSecretPathRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: QUESTION_FIXTURE, resource: 'questions' }),
		}),
		env,
		config: { storageProfile: { backend: 'arweave' } },
		slug: 'session-a',
		address: '0xabc',
		headers: {},
		scopes: { storage: true },
		deps: {
			evaluateAuthenticatedRoutePreflight: async () => ({ ok: true }),
			storageRoute: services.storageRoute,
		},
	});

	assert.equal(result.handled, true);
	assert.equal(result.response.status, 200);
	assert.deepEqual(kvReads, ['session:session-a:secrets']);
	assert.deepEqual(uploadContext.secrets, { arweaveJwk: '{}' });
	assert.equal(uploadContext.slug, 'session-a');
});

test('storageRoute rejects oversized Arweave storage uploads before handoff', async () => {
	let uploadCalled = false;
	const response = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'too-large', storage: 'arweave' }),
		}),
		env: { CE_MAX_UPLOAD_BYTES: '4' },
		config: { storageProfile: { backend: 'arweave' } },
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			arweaveUpload: async () => {
				uploadCalled = true;
				return json({ id: TX_ID });
			},
		},
	});

	const body = await readJson(response);
	assert.equal(uploadCalled, false);
	assert.equal(response.status, 413);
	assert.match(body.error, /Upload payload too large/);
});

test('storageRoute rejects oversized Cloudflare uploads and accepts under-cap uploads', async () => {
	const r2 = createMockR2();
	const kv = createMockKv();
	const env = { CE_STORAGE_R2: r2, CE_STORAGE_INDEX_KV: kv, CE_MAX_UPLOAD_BYTES: '8' };
	const oversized = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'too-large', contentType: 'text/plain', resource: 'docsContext' }),
		}),
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
		},
	});

	const oversizedBody = await readJson(oversized);
	assert.equal(oversized.status, 413);
	assert.match(oversizedBody.error, /Upload payload too large/);
	assert.equal(r2.store.size, 0);

	const underCap = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'ok', contentType: 'text/plain', resource: 'docsContext' }),
		}),
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
		},
	});

	const underCapBody = await readJson(underCap);
	assert.equal(underCap.status, 200);
	assert.equal(underCapBody.storageRef.backend, 'cloudflare');
	assert.equal(r2.store.size, 1);
});

for (const resource of ['questions', 'surveys', 'responses']) {
  const question = { id: 'q1', type: 'quadratic', options: ['Parks', 'Transit'], voiceCredits: 25 };
  const response = { questionID: 'q1', type: 'quadratic', answer: { value: [3, -4], encrypted: false } };
  const payload = resource === 'questions' ? question : resource === 'responses' ? response : { surveyID: 's1', title: 'Quadratic survey', questions: [question] };

	test(`storageRoute round-trips quadratic ${resource} payloads through Cloudflare behind opaque refs`, async () => {
		const r2 = createMockR2();
		const kv = createMockKv();
		const env = { CE_STORAGE_R2: r2, CE_STORAGE_INDEX_KV: kv };
		const uploadRequest = new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: payload,
				contentType: 'application/json',
				resource,
				payloadEncrypted: resource === 'responses',
				tags: [{ name: 'CE-Resource', value: resource }],
			}),
		});

		const uploadResponse = await storageRoute({
			path: '/storage/upload',
			method: 'POST',
			request: uploadRequest,
			env,
			config: CLOUDFLARE_WORKER_GATE_CONFIG,
			slug: 'session-a',
			uploaderAddress: '0xabc',
			baseHeaders: {},
			deps: {
				json,
				randomBytes: fixedRandomBytes,
				now: () => Date.parse('2026-01-02T03:04:05.000Z'),
			},
		});

		const uploadBody = await readJson(uploadResponse);
		assert.equal(uploadBody.storageRef.backend, 'cloudflare');
		assert.equal(uploadBody.storageRef.id.length, 43);
		assert.equal(uploadBody.storageRef.resource, resource);
		assert.equal(uploadBody.storageRef.encrypted === true, resource === 'responses');
		assert.equal(Object.hasOwn(uploadBody, 'arweaveTxId'), false);
		assert.doesNotMatch(JSON.stringify(uploadBody), /sessions\/session-a\/storage|account|bucket|token|secret|r2:\/\//i);

		const readResponse = await storageRoute({
			path: '/storage/read',
			method: 'GET',
			request: new Request(`https://worker.example/storage/read?id=${encodeURIComponent(uploadBody.storageRef.id)}`),
			env,
			config: CLOUDFLARE_WORKER_GATE_CONFIG,
			slug: 'session-a',
			uploaderAddress: '0xabc',
			baseHeaders: {},
			deps: { json },
		});
		assert.equal(readResponse.headers.get('X-CE-Storage-Ref'), uploadBody.storageRef.id);
		assert.deepEqual(JSON.parse(await readResponse.text()), payload);

		const listResponse = await storageRoute({
			path: '/storage/list',
			method: 'GET',
			request: new Request(`https://worker.example/storage/list?resource=${resource}`),
			env,
			config: CLOUDFLARE_WORKER_GATE_CONFIG,
			slug: 'session-a',
			uploaderAddress: '0xabc',
			baseHeaders: {},
			deps: { json },
		});

		const listed = await readJson(listResponse);
		assert.equal(listed.items.length, 1);
		assert.equal(listed.items[0].storageRef.id, uploadBody.storageRef.id);
		assert.equal(listed.items[0].storageRef.resource, resource);
		assert.doesNotMatch(JSON.stringify(listed), /sessions\/session-a\/storage|bucket|token|secret/i);
	});
}

test('storageRoute binds response list metadata to the authenticated uploader', async () => {
	const kv = createMockKv();
	const uploaderAddress = '0x0000000000000000000000000000000000000aBc';
	const config = {
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { gate: 'none', encryption: 'none' },
		},
	};
	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: {
					questionID: 'question-a',
					responder: '0x0000000000000000000000000000000000000bad',
					answer: { value: true },
				},
				contentType: 'application/json',
				resource: 'responses',
			}),
		}),
		env: { CE_STORAGE_INDEX_KV: kv },
		config,
		slug: 'session-a',
		uploaderAddress,
		baseHeaders: {},
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			now: () => Date.parse('2026-07-22T12:00:00.000Z'),
		},
	});
	assert.equal(uploadResponse.status, 200);

	const listResponse = await storageRoute({
		path: '/storage/list',
		method: 'GET',
		request: new Request('https://worker.example/storage/list?resource=responses'),
		env: { CE_STORAGE_INDEX_KV: kv },
		config,
		slug: 'session-a',
		uploaderAddress: '',
		baseHeaders: {},
		deps: { json },
	});
	const listed = await readJson(listResponse);

	assert.equal(listResponse.status, 200);
	assert.equal(listed.items[0].metadata.responder, uploaderAddress.toLowerCase());
	assert.equal(Object.hasOwn(listed.items[0].storageRef, 'responder'), false);
});

for (const contentType of ['application/json; charset=utf-8', 'application/ld+json']) {
	test(`storageRoute serializes Cloudflare JSON object uploads for ${contentType}`, async () => {
		const r2 = createMockR2();
		const kv = createMockKv();
		const env = { CE_STORAGE_R2: r2, CE_STORAGE_INDEX_KV: kv };
		const uploadResponse = await storageRoute({
			path: '/storage/upload',
			method: 'POST',
			request: new Request('https://worker.example/storage/upload', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					data: { title: 'JSON payload', count: 1 },
					contentType,
					resource: 'docsContext',
				}),
			}),
			env,
			config: CLOUDFLARE_WORKER_GATE_CONFIG,
			slug: 'session-a',
			uploaderAddress: '0xabc',
			baseHeaders: {},
			deps: {
				json,
				randomBytes: fixedRandomBytes,
				now: () => Date.parse('2026-01-02T03:04:05.000Z'),
			},
		});

		const uploadBody = await readJson(uploadResponse);
		assert.equal(uploadResponse.status, 200);
		assert.equal(uploadBody.storageRef.contentType, contentType);

		const readResponse = await storageRoute({
			path: '/storage/read',
			method: 'GET',
			request: new Request(`https://worker.example/storage/read?id=${encodeURIComponent(uploadBody.storageRef.id)}`),
			env,
			config: CLOUDFLARE_WORKER_GATE_CONFIG,
			slug: 'session-a',
			uploaderAddress: '0xabc',
			baseHeaders: {},
			deps: { json },
		});

		assert.equal(readResponse.status, 200);
		assert.equal(await readResponse.text(), '{"title":"JSON payload","count":1}');
	});
}

test('storageRoute can use KV-only Cloudflare payload storage when R2 is unavailable', async () => {
	const kv = createMockKv();
	const env = { CE_STORAGE_INDEX_KV: kv };
	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: { id: 'q-fixture', type: 'binary', prompt: 'Question from KV storage?', ok: true },
				contentType: 'application/json',
				resource: 'questions',
			}),
		}),
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
		},
	});

	const uploadBody = await readJson(uploadResponse);
	assert.equal(uploadResponse.status, 200);
	assert.equal(uploadBody.storageRef.backend, 'cloudflare');
	assert.equal(uploadBody.storageRef.id, CF_ID);
	assert.equal(uploadBody.storageRef.resource, 'questions');
	assert.doesNotMatch(JSON.stringify(uploadBody), /ce-storage-payload|sessions\/session-a\/storage|bucket|token|secret/i);
	assert.equal(kv.store.has(`ce-storage-payload:session-a:${CF_ID}`), true);

	const readResponse = await storageRoute({
		path: '/storage/read',
		method: 'GET',
		request: new Request(`https://worker.example/storage/read?id=${CF_ID}`),
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: new Headers({ 'Access-Control-Allow-Origin': 'https://contextengine.sh' }),
		deps: { json },
	});
	assert.equal(readResponse.status, 200);
	assert.equal(readResponse.headers.get('Access-Control-Allow-Origin'), 'https://contextengine.sh');
	assert.equal(readResponse.headers.get('X-CE-Storage-Backend'), 'cloudflare');
	assert.deepEqual(JSON.parse(await readResponse.text()), { id: 'q-fixture', type: 'binary', prompt: 'Question from KV storage?', ok: true });

	const listResponse = await storageRoute({
		path: '/storage/list',
		method: 'GET',
		request: new Request('https://worker.example/storage/list?resource=questions'),
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: { json },
	});
	const listed = await readJson(listResponse);
	assert.equal(listed.items.length, 1);
	assert.equal(listed.items[0].storageRef.id, CF_ID);
	assert.equal(listed.items[0].metadata.payloadAccessMode, 'worker_sbt_gate');
	assert.doesNotMatch(JSON.stringify(listed), /ce-storage-payload|bucket|token|secret/i);
});

const PUBLIC_CLOUDFLARE_STORAGE_CONFIG = {
	storageProfile: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } },
};

const uploadAndReadKvPayload = async ({ resource = 'docsContext', contentType, data }) => {
	const env = { CE_STORAGE_INDEX_KV: createMockKv() };
	const routeArgs = {
		env,
		config: PUBLIC_CLOUDFLARE_STORAGE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: { json, randomBytes: fixedRandomBytes },
	};
	const upload = await storageRoute({
		...routeArgs,
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data, contentType, resource }),
		}),
	});
	assert.equal(upload.status, 200, await upload.clone().text());
	// Anonymous top-level navigation: no Origin, slug, or Authorization.
	return storageRoute({
		...routeArgs,
		uploaderAddress: '',
		path: '/storage/read',
		method: 'GET',
		request: new Request(`https://worker.example/storage/read?id=${CF_ID}`),
	});
};

for (const [resource, contentType, data] of [
	['docsContext', 'text/html', '<!doctype html><script>document.title=location.origin</script>'],
	['images', 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
	['docsContext', 'application/xhtml+xml', '<html xmlns="http://www.w3.org/1999/xhtml"><script>1</script></html>'],
	['docsContext', 'text/markdown', '# Notes'],
]) {
	test(`storageRoute reads serve uploaded ${contentType} as a sandboxed download`, async () => {
		const response = await uploadAndReadKvPayload({ resource, contentType, data });
		assert.equal(response.status, 200);
		// The declared type stays for fetch-based viewers; navigation downloads.
		assert.equal(response.headers.get('Content-Type'), contentType);
		assert.equal(response.headers.get('Content-Disposition'), 'attachment');
		assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
		assert.equal(response.headers.get('Content-Security-Policy'), "sandbox; default-src 'none'");
		assert.equal(await response.text(), data);
	});
}

for (const [resource, contentType, data] of [
	['docsContext', 'application/json', { ok: true }],
	['docsContext', 'text/plain; charset=utf-8', 'plain notes'],
	['images', 'image/png', 'png-bytes'],
	['media', 'audio/mpeg', 'audio-bytes'],
	['media', 'video/mp4', 'video-bytes'],
	['docsContext', 'application/pdf', '%PDF-1.7'],
]) {
	test(`storageRoute reads serve allow-listed ${contentType} inline with protective headers`, async () => {
		const response = await uploadAndReadKvPayload({ resource, contentType, data });
		assert.equal(response.status, 200);
		assert.equal(response.headers.get('Content-Type'), contentType);
		assert.equal(response.headers.get('Content-Disposition'), null);
		assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
		assert.equal(response.headers.get('Content-Security-Policy'), "sandbox; default-src 'none'");
	});
}

test('storageRoute reads replace malformed uploaded content types with a download', async () => {
	const response = await uploadAndReadKvPayload({ contentType: 'text/html, image/png', data: '<b>x</b>' });
	assert.equal(response.status, 200);
	assert.equal(response.headers.get('Content-Type'), 'application/octet-stream');
	assert.equal(response.headers.get('Content-Disposition'), 'attachment');
	assert.equal(await response.text(), '<b>x</b>');
});

for (const resource of ['media', 'images']) {
	test(`storageRoute rejects encoded KV-only ${resource} values before any payload or index write`, async () => {
		const kv = createMockKv();
		const response = await storageRoute({
			path: '/storage/upload',
			method: 'POST',
			request: new Request('https://worker.example/storage/upload', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					data: 'x'.repeat(900),
					contentType: 'application/octet-stream',
					resource,
				}),
			}),
			env: { CE_STORAGE_INDEX_KV: kv, CE_MAX_UPLOAD_BYTES: '4096' },
			config: CLOUDFLARE_WORKER_GATE_CONFIG,
			slug: 'session-a',
			uploaderAddress: '0xabc',
			baseHeaders: {},
			deps: {
				json,
				maxKvValueBytes: 1024,
				randomBytes: fixedRandomBytes,
				now: () => Date.parse('2026-01-02T03:04:05.000Z'),
			},
		});
		const body = await readJson(response);

		assert.equal(response.status, 413);
		assert.match(body.error, /KV storage payload too large after encoding/);
		assert.equal(kv.store.size, 0);
	});
}

test('storageRoute applies the final KV value cap after worker-envelope expansion', async () => {
	const kv = createMockKv();
	const env = {
		CE_STORAGE_INDEX_KV: kv,
		CE_STORAGE_ENVELOPE_KEK: 'test deployment envelope kek',
		CE_MAX_UPLOAD_BYTES: '4096',
	};
	let config = createEnvelopeConfig();
	attachSessionCoordinator(env, (nextConfig) => {
		config = nextConfig;
	});
	const response = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: 'encrypted media payload',
				contentType: 'application/octet-stream',
				resource: 'media',
			}),
		}),
		env,
		config,
		slug: 'session-a',
		uploaderAddress: '0x0000000000000000000000000000000000000abc',
		baseHeaders: {},
		deps: {
			json,
			maxKvValueBytes: 700,
			randomBytes: createSequenceRandomBytes(),
			putSessionConfig: async (_env, _slug, nextConfig) => {
				config = nextConfig;
			},
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
		},
	});
	const body = await readJson(response);

	assert.equal(response.status, 413);
	assert.match(body.error, /KV storage payload too large after encoding/);
	assert.equal(kv.store.size, 0);
});

test('storageRoute accepts deploy-helper KV alias bindings for Cloudflare payload storage', async () => {
	const kv = createMockKv();
	const env = { GROUP_KV: kv, CE_STORAGE_INDEX_KV: kv };
	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: { id: 'q-fixture', type: 'binary', prompt: 'Aliased KV storage works', ok: true },
				contentType: 'application/json',
				resource: 'questions',
			}),
		}),
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
		},
	});

	assert.equal(uploadResponse.status, 200);
	const uploadBody = await readJson(uploadResponse);
	assert.equal(uploadBody.storageRef.backend, 'cloudflare');
	assert.equal(kv.store.has(`ce-storage-payload:session-a:${uploadBody.storageRef.id}`), true);

	const readResponse = await storageRoute({
		path: '/storage/read',
		method: 'GET',
		request: new Request(`https://worker.example/storage/read?id=${uploadBody.storageRef.id}`),
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: { json },
	});

	assert.equal(readResponse.status, 200);
	assert.deepEqual(JSON.parse(await readResponse.text()), { id: 'q-fixture', type: 'binary', prompt: 'Aliased KV storage works', ok: true });
});

test('storageRoute keeps Cloudflare payloads in GROUP_KV when the Worker opts in', async () => {
	const kv = createMockKv();
	const env = { GROUP_KV: kv, CE_STORAGE_IN_GROUP_KV: '1' };
	const question = { id: 'q-fixture', type: 'binary', prompt: 'GROUP_KV storage works', ok: true };
	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: question, contentType: 'application/json', resource: 'questions' }),
		}),
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: { json, randomBytes: fixedRandomBytes },
	});

	assert.equal(uploadResponse.status, 200);
	const { storageRef } = await readJson(uploadResponse);
	assert.equal(kv.store.has(`ce-storage-payload:session-a:${storageRef.id}`), true);

	const readResponse = await storageRoute({
		path: '/storage/read',
		method: 'GET',
		request: new Request(`https://worker.example/storage/read?id=${storageRef.id}`),
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: { json },
	});

	assert.equal(readResponse.status, 200);
	assert.deepEqual(JSON.parse(await readResponse.text()), question);
});

const uploadToCloudflareStorage = (env) => storageRoute({
	path: '/storage/upload',
	method: 'POST',
	request: new Request('https://worker.example/storage/upload', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ data: 'a stored payload', resource: 'docsContext' }),
	}),
	env,
	config: CLOUDFLARE_WORKER_GATE_CONFIG,
	slug: 'session-a',
	uploaderAddress: '0xabc',
	baseHeaders: {},
	deps: { json, randomBytes: fixedRandomBytes },
});

test('storageRoute leaves GROUP_KV alone unless the Worker opts in', async () => {
	for (const optIn of [{}, { CE_STORAGE_IN_GROUP_KV: '0' }]) {
		const kv = createMockKv();
		const response = await uploadToCloudflareStorage({ GROUP_KV: kv, ...optIn });

		assert.equal(response.status, 501);
		assert.equal(kv.store.size, 0);
	}
});

test('a bound storage index keeps payloads out of GROUP_KV even when the Worker opts in', async () => {
	const groupKv = createMockKv();
	const index = createMockKv();
	const response = await uploadToCloudflareStorage({ GROUP_KV: groupKv, CE_STORAGE_INDEX_KV: index, CE_STORAGE_IN_GROUP_KV: '1' });

	assert.equal(response.status, 200);
	assert.equal(groupKv.store.size, 0);
	assert.equal([...index.store.keys()].some((key) => key.startsWith('ce-storage-payload:session-a:')), true);
});

test('storage routes refuse sessions that do not use Cloudflare storage, even when the Worker opts in', async () => {
	for (const config of [{}, { storageProfile: { backend: 'arweave' } }]) {
		const kv = createMockKv();
		const env = { GROUP_KV: kv, CE_STORAGE_IN_GROUP_KV: '1' };
		for (const [path, method, body] of [
			['/storage/upload', 'POST', { data: 'not this session', backend: 'cloudflare', resource: 'docsContext' }],
			['/storage/read', 'GET'],
			['/storage/list', 'GET'],
			['/storage/context', 'POST', {}],
			['/storage/export-envelopes', 'GET'],
		]) {
			const response = await storageRoute({
				path,
				method,
				request: new Request(`https://worker.example${path}`, {
					method,
					...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
				}),
				env,
				config,
				slug: 'session-a',
				uploaderAddress: '0xabc',
				baseHeaders: {},
				deps: { json, randomBytes: fixedRandomBytes },
			});
			assert.equal(response.status, 400, path);
			assert.match((await readJson(response)).error, /only available for Cloudflare storage/, path);
		}
		assert.equal(kv.store.size, 0);
	}
});

test('hiding needs a session configured for Cloudflare storage', async () => {
	const hide = (config, kv) => setCloudflareStorageResourceHidden({
		env: { GROUP_KV: kv, CE_STORAGE_IN_GROUP_KV: '1' },
		config,
		slug: 'session-a',
		body: { resource: 'questions', id: `0x${'1'.repeat(64)}`, hidden: true },
		actor: '0xabc',
	});
	for (const config of [{}, { storageProfile: { backend: 'arweave' } }, { storageProfile: { backend: 'lit-arweave' } }]) {
		const kv = createMockKv();
		const refused = await hide(config, kv);
		assert.equal(refused.status, 400);
		assert.match(refused.error, /only available for Cloudflare storage/);
		assert.equal(kv.store.size, 0);
	}
	for (const config of [CLOUDFLARE_WORKER_GATE_CONFIG, { docLibrary: { provider: 'cloudflare' } }]) {
		assert.equal((await hide(config, createMockKv())).status, 200);
	}
});

test('envelope audits land in GROUP_KV only when the Worker opts in', async () => {
	const kv = createMockKv();
	const audit = (env) => writeStorageEnvelopeKeyReleaseAudit({
		env,
		slug: 'session-a',
		payloadId: 'payload-group-kv',
		principal: '0x00000000000000000000000000000000000000aa',
		conditionMatched: 'public',
	});

	await assert.rejects(audit({ GROUP_KV: kv }), /Storage envelope audit store is not configured/);
	assert.equal(kv.store.size, 0);
	assert.equal((await audit({ GROUP_KV: kv, CE_STORAGE_IN_GROUP_KV: '1' })).ok, true);
	assert.equal([...kv.store.keys()].some((key) => key.startsWith('ce-storage-audit:session-a:')), true);
});

test('storageRoute uses Web Crypto getRandomValues for Cloudflare storage refs when randomBytes is absent', async () => {
	const kv = createMockKv();
	const env = { CE_STORAGE_INDEX_KV: kv };
	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: { id: 'q-fixture', type: 'binary', prompt: 'Question from Web Crypto entropy?', ok: true },
				contentType: 'application/json',
				resource: 'questions',
			}),
		}),
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			getRandomValues: fixedGetRandomValues,
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
		},
	});

	const uploadBody = await readJson(uploadResponse);
	assert.equal(uploadResponse.status, 200);
	assert.equal(uploadBody.storageRef.backend, 'cloudflare');
	assert.equal(uploadBody.storageRef.id, CF_ID);
	assert.equal(kv.store.has(`ce-storage-payload:session-a:${CF_ID}`), true);
});

test('storageRoute fails closed when Cloudflare storage ref entropy is unavailable', async () => {
	const r2 = createMockR2();
	const kv = createMockKv();
	const env = { CE_STORAGE_R2: r2, CE_STORAGE_INDEX_KV: kv };
	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: { id: 'q-fixture', type: 'binary', prompt: 'Question without entropy?', ok: true },
				contentType: 'application/json',
				resource: 'questions',
			}),
		}),
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			getRandomValues: null,
		},
	});

	const body = await readJson(uploadResponse);
	assert.equal(uploadResponse.status, 500);
	assert.match(body.error, /Secure randomness is required/);
	assert.equal(r2.store.size, 0);
	assert.equal(kv.store.size, 0);
});

test('storageRoute rejects short injected Cloudflare storage ref entropy without Web Crypto fallback', async () => {
	const r2 = createMockR2();
	const kv = createMockKv();
	const env = { CE_STORAGE_R2: r2, CE_STORAGE_INDEX_KV: kv };
	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: { id: 'q-fixture', type: 'binary', prompt: 'Question with short entropy?', ok: true },
				contentType: 'application/json',
				resource: 'questions',
			}),
		}),
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: shortRandomBytes,
			getRandomValues: null,
		},
	});

	const body = await readJson(uploadResponse);
	assert.equal(uploadResponse.status, 500);
	assert.match(body.error, /Secure randomness is required/);
	assert.equal(r2.store.size, 0);
	assert.equal(kv.store.size, 0);
});

test('storageRoute reads Cloudflare list resource from POST JSON body', async () => {
	const kv = createMockKv();
	const env = { CE_STORAGE_INDEX_KV: kv };
	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: { id: 'q-fixture', type: 'binary', prompt: 'Question body resource', ok: true },
				contentType: 'application/json',
				resource: 'questions',
			}),
		}),
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
		},
	});
	const uploadBody = await readJson(uploadResponse);

	const listResponse = await storageRoute({
		path: '/storage/list',
		method: 'POST',
		request: new Request('https://worker.example/storage/list', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ resource: 'questions' }),
		}),
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: { json },
	});

	const listed = await readJson(listResponse);
	assert.equal(listResponse.status, 200);
	assert.equal(listed.items.length, 1);
	assert.equal(listed.items[0].storageRef.id, uploadBody.storageRef.id);
	assert.equal(listed.items[0].storageRef.resource, 'questions');
});

test('storageRoute gives Cloudflare list query resource precedence over POST body', async () => {
	const kv = createMockKv();
	const env = { CE_STORAGE_INDEX_KV: kv };
	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: { id: 'q-fixture', type: 'binary', prompt: 'Question query resource', ok: true },
				contentType: 'application/json',
				resource: 'questions',
			}),
		}),
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
		},
	});
	const uploadBody = await readJson(uploadResponse);

	const listResponse = await storageRoute({
		path: '/storage/list',
		method: 'POST',
		request: new Request('https://worker.example/storage/list?resource=questions', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ resource: 'docsContext' }),
		}),
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: { json },
	});

	const listed = await readJson(listResponse);
	assert.equal(listResponse.status, 200);
	assert.equal(listed.items.length, 1);
	assert.equal(listed.items[0].storageRef.id, uploadBody.storageRef.id);
	assert.equal(listed.items[0].storageRef.resource, 'questions');
});

test('storageRoute rejects invalid Cloudflare list POST JSON body', async () => {
	const response = await storageRoute({
		path: '/storage/list',
		method: 'POST',
		request: new Request('https://worker.example/storage/list', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: '{',
		}),
		env: { CE_STORAGE_INDEX_KV: createMockKv() },
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: { json },
	});

	assert.equal(response.status, 400);
	assert.equal((await readJson(response)).error, 'Invalid JSON.');
});

test('storageRoute reads legacy KV payloads after an R2 binding is added', async () => {
	const kv = createMockKv();
	const uploadEnv = { CE_STORAGE_INDEX_KV: kv };
	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: { id: 'q-fixture', type: 'binary', prompt: 'Still in KV after R2 attach', ok: true },
				contentType: 'application/json',
				resource: 'questions',
			}),
		}),
		env: uploadEnv,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
		},
	});
	const uploadBody = await readJson(uploadResponse);

	const readResponse = await storageRoute({
		path: '/storage/read',
		method: 'GET',
		request: new Request(`https://worker.example/storage/read?id=${uploadBody.storageRef.id}`),
		env: { CE_STORAGE_R2: createMockR2(), CE_STORAGE_INDEX_KV: kv },
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: { json },
	});

	assert.equal(readResponse.status, 200);
	assert.deepEqual(JSON.parse(await readResponse.text()), { id: 'q-fixture', type: 'binary', prompt: 'Still in KV after R2 attach', ok: true });
});

test('storageRoute rejects Cloudflare storage when neither R2 nor KV payload storage is configured', async () => {
	const response = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'missing storage', resource: 'docsContext' }),
		}),
		env: {},
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: { json },
	});
	assert.equal(response.status, 501);
	assert.equal((await readJson(response)).error, 'Cloudflare storage binding not configured.');
});

test('storageRoute fails closed when authoritative R2 index metadata is unavailable', async () => {
	const publicConfig = {
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { gate: 'none', encryption: 'none' },
		},
	};
	const indexFailures = [
		['null', async () => null, 404, 'Storage object not found.'],
		['malformed', async () => '{"id":', 503, 'Cloudflare storage index metadata is unavailable.'],
		[
			'thrown',
			async () => {
				throw new Error('index unavailable');
			},
			503,
			'Cloudflare storage index metadata is unavailable.',
		],
		[
			'wrong id',
			async () => JSON.stringify({ id: 'wrong-id', resource: 'docsContext' }),
			503,
			'Cloudflare storage index metadata is unavailable.',
		],
		[
			'wrong resource',
			async () => JSON.stringify({ id: CF_ID, resource: 'questions' }),
			503,
			'Cloudflare storage index metadata is unavailable.',
		],
	];

	for (const [label, get, status, error] of indexFailures) {
		const r2 = createMockR2();
		await r2.put(`sessions/session-a/storage/${CF_ID}`, new TextEncoder().encode('must stay private'), {
			httpMetadata: { contentType: 'text/plain' },
			customMetadata: {
				id: CF_ID,
				resource: 'docsContext',
				payloadAccessMode: 'public_read',
				payloadAccessControl: JSON.stringify({ gate: 'none', encryption: 'none' }),
			},
		});
		const storedObject = r2.store.get(`sessions/session-a/storage/${CF_ID}`);
		const readArrayBuffer = storedObject.arrayBuffer.bind(storedObject);
		let payloadRead = false;
		storedObject.arrayBuffer = async () => {
			payloadRead = true;
			return readArrayBuffer();
		};

		const response = await storageRoute({
			path: '/storage/read',
			method: 'GET',
			request: new Request(`https://worker.example/storage/read?id=${CF_ID}`),
			env: { CE_STORAGE_R2: r2, CE_STORAGE_INDEX_KV: { get } },
			config: publicConfig,
			slug: 'session-a',
			uploaderAddress: '',
			baseHeaders: {},
			deps: { json },
		});
		const body = await readJson(response);

		assert.equal(response.status, status, label);
		assert.equal(body.error, error, label);
		assert.equal(payloadRead, false, label);
		assert.doesNotMatch(JSON.stringify(body), /must stay private/, label);
	}
});

test('storageRoute authorizes R2 bytes from the valid index row instead of coarse custom metadata', async () => {
	const r2 = createMockR2();
	await r2.put(`sessions/session-a/storage/${CF_ID}`, new TextEncoder().encode('indexed private payload'), {
		httpMetadata: { contentType: 'text/plain' },
		customMetadata: {
			id: CF_ID,
			resource: 'docsContext',
			payloadAccessMode: 'public_read',
			payloadAccessControl: JSON.stringify({ gate: 'none', encryption: 'none' }),
		},
	});
	const storedObject = r2.store.get(`sessions/session-a/storage/${CF_ID}`);
	const readArrayBuffer = storedObject.arrayBuffer.bind(storedObject);
	const readText = storedObject.text.bind(storedObject);
	let arrayBufferReads = 0;
	let textReads = 0;
	storedObject.arrayBuffer = async () => {
		arrayBufferReads += 1;
		return readArrayBuffer();
	};
	storedObject.text = async () => {
		textReads += 1;
		return readText();
	};
	const indexedMetadata = {
		id: CF_ID,
		backend: 'cloudflare',
		resource: 'docsContext',
		contentType: 'text/plain',
		payloadAccessControl: { gate: 'none', encryption: 'none' },
		accessConditions: {
			match: 'all',
			conditions: [{ kind: 'worker_role', role: 'admin' }],
		},
	};
	const env = {
		CE_STORAGE_R2: r2,
		CE_STORAGE_INDEX_KV: {
			get: async () => JSON.stringify(indexedMetadata),
		},
	};
	const config = {
		adminAddress: '0x0000000000000000000000000000000000000abc',
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { gate: 'none', encryption: 'none' },
		},
	};
	const read = (uploaderAddress) =>
		storageRoute({
			path: '/storage/read',
			method: 'GET',
			request: new Request(`https://worker.example/storage/read?id=${CF_ID}`),
			env,
			config,
			slug: 'session-a',
			uploaderAddress,
			baseHeaders: {},
			deps: { json },
		});

	const deniedResponse = await read('');
	assert.equal(deniedResponse.status, 403);
	assert.equal(arrayBufferReads, 0);
	assert.equal(textReads, 0);
	assert.doesNotMatch(JSON.stringify(await readJson(deniedResponse)), /indexed private payload/);

	const allowedResponse = await read('0x0000000000000000000000000000000000000abc');
	assert.equal(allowedResponse.status, 200);
	assert.equal(await allowedResponse.text(), 'indexed private payload');
	assert.equal(arrayBufferReads, 1);
	assert.equal(textReads, 0);
});

test('storageRoute rejects per-item-conditioned R2 uploads without an index binding', async () => {
	const r2 = createMockR2();
	const response = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: 'conditioned payload',
				contentType: 'text/plain',
				resource: 'docsContext',
				accessConditions: {
					match: 'all',
					conditions: [{ kind: 'worker_role', role: 'admin' }],
				},
			}),
		}),
		env: { CE_STORAGE_R2: r2 },
		config: {
			adminAddress: '0x0000000000000000000000000000000000000abc',
			storageProfile: {
				backend: 'cloudflare',
				payloadAccessControl: { gate: 'none', encryption: 'none' },
			},
		},
		slug: 'session-a',
		uploaderAddress: '0x0000000000000000000000000000000000000abc',
		baseHeaders: {},
		deps: { json, randomBytes: fixedRandomBytes },
	});

	assert.equal(response.status, 501);
	assert.equal((await readJson(response)).error, 'Cloudflare R2 storage requires an index KV binding.');
	assert.equal(r2.store.size, 0);
});

test('storageRoute rejects R2-only worker-envelope uploads before key or object writes', async () => {
	const r2 = createMockR2();
	let randomCalls = 0;
	let coordinatorCalls = 0;
	const response = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'must not be written', resource: 'docsContext' }),
		}),
		env: {
			CE_STORAGE_R2: r2,
			CE_STORAGE_ENVELOPE_KEK: 'test deployment envelope kek',
			CE_SESSION_COORDINATOR: {
				idFromName: () => {
					coordinatorCalls += 1;
					return 'must-not-coordinate';
				},
				get: () => ({ fetch: async () => new Response(null, { status: 500 }) }),
			},
		},
		config: createEnvelopeConfig(),
		slug: 'session-a',
		uploaderAddress: '0x0000000000000000000000000000000000000abc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: () => {
				randomCalls += 1;
				return fixedRandomBytes();
			},
		},
	});

	assert.equal(response.status, 501);
	assert.equal((await readJson(response)).error, 'Cloudflare R2 storage requires an index KV binding.');
	assert.equal(randomCalls, 0);
	assert.equal(coordinatorCalls, 0);
	assert.equal(r2.store.size, 0);
});

test('storageRoute rejects R2 uploads when the index binding cannot read persisted metadata', async () => {
	const r2 = createMockR2();
	let indexWrites = 0;
	const response = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'unreadable index', contentType: 'text/plain', resource: 'docsContext' }),
		}),
		env: {
			CE_STORAGE_R2: r2,
			CE_STORAGE_INDEX_KV: {
				put: async () => {
					indexWrites += 1;
				},
			},
		},
		config: {
			storageProfile: {
				backend: 'cloudflare',
				payloadAccessControl: { gate: 'none', encryption: 'none' },
			},
		},
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: { json, randomBytes: fixedRandomBytes },
	});

	assert.equal(response.status, 501);
	assert.equal((await readJson(response)).error, 'Cloudflare R2 storage requires an index KV binding.');
	assert.equal(indexWrites, 0);
	assert.equal(r2.store.size, 0);
});

test('storageRoute rejects coarse public R2-only uploads and reads without an index binding', async () => {
	const r2 = createMockR2();
	const config = {
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { gate: 'none', encryption: 'none' },
		},
	};
	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'coarse public payload', contentType: 'text/plain', resource: 'docsContext' }),
		}),
		env: { CE_STORAGE_R2: r2 },
		config,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: { json, randomBytes: fixedRandomBytes },
	});
	const uploadBody = await readJson(uploadResponse);
	assert.equal(uploadResponse.status, 501);
	assert.equal(uploadBody.error, 'Cloudflare R2 storage requires an index KV binding.');
	assert.equal(r2.store.size, 0);

	await r2.put(`sessions/session-a/storage/${CF_ID}`, new TextEncoder().encode('legacy payload'), {
		httpMetadata: { contentType: 'text/plain' },
		customMetadata: {
			id: CF_ID,
			resource: 'docsContext',
			payloadAccessMode: 'public_read',
			payloadAccessControl: JSON.stringify({ gate: 'none', encryption: 'none' }),
		},
	});
	const storedObject = r2.store.get(`sessions/session-a/storage/${CF_ID}`);
	const readArrayBuffer = storedObject.arrayBuffer.bind(storedObject);
	let payloadRead = false;
	storedObject.arrayBuffer = async () => {
		payloadRead = true;
		return readArrayBuffer();
	};

	const readResponse = await storageRoute({
		path: '/storage/read',
		method: 'GET',
		request: new Request(`https://worker.example/storage/read?id=${CF_ID}`),
		env: { CE_STORAGE_R2: r2 },
		config,
		slug: 'session-a',
		uploaderAddress: '',
		baseHeaders: {},
		deps: { json },
	});

	const readBody = await readJson(readResponse);
	assert.equal(readResponse.status, 501);
	assert.equal(readBody.error, 'Cloudflare R2 storage requires an index KV binding.');
	assert.equal(payloadRead, false);
	assert.doesNotMatch(JSON.stringify(readBody), /legacy payload/);
});

test('storageRoute stores Cloudflare docs payloads behind opaque refs and reads them back', async () => {
	const r2 = createMockR2();
	const kv = createMockKv();
	const env = { CE_STORAGE_R2: r2, CE_STORAGE_INDEX_KV: kv };
	const uploadRequest = new Request('https://worker.example/storage/upload', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			data: 'hello storage',
			contentType: 'text/plain',
			resource: 'docsContext',
			gate: 'docUploads',
			tags: [{ name: 'CE-SessionId', value: '0xabc' }],
		}),
	});

	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: uploadRequest,
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: { 'Access-Control-Allow-Origin': 'https://app.example' },
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
		},
	});

	const uploadBody = await readJson(uploadResponse);
	assert.equal(uploadBody.id, CF_ID);
	assert.deepEqual(uploadBody.storageRef, {
		backend: 'cloudflare',
		id: CF_ID,
		uri: `/storage/read?id=${CF_ID}`,
		contentType: 'text/plain',
		gate: 'docUploads',
		resource: 'docsContext',
		createdAt: '2026-01-02T03:04:05.000Z',
	});
	assert.doesNotMatch(JSON.stringify(uploadBody), /account|bucket|token|secret|r2:\/\//i);

	const readResponse = await storageRoute({
		path: '/storage/read',
		method: 'GET',
		request: new Request(`https://worker.example/storage/read?id=${CF_ID}`),
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: { json },
	});
	assert.equal(readResponse.headers.get('X-CE-Storage-Ref'), CF_ID);
	assert.equal(readResponse.headers.get('Content-Type'), 'text/plain');
	assert.equal(await readResponse.text(), 'hello storage');
});

test('storageRoute treats docLibrary provider cloudflare as a worker storage backend', async () => {
	const r2 = createMockR2();
	const kv = createMockKv();
	const env = { CE_STORAGE_R2: r2, CE_STORAGE_INDEX_KV: kv };
	const config = {
		docLibrary: { provider: 'cloudflare' },
		__registry: CLOUDFLARE_WORKER_GATE_CONFIG.__registry,
	};
	const uploadRequest = new Request('https://worker.example/storage/upload', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			data: 'doc-library provider storage',
			contentType: 'text/plain',
			resource: 'docsContext',
		}),
	});

	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: uploadRequest,
		env,
		config,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
		},
	});

	assert.equal(uploadResponse.status, 200);
	const uploadBody = await readJson(uploadResponse);
	assert.equal(uploadBody.storageRef.backend, 'cloudflare');

	const listResponse = await storageRoute({
		path: '/storage/list',
		method: 'GET',
		request: new Request('https://worker.example/storage/list?resource=docsContext'),
		env,
		config,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: { json },
	});

	const listBody = await readJson(listResponse);
	assert.equal(listResponse.status, 200);
	assert.equal(listBody.items.length, 1);
	assert.equal(listBody.items[0].storageRef.id, CF_ID);
});

test('storageRoute accepts Cloudflare document tags that look like ordinary filenames', async () => {
	const r2 = createMockR2();
	const kv = createMockKv();
	const env = { CE_STORAGE_R2: r2, CE_STORAGE_INDEX_KV: kv };
	const uploadRequest = new Request('https://worker.example/storage/upload', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			data: 'document bytes',
			contentType: 'text/plain',
			resource: 'docsContext',
			tags: [{ name: 'CE-DocName', value: 'secret.txt' }],
		}),
	});

	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: uploadRequest,
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
		},
	});

	const body = await readJson(uploadResponse);
	assert.equal(uploadResponse.status, 200);
	assert.equal(body.storageRef.backend, 'cloudflare');
	assert.doesNotMatch(JSON.stringify(body), /account|bucket|token|secret|r2:\/\//i);
});

test('storageRoute attests on-chain storage gates against the configured registry chain', async () => {
	const r2 = createMockR2();
	const kv = createMockKv();
	const gateReads = [];
	const config = {
		registryAddress: '0x0000000000000000000000000000000000000001',
		registryChainId: 84532,
		rpcUrl: 'https://registry.example',
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { mode: 'worker_sbt_gate' },
		},
	};

	const response = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'on-chain-gated', contentType: 'text/plain', resource: 'docsContext' }),
		}),
		env: { CE_STORAGE_R2: r2, CE_STORAGE_INDEX_KV: kv },
		config,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
			resolveRegistryRpcUrls: () => ['https://registry.example'],
			toRegistrySessionSlug: (value) => value,
			readResourceGateOnChain: async (value) => {
				gateReads.push(value);
				return {
					ok: true,
					gate: { sbtAddresses: [], chainId: 84532, mode: 0 },
					rpcUrl: 'https://registry.example',
					errors: [],
				};
			},
		},
	});

	assert.equal(response.status, 200);
	assert.equal(gateReads.length, 1);
	assert.equal(gateReads[0].expectedChainId, 84532);
	assert.ok(gateReads[0].chainAttestationCache instanceof Map);
	assert.deepEqual(
		{
			registryAddress: gateReads[0].registryAddress,
			registryRpcUrls: gateReads[0].registryRpcUrls,
			registrySlug: gateReads[0].registrySlug,
			resourceKey: gateReads[0].resourceKey,
		},
		{
			registryAddress: config.registryAddress,
			registryRpcUrls: ['https://registry.example'],
			registrySlug: 'session-a',
			resourceKey: 'docUploads',
		},
	);
});

test('storageRoute denies Cloudflare worker_sbt_gate reads when SBT gate check fails', async () => {
	const r2 = createMockR2();
	const kv = createMockKv();
	const env = { CE_STORAGE_R2: r2, CE_STORAGE_INDEX_KV: kv };
	const gatedConfig = {
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { mode: 'worker_sbt_gate' },
		},
		__registry: {
			gatesByResource: {
				docUploads: {
					sbtAddresses: ['0x00000000000000000000000000000000000000aa'],
					chainId: 84532,
					mode: 'all',
				},
			},
		},
	};

	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'gated', contentType: 'text/plain', resource: 'docsContext' }),
		}),
		env,
		config: gatedConfig,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
			resolveRpcUrlListForGate: () => ['https://rpc.example'],
			checkSbtGate: async () => true,
		},
	});
	const uploadBody = await readJson(uploadResponse);

	const readResponse = await storageRoute({
		path: '/storage/read',
		method: 'GET',
		request: new Request(`https://worker.example/storage/read?id=${uploadBody.storageRef.id}`),
		env,
		config: gatedConfig,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			resolveRpcUrlListForGate: () => ['https://rpc.example'],
			checkSbtGate: async () => false,
		},
	});
	const denied = await readJson(readResponse);
	assert.equal(readResponse.status, 403);
	assert.equal(denied.error, 'Access denied: Cloudflare worker SBT gate failed.');
});

test('storageRoute consumes the session-secret RPC for worker-canonical SBT gates without adding it to public config', async () => {
	const r2 = createMockR2();
	const kv = createMockKv();
	const env = { CE_STORAGE_R2: r2, CE_STORAGE_INDEX_KV: kv };
	const secretRpcUrl = 'https://private-rpc.example.test/eth';
	const config = {
		networkChainId: 31337,
		sessionModeProfile: { authority: { mode: 'worker_canonical' } },
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { mode: 'worker_sbt_gate' },
		},
		__registry: {
			gatesByResource: {
				docUploads: {
					sbtAddresses: ['0x00000000000000000000000000000000000000aa'],
					chainId: 31337,
					mode: 'all',
				},
			},
		},
	};
	const checkedRpcUrls = [];

	const response = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'gated', contentType: 'text/plain', resource: 'docsContext' }),
		}),
		env,
		config,
		slug: 'session-a',
		uploaderAddress: '0x0000000000000000000000000000000000000abc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
			getSessionSecrets: async (receivedEnv, receivedSlug) => {
				assert.equal(receivedEnv, env);
				assert.equal(receivedSlug, 'session-a');
				return { customRpcUrl: secretRpcUrl };
			},
			resolveRpcUrlListForGate: (runtimeConfig, gateChainId) =>
				resolveRpcUrlListForGate({
					config: runtimeConfig,
					gateChainId,
				}),
			checkSbtGate: async ({ rpcUrl }) => {
				checkedRpcUrls.push(rpcUrl);
				return true;
			},
		},
	});

	assert.equal(response.status, 200);
	assert.deepEqual(checkedRpcUrls, [secretRpcUrl]);
	assert.equal(JSON.stringify(config).includes(secretRpcUrl), false);
});

for (const accessKind of ['registry gate', 'explicit condition']) {
  for (const action of ['wrap', 'unwrap']) {
    test(`field-key ${action} shares secret-only RPC authorization with storage list/read: ${accessKind}`, async () => {
      const env = {
        CE_STORAGE_R2: createMockR2(), CE_STORAGE_INDEX_KV: createMockKv(),
        CE_STORAGE_ENVELOPE_KEK: 'nonsecret-test-key-material', CE_STORAGE_AUDIT_KV: createMockKv(),
      };
      const principal = `0x${'11'.repeat(20)}`;
      const sbtAddress = `0x${'aa'.repeat(20)}`;
      const secretRpcUrl = 'https://private-rpc.example.test/eth';
      const gate = { sbtAddresses: [sbtAddress], chainId: 31337, mode: 'all' };
      const config = {
        sessionId: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', networkChainId: 31337,
        sessionModeProfile: { authority: { mode: 'worker_canonical' }, storage: { backend: 'cloudflare' }, encryption: { mode: 'none' } },
        responseFieldEncryption: { version: 1, mode: 'optional' },
        storageProfile: { backend: 'cloudflare', payloadAccessControl: {
          encryption: 'none',
          ...(accessKind === 'registry gate' ? { gate: 'sbt_gate' } : {
            gate: 'none', accessConditions: { match: 'all', conditions: [{ kind: 'sbt_onchain', contract: sbtAddress, chainId: 31337 }] },
          }),
        } },
        __registry: { gatesByResource: { docUploads: gate, questionResponses: gate } },
      };
      let secretReads = 0;
      const gateChecks = [];
      const deps = {
        json, randomBytes: fixedRandomBytes,
        getSessionSecrets: async (receivedEnv, receivedSlug) => {
          assert.equal(receivedEnv, env);
          assert.equal(receivedSlug, 'session-a');
          secretReads += 1;
          return { customRpcUrl: secretRpcUrl };
        },
        resolveRpcUrlListForGate: (runtimeConfig, gateChainId) => resolveRpcUrlListForGate({ config: runtimeConfig, gateChainId }),
        checkSbtGate: async (args) => {
          gateChecks.push(args);
          assert.equal(args.rpcUrl, secretRpcUrl);
          assert.equal(args.rpcUrlIsPrivate, true);
          assert.ok(args.chainAttestationCache instanceof Map);
          return true;
        },
      };
      const call = (path, body, routeDeps = deps) => storageRoute({
        path, method: body ? 'POST' : 'GET',
        request: new Request(`https://worker.example${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
        env, config, slug: 'session-a', uploaderAddress: principal, authScopes: { storage: true }, baseHeaders: {}, deps: routeDeps,
      });
      const uploaded = await call('/storage/upload', { data: 'gated content', contentType: 'text/plain', resource: 'docsContext' });
      assert.equal(uploaded.status, 200, await uploaded.clone().text());
      const id = (await uploaded.json()).storageRef.id;
      const listed = await call('/storage/list', { resource: 'docsContext' });
      assert.equal(listed.status, 200);
      assert.equal((await listed.json()).items.length, 1);
      const read = await call('/storage/read', { id });
      assert.equal(read.status, 200);
      assert.equal(await read.text(), 'gated content');
      const context = `0x${'bb'.repeat(32)}`;
      const keyBytes = new Uint8Array(32).fill(19);
      const key = Buffer.from(keyBytes).toString('base64url');
      const policy = { sessionSlug: 'session-a', sessionId: config.sessionId, owner: principal, audience: 'session', context };
      const recipient = { type: 'worker-response-field-v1', policy, wrapped: await wrapResponseFieldKey({ env, keyBytes, policy, deps }) };
      const body = action === 'wrap' ? { key, audience: 'session', context } : { recipient, context };
      const priorReads = secretReads;
      const priorChecks = gateChecks.length;
      const response = await call(`/storage/response-field-key/${action}`, body);
      assert.equal(response.status, 200, await response.clone().text());
      assert.equal(secretReads, priorReads + 1);
      assert.equal(gateChecks.length, priorChecks + 1);
      const result = await response.json();
      if (action === 'unwrap') assert.equal(result.key, key);
      else assert.equal(result.recipient.policy.audience, 'session');
      assert.equal(JSON.stringify(config).includes(secretRpcUrl), false);
      assert.equal(JSON.stringify(result).includes(secretRpcUrl), false);

      const secretFailure = await call(`/storage/response-field-key/${action}`, body, {
        ...deps, getSessionSecrets: async () => { throw new Error('secret store unavailable'); },
      });
      // An explicit condition counts a secret it can't read as an outage, so try again; the registry gate refuses.
      assert.equal(secretFailure.status, accessKind === 'explicit condition' ? 503 : 403);
      assert.equal(gateChecks.length, priorChecks + 1, 'secret failure must prevent any SBT read');
      assert.equal((await secretFailure.text()).includes(key), false);
      const denied = await call(`/storage/response-field-key/${action}`, body, { ...deps, checkSbtGate: async () => false });
      assert.equal(denied.status, 403, 'membership is checked on every wrap and release');
      assert.equal((await denied.text()).includes(key), false);
    });
  }
}

test('storageRoute fails closed when an SBT gate cannot load worker-canonical RPC secrets', async () => {
	const r2 = createMockR2();
	const kv = createMockKv();
	const env = { CE_STORAGE_R2: r2, CE_STORAGE_INDEX_KV: kv };
	const config = {
		networkChainId: 31337,
		sessionModeProfile: { authority: { mode: 'worker_canonical' } },
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { mode: 'worker_sbt_gate' },
		},
		__registry: {
			gatesByResource: {
				docUploads: {
					sbtAddresses: ['0x00000000000000000000000000000000000000aa'],
					chainId: 31337,
					mode: 'all',
				},
			},
		},
	};
	let gateChecks = 0;

	const response = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'gated', contentType: 'text/plain', resource: 'docsContext' }),
		}),
		env,
		config,
		slug: 'session-a',
		uploaderAddress: '0x0000000000000000000000000000000000000abc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			getSessionSecrets: async () => {
				throw new Error('secret store unavailable');
			},
			resolveRpcUrlListForGate: () => ['https://public-rpc.example.test'],
			checkSbtGate: async () => {
				gateChecks += 1;
				return true;
			},
		},
	});

	assert.equal(response.status, 403);
	assert.equal((await readJson(response)).reason, 'sbt_rpc_secret_unavailable');
	assert.equal(gateChecks, 0);
});

test('storageRoute rejects a private session RPC on the wrong chain before any SBT contract read', async () => {
	const r2 = createMockR2();
	const kv = createMockKv();
	const env = { CE_STORAGE_R2: r2, CE_STORAGE_INDEX_KV: kv };
	const secretRpcUrl = 'https://TENANT_SECRET.rpc.example/v2/ALCHEMY_SECRET';
	const config = {
		networkChainId: 31337,
		sessionModeProfile: { authority: { mode: 'worker_canonical' } },
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { mode: 'worker_sbt_gate' },
		},
		__registry: {
			gatesByResource: {
				docUploads: {
					sbtAddresses: ['0x00000000000000000000000000000000000000aa'],
					chainId: 31337,
					mode: 'all',
				},
			},
		},
	};
	const logs = [];
	const rpcCalls = [];
	let contractCalls = 0;
	const { checkSbtGate } = createEthersInterfaceProviderGateHelpersWithWorkerDeps({
		deps: {
			getEthersInterfaceCtor: () => class InterfaceStub {},
			isAddress: (value) => /^0x[0-9a-fA-F]{40}$/.test(String(value).trim()),
			callContractFunction: async () => {
				contractCalls += 1;
				return [1n];
			},
			rpcRequest: async (value) => {
				rpcCalls.push(value);
				return '0x14a34';
			},
			toChainId: (value) => {
				if (typeof value === 'string' && value.startsWith('0x')) return parseInt(value, 16) || 0;
				return Number(value) || 0;
			},
			maskRpcUrl: (value) => new URL(value).origin,
			log: (...args) => logs.push(args),
		},
		constants: { erc721Abi: ['erc721'] },
	});

	const response = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'gated', contentType: 'text/plain', resource: 'docsContext' }),
		}),
		env,
		config,
		slug: 'session-a',
		uploaderAddress: '0x0000000000000000000000000000000000000abc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			getSessionSecrets: async () => ({ customRpcUrl: secretRpcUrl }),
			resolveRpcUrlListForGate: (runtimeConfig, gateChainId) =>
				resolveRpcUrlListForGate({
					config: runtimeConfig,
					gateChainId,
				}),
			checkSbtGate,
		},
	});

	assert.equal(response.status, 403);
	assert.equal(contractCalls, 0);
	assert.deepEqual(rpcCalls, [
		{
			rpcUrl: secretRpcUrl,
			method: 'eth_chainId',
			params: [],
		},
	]);
	assert.deepEqual(logs, [
		[
			'[gating] sbt rpc chain attestation failed',
			{
				rpcUrl: PRIVATE_SESSION_RPC_LABEL,
				expectedChainId: 31337,
				actualChainId: 84532,
				reason: 'rpc-chain-mismatch',
				status: null,
				code: null,
			},
		],
	]);
	assert.equal(JSON.stringify(logs).includes('TENANT_SECRET'), false);
	assert.equal(JSON.stringify(logs).includes('ALCHEMY_SECRET'), false);
});

test('storageRoute carries the session-secret RPC through explicit access conditions and upload policies', async () => {
	const r2 = createMockR2();
	const kv = createMockKv();
	const env = { CE_STORAGE_R2: r2, CE_STORAGE_INDEX_KV: kv };
	const secretRpcUrl = 'https://private-rpc.example.test/eth';
	const sbtAddress = '0x00000000000000000000000000000000000000aa';
	const config = {
		networkChainId: 31337,
		sessionModeProfile: { authority: { mode: 'worker_canonical' } },
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: {
				gate: 'none',
				encryption: 'none',
				accessConditions: {
					match: 'all',
					conditions: [
						{
							kind: 'sbt_onchain',
							chainId: 31337,
							contract: sbtAddress,
							anyOrAll: 'any',
						},
					],
				},
			},
		},
	};
	const checkedRpcUrls = [];
	let secretReads = 0;
	const deps = {
		json,
		randomBytes: fixedRandomBytes,
		now: () => Date.parse('2026-01-02T03:04:05.000Z'),
		getSessionSecrets: async () => {
			secretReads += 1;
			return { customRpcUrl: secretRpcUrl };
		},
		resolveRpcUrlListForGate: (runtimeConfig, gateChainId) =>
			resolveRpcUrlListForGate({
				config: runtimeConfig,
				gateChainId,
			}),
		checkSbtGate: async ({ rpcUrl }) => {
			checkedRpcUrls.push(rpcUrl);
			return true;
		},
	};

	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: 'doubly gated',
				contentType: 'text/plain',
				resource: 'docsContext',
				uploadPolicy: {
					mode: 'sbt_allowlist',
					contract: sbtAddress,
					chainId: 31337,
					anyOrAll: 'any',
				},
			}),
		}),
		env,
		config,
		slug: 'session-a',
		uploaderAddress: '0x0000000000000000000000000000000000000abc',
		authScopes: {},
		baseHeaders: {},
		deps,
	});
	const uploadBody = await readJson(uploadResponse);

	assert.equal(uploadResponse.status, 200);
	assert.deepEqual(checkedRpcUrls, [secretRpcUrl, secretRpcUrl]);
	assert.equal(secretReads, 1);

	const readResponse = await storageRoute({
		path: '/storage/read',
		method: 'GET',
		request: new Request(`https://worker.example/storage/read?id=${uploadBody.storageRef.id}`),
		env,
		config,
		slug: 'session-a',
		uploaderAddress: '0x0000000000000000000000000000000000000abc',
		authScopes: {},
		baseHeaders: {},
		deps,
	});

	assert.equal(readResponse.status, 200);
	assert.deepEqual(checkedRpcUrls, [secretRpcUrl, secretRpcUrl, secretRpcUrl]);
	assert.equal(secretReads, 2);
});

test('storageRoute rejects non-canonical chain ids on direct gates, access conditions, and upload policies', async () => {
	const invalidChainIds = ['3.1337e4', '31337.0', '-31337', '0x7a69junk', '9007199254740993'];
	const sbtAddress = '0x00000000000000000000000000000000000000aa';
	let rpcResolutionCalls = 0;
	let gateCheckCalls = 0;
	const deps = {
		json,
		randomBytes: fixedRandomBytes,
		resolveRpcUrlListForGate: () => {
			rpcResolutionCalls += 1;
			return ['https://rpc.example'];
		},
		checkSbtGate: async () => {
			gateCheckCalls += 1;
			return true;
		},
	};
	const runUpload = ({ config, body }) =>
		storageRoute({
			path: '/storage/upload',
			method: 'POST',
			request: new Request('https://worker.example/storage/upload', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ data: 'strict chain id', ...body }),
			}),
			env: { CE_STORAGE_R2: createMockR2(), CE_STORAGE_INDEX_KV: createMockKv() },
			config,
			slug: 'session-a',
			uploaderAddress: '0x0000000000000000000000000000000000000abc',
			authScopes: {},
			baseHeaders: {},
			deps,
		});

	for (const chainId of invalidChainIds) {
		const directResponse = await runUpload({
			config: {
				registryChainId: 31337,
				storageProfile: {
					backend: 'cloudflare',
					payloadAccessControl: { mode: 'worker_sbt_gate' },
				},
				__registry: {
					gatesByResource: {
						docUploads: { sbtAddresses: [sbtAddress], chainId, mode: 'any' },
					},
				},
			},
			body: { resource: 'docsContext' },
		});
		assert.equal(directResponse.status, 403, `direct gate: ${chainId}`);
		assert.equal((await readJson(directResponse)).reason, 'invalid_sbt_gate_chain');

		const conditionResponse = await runUpload({
			config: {
				registryChainId: 31337,
				storageProfile: {
					backend: 'cloudflare',
					payloadAccessControl: { gate: 'none', encryption: 'none' },
				},
			},
			body: {
				accessConditions: {
					match: 'all',
					conditions: [{ kind: 'sbt_onchain', chainId, contract: sbtAddress }],
				},
			},
		});
		assert.equal(conditionResponse.status, 400, `access condition: ${chainId}`);
		assert.match((await readJson(conditionResponse)).error, /accessConditions.chainId/);

		const policyResponse = await runUpload({
			config: {
				registryChainId: 31337,
				storageProfile: {
					backend: 'cloudflare',
					payloadAccessControl: { gate: 'none', encryption: 'none' },
				},
			},
			body: {
				uploadPolicy: {
					mode: 'sbt_allowlist',
					chainId,
					contract: sbtAddress,
				},
			},
		});
		assert.equal(policyResponse.status, 400, `upload policy: ${chainId}`);
		assert.equal((await readJson(policyResponse)).reason, 'invalid_sbt_upload_policy_chain');
	}

	assert.equal(rpcResolutionCalls, 0);
	assert.equal(gateCheckCalls, 0);
});

test('storageRoute allows public_read Cloudflare reads and lists without requester auth', async () => {
	const r2 = createMockR2();
	const kv = createMockKv();
	const env = { CE_STORAGE_R2: r2, CE_STORAGE_INDEX_KV: kv };
	const publicConfig = {
		networkChainId: 31337,
		sessionModeProfile: { authority: { mode: 'worker_canonical' } },
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { mode: 'public_read' },
		},
	};

	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'public question', contentType: 'text/plain', resource: 'docsContext' }),
		}),
		env,
		config: publicConfig,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
		},
	});
	const uploadBody = await readJson(uploadResponse);
	let secretReads = 0;
	const publicReadDeps = {
		json,
		getSessionSecrets: async () => {
			secretReads += 1;
			throw new Error('public reads must not depend on the secret store');
		},
	};

	const readResponse = await storageRoute({
		path: '/storage/read',
		method: 'GET',
		request: new Request(`https://worker.example/storage/read?id=${uploadBody.storageRef.id}`),
		env,
		config: publicConfig,
		slug: 'session-a',
		uploaderAddress: '',
		baseHeaders: {},
		deps: publicReadDeps,
	});
	assert.equal(readResponse.status, 200);
	assert.equal(readResponse.headers.get('X-CE-Payload-Access-Mode'), 'public_read');
	assert.equal(await readResponse.text(), 'public question');

	const listResponse = await storageRoute({
		path: '/storage/list',
		method: 'GET',
		request: new Request('https://worker.example/storage/list?resource=docsContext'),
		env,
		config: publicConfig,
		slug: 'session-a',
		uploaderAddress: '',
		baseHeaders: {},
		deps: publicReadDeps,
	});
	const listed = await readJson(listResponse);
	assert.equal(listResponse.status, 200);
	assert.equal(listed.items.length, 1);
	assert.equal(listed.items[0].metadata.payloadAccessMode, 'public_read');
	assert.equal(secretReads, 0);
});

test('storageRoute enforces worker group gates and group upload allowlists', async () => {
	const kv = createMockKv();
	const env = { CE_STORAGE_INDEX_KV: kv };
	const adminPrincipal = { kind: 'evm_address', address: '0x0000000000000000000000000000000000000abc' };
	const memberAddress = '0x0000000000000000000000000000000000000def';
	const outsiderAddress = '0x0000000000000000000000000000000000000bad';
	const groupMembershipDeps = {
		isWorkerGroupMember: readWorkerGroupMembershipProjection,
	};
	await createWorkerGroup({
		env,
		slug: 'session-a',
		sessionId: WORKER_GROUP_SESSION_ID,
		input: { groupId: 'reviewers', label: 'Reviewers', joinMode: 'admin_add' },
		actorPrincipal: adminPrincipal,
	});
	await addWorkerGroupMember({
		env,
		slug: 'session-a',
		sessionId: WORKER_GROUP_SESSION_ID,
		groupId: 'reviewers',
		principal: { kind: 'evm_address', address: memberAddress },
		actorPrincipal: adminPrincipal,
	});

	const groupGateConfig = {
		sessionId: WORKER_GROUP_SESSION_ID,
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { gate: 'group_gate', encryption: 'none', groupIds: ['reviewers'] },
		},
	};
	const deniedUpload = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'group payload', resource: 'docsContext', groupIds: ['reviewers'] }),
		}),
		env,
		config: groupGateConfig,
		slug: 'session-a',
		uploaderAddress: outsiderAddress,
		authScopes: {},
		baseHeaders: {},
		deps: { json, randomBytes: fixedRandomBytes, ...groupMembershipDeps },
	});
	assert.equal(deniedUpload.status, 403);
	assert.equal((await readJson(deniedUpload)).reason, 'worker_group_membership_denied');

	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'group payload', resource: 'docsContext', groupIds: ['reviewers'] }),
		}),
		env,
		config: groupGateConfig,
		slug: 'session-a',
		uploaderAddress: memberAddress,
		authScopes: {},
		baseHeaders: {},
		deps: { json, randomBytes: fixedRandomBytes, ...groupMembershipDeps },
	});
	assert.equal(uploadResponse.status, 200);
	const uploaded = await readJson(uploadResponse);
	const metadata = await readStorageIndexMetadata(kv, 'session-a', 'docsContext', uploaded.storageRef.id);
	assert.deepEqual(metadata.payloadAccessControl, {
		gate: 'group_gate',
		encryption: 'none',
		groupIds: ['reviewers'],
	});

	const deniedRead = await storageRoute({
		path: '/storage/read',
		method: 'GET',
		request: new Request(`https://worker.example/storage/read?id=${uploaded.storageRef.id}`),
		env,
		config: groupGateConfig,
		slug: 'session-a',
		uploaderAddress: outsiderAddress,
		authScopes: {},
		baseHeaders: {},
		deps: { json, ...groupMembershipDeps },
	});
	assert.equal(deniedRead.status, 403);
	const allowedRead = await storageRoute({
		path: '/storage/read',
		method: 'GET',
		request: new Request(`https://worker.example/storage/read?id=${uploaded.storageRef.id}`),
		env,
		config: groupGateConfig,
		slug: 'session-a',
		uploaderAddress: memberAddress,
		authScopes: {},
		baseHeaders: {},
		deps: { json, ...groupMembershipDeps },
	});
	assert.equal(allowedRead.status, 200);
	assert.equal(await allowedRead.text(), 'group payload');

	const publicConfig = {
		sessionId: WORKER_GROUP_SESSION_ID,
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { gate: 'none', encryption: 'none' },
		},
	};
	const deniedPolicyUpload = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: 'policy payload',
				uploadPolicy: { mode: 'group_allowlist', groupIds: ['reviewers'] },
			}),
		}),
		env,
		config: publicConfig,
		slug: 'session-a',
		uploaderAddress: outsiderAddress,
		authScopes: {},
		baseHeaders: {},
		deps: { json, randomBytes: fixedRandomBytes, ...groupMembershipDeps },
	});
	assert.equal(deniedPolicyUpload.status, 403);
	const allowedPolicyUpload = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: 'policy payload',
				uploadPolicy: { mode: 'group_allowlist', groupIds: ['reviewers'] },
			}),
		}),
		env,
		config: publicConfig,
		slug: 'session-a',
		uploaderAddress: memberAddress,
		authScopes: {},
		baseHeaders: {},
		deps: { json, randomBytes: createSequenceRandomBytes(33), ...groupMembershipDeps },
	});
	assert.equal(allowedPolicyUpload.status, 200);
	const policyBody = await readJson(allowedPolicyUpload);
	const policyMetadata = await readStorageIndexMetadata(kv, 'session-a', 'docsContext', policyBody.storageRef.id);
	assert.deepEqual(policyMetadata.groupIds, ['reviewers']);
	assert.equal(policyMetadata.uploadPolicy.mode, 'group_allowlist');

	let sbtPolicyChecked = false;
	const deniedSbtPolicyUpload = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: 'sbt policy payload',
				uploadPolicy: {
					mode: 'sbt_allowlist',
					contract: '0x00000000000000000000000000000000000000aa',
					chainId: 11155420,
					anyOrAll: 'any',
				},
			}),
		}),
		env,
		config: publicConfig,
		slug: 'session-a',
		uploaderAddress: memberAddress,
		authScopes: {},
		baseHeaders: {},
		deps: {
			json,
			randomBytes: createSequenceRandomBytes(65),
			resolveRpcUrlListForGate: () => ['https://rpc.example'],
			...groupMembershipDeps,
			checkSbtGate: async ({ sbtAddresses, chainId, mode }) => {
				sbtPolicyChecked = true;
				assert.deepEqual(sbtAddresses, ['0x00000000000000000000000000000000000000aa']);
				assert.equal(chainId, 11155420);
				assert.equal(mode, 'any');
				return false;
			},
		},
	});
	assert.equal(deniedSbtPolicyUpload.status, 403);
	assert.equal((await readJson(deniedSbtPolicyUpload)).reason, 'sbt_upload_policy_denied');
	assert.equal(sbtPolicyChecked, true);

	const allowedSbtPolicyUpload = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: 'sbt policy payload',
				uploadPolicy: {
					mode: 'sbt_allowlist',
					contract: '0x00000000000000000000000000000000000000aa',
					chainId: 11155420,
					anyOrAll: 'any',
				},
			}),
		}),
		env,
		config: publicConfig,
		slug: 'session-a',
		uploaderAddress: memberAddress,
		authScopes: {},
		baseHeaders: {},
		deps: {
			json,
			randomBytes: createSequenceRandomBytes(97),
			resolveRpcUrlListForGate: () => ['https://rpc.example'],
			...groupMembershipDeps,
			checkSbtGate: async () => true,
		},
	});
	assert.equal(allowedSbtPolicyUpload.status, 200);
});

test('a payload group narrows a group-gated session instead of adding to it', async () => {
	const kv = createMockKv();
	const env = { CE_STORAGE_INDEX_KV: kv };
	const adminPrincipal = { kind: 'evm_address', address: '0x0000000000000000000000000000000000000abc' };
	const reviewerAddress = '0x0000000000000000000000000000000000000def';
	const memberAddress = '0x0000000000000000000000000000000000000111';
	for (const groupId of ['members', 'reviewers']) {
		await createWorkerGroup({
			env,
			slug: 'session-a',
			sessionId: WORKER_GROUP_SESSION_ID,
			input: { groupId, label: groupId, joinMode: 'admin_add' },
			actorPrincipal: adminPrincipal,
		});
	}
	for (const [groupId, address] of [['members', reviewerAddress], ['reviewers', reviewerAddress], ['members', memberAddress]]) {
		await addWorkerGroupMember({
			env,
			slug: 'session-a',
			sessionId: WORKER_GROUP_SESSION_ID,
			groupId,
			principal: { kind: 'evm_address', address },
			actorPrincipal: adminPrincipal,
		});
	}
	const config = {
		sessionId: WORKER_GROUP_SESSION_ID,
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { gate: 'group_gate', encryption: 'none', groupIds: ['members'] },
		},
	};
	const call = (path, request, address, extraDeps = {}) => storageRoute({
		path,
		method: request.method,
		request,
		env,
		config,
		slug: 'session-a',
		uploaderAddress: address,
		authScopes: {},
		baseHeaders: {},
		deps: { json, isWorkerGroupMember: readWorkerGroupMembershipProjection, ...extraDeps },
	});
	const upload = async (body, randomBytes) => readJson(await call('/storage/upload', new Request('https://worker.example/storage/upload', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ resource: 'docsContext', ...body }),
	}), reviewerAddress, { randomBytes }));
	const read = (id, address) => call('/storage/read', new Request(`https://worker.example/storage/read?id=${id}`), address);
	const listIds = async (address) => (await readJson(await call(
		'/storage/list',
		new Request('https://worker.example/storage/list?resource=docsContext'),
		address,
	))).items.map((item) => item.storageRef.id);

	const narrow = (await upload({ data: 'reviewers only', groupIds: ['reviewers'] }, fixedRandomBytes)).storageRef.id;
	const whole = (await upload({ data: 'whole session' }, createSequenceRandomBytes(33))).storageRef.id;

	assert.equal((await read(narrow, memberAddress)).status, 403);
	assert.deepEqual(await listIds(memberAddress), [whole]);
	const allowed = await read(narrow, reviewerAddress);
	assert.equal(allowed.status, 200);
	assert.equal(await allowed.text(), 'reviewers only');
	assert.deepEqual((await listIds(reviewerAddress)).sort(), [narrow, whole].sort());
	// A row without its own groups keeps the session's, so it still reads as published to everyone.
	assert.deepEqual((await readStorageIndexMetadata(kv, 'session-a', 'docsContext', narrow)).groupIds, ['reviewers']);
	assert.deepEqual((await readStorageIndexMetadata(kv, 'session-a', 'docsContext', whole)).groupIds, ['members']);
});

test('storageRoute scaffold rejects plaintext Cloudflare lit_encrypted uploads', async () => {
	const r2 = createMockR2();
	const env = { CE_STORAGE_R2: r2, CE_STORAGE_INDEX_KV: createMockKv() };
	const litConfig = {
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { mode: 'lit_encrypted' },
		},
	};

	const plaintextResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'plain', contentType: 'text/plain', resource: 'docsContext' }),
		}),
		env,
		config: litConfig,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: { json },
	});
	assert.equal(plaintextResponse.status, 400);
	assert.match((await readJson(plaintextResponse)).error, /payloadEncrypted=true/);

	const encryptedResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: '{"ciphertext":"encrypted"}',
				contentType: 'application/json',
				resource: 'responses',
				payloadEncrypted: true,
			}),
		}),
		env,
		config: litConfig,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
		},
	});
	const encryptedBody = await readJson(encryptedResponse);
	assert.equal(encryptedResponse.status, 200);
	assert.equal(encryptedBody.storageRef.backend, 'cloudflare');
	assert.equal(encryptedBody.storageRef.encrypted, true);
});

test('storageRoute accepts v2 public-read payload access while preserving legacy metadata strings', async () => {
	const r2 = createMockR2();
	const kv = createMockKv();
	const env = { CE_STORAGE_R2: r2, CE_STORAGE_INDEX_KV: kv };
	const publicV2Config = {
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { gate: 'none', encryption: 'none' },
		},
	};

	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data: 'public v2', contentType: 'text/plain', resource: 'docsContext' }),
		}),
		env,
		config: publicV2Config,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
		},
	});
	const uploadBody = await readJson(uploadResponse);
	assert.equal(uploadResponse.status, 200);

	const readResponse = await storageRoute({
		path: '/storage/read',
		method: 'GET',
		request: new Request(`https://worker.example/storage/read?id=${uploadBody.storageRef.id}`),
		env,
		config: publicV2Config,
		slug: 'session-a',
		uploaderAddress: '',
		baseHeaders: {},
		deps: { json },
	});
	assert.equal(readResponse.status, 200);
	assert.equal(readResponse.headers.get('X-CE-Payload-Access-Mode'), 'public_read');
	assert.equal(await readResponse.text(), 'public v2');

	const listResponse = await storageRoute({
		path: '/storage/list',
		method: 'GET',
		request: new Request('https://worker.example/storage/list?resource=docsContext'),
		env,
		config: publicV2Config,
		slug: 'session-a',
		uploaderAddress: '',
		baseHeaders: {},
		deps: { json },
	});
	const listed = await readJson(listResponse);
	assert.deepEqual(listed.items[0].metadata.payloadAccessControl, { gate: 'none', encryption: 'none' });
	assert.equal(listed.items[0].metadata.payloadAccessMode, 'public_read');
});

test('storageRoute read-normalizes legacy payloadAccessMode metadata rows into v2 list metadata', async () => {
	const kv = createMockKv();
	const env = { CE_STORAGE_INDEX_KV: kv };
	await kv.put(
		`ce-storage:session-a:questions:${CF_ID}`,
		JSON.stringify({
			id: CF_ID,
			backend: 'cloudflare',
			resource: 'questions',
			contentType: 'text/plain',
			encrypted: false,
			payloadAccessMode: 'worker_sbt_gate',
			createdAt: '2026-01-02T03:04:05.000Z',
		}),
	);

	const listResponse = await storageRoute({
		path: '/storage/list',
		method: 'GET',
		request: new Request('https://worker.example/storage/list?resource=questions'),
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: { json },
	});
	const listed = await readJson(listResponse);
	assert.equal(listResponse.status, 200);
	assert.deepEqual(listed.items[0].metadata.payloadAccessControl, { gate: 'sbt_gate', encryption: 'none' });
	assert.equal(listed.items[0].metadata.payloadAccessMode, 'worker_sbt_gate');
});

test('storageRoute filters Cloudflare list rows by per-item access conditions', async () => {
	const kv = createMockKv();
	const env = { CE_STORAGE_INDEX_KV: kv };
	const config = {
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { gate: 'none', encryption: 'none' },
		},
		adminAddress: '0x0000000000000000000000000000000000000abc',
	};
	await kv.put(
		`ce-storage:session-a:questions:public-row`,
		JSON.stringify({
			id: 'public-row',
			backend: 'cloudflare',
			resource: 'questions',
			contentType: 'text/plain',
			encrypted: false,
			tags: [{ name: 'visibility', value: 'public' }],
			payloadAccessControl: { gate: 'none', encryption: 'none' },
			createdAt: '2026-01-02T03:04:05.000Z',
		}),
	);
	await kv.put(
		`ce-storage:session-a:questions:admin-row`,
		JSON.stringify({
			id: 'admin-row',
			backend: 'cloudflare',
			resource: 'questions',
			contentType: 'text/plain',
			encrypted: false,
			tags: [{ name: 'visibility', value: 'admin-only' }],
			payloadAccessControl: { gate: 'none', encryption: 'none' },
			accessConditions: {
				match: 'all',
				conditions: [{ kind: 'worker_role', role: 'admin' }],
			},
			createdAt: '2026-01-02T03:04:06.000Z',
		}),
	);

	const listResponse = await storageRoute({
		path: '/storage/list',
		method: 'GET',
		request: new Request('https://worker.example/storage/list?resource=questions'),
		env,
		config,
		slug: 'session-a',
		uploaderAddress: '0x0000000000000000000000000000000000000bad',
		baseHeaders: {},
		deps: { json },
	});
	const listed = await readJson(listResponse);

	assert.equal(listResponse.status, 200);
	assert.deepEqual(
		listed.items.map((item) => item.storageRef.id),
		['public-row'],
	);
	assert.doesNotMatch(JSON.stringify(listed), /admin-row|admin-only/);
});

test('storageRoute returns bounded cursor pages and filters every page independently', async () => {
	const rows = new Map([
		[
			'ce-storage:session-a:questions:denied-first',
			JSON.stringify({
				id: 'denied-first',
				backend: 'cloudflare',
				resource: 'questions',
				payloadAccessControl: { gate: 'none', encryption: 'none' },
				accessConditions: {
					match: 'all',
					conditions: [{ kind: 'worker_role', role: 'admin' }],
				},
			}),
		],
		[
			'ce-storage:session-a:questions:allowed-second',
			JSON.stringify({
				id: 'allowed-second',
				backend: 'cloudflare',
				resource: 'questions',
				payloadAccessControl: { gate: 'none', encryption: 'none' },
			}),
		],
		[
			'ce-storage:session-a:questions:denied-second',
			JSON.stringify({
				id: 'denied-second',
				backend: 'cloudflare',
				resource: 'questions',
				payloadAccessControl: { gate: 'none', encryption: 'none' },
				accessConditions: {
					match: 'all',
					conditions: [{ kind: 'worker_role', role: 'admin' }],
				},
			}),
		],
	]);
	const listCalls = [];
	const index = {
		async list(options) {
			if (options.prefix.startsWith('ce-storage-hidden:')) return { keys: [], list_complete: true };
			listCalls.push(options);
			if (!options.cursor) {
				return {
					keys: [{ name: 'ce-storage:session-a:questions:denied-first' }],
					list_complete: false,
					cursor: 'page-two',
				};
			}
			return {
				keys: [{ name: 'ce-storage:session-a:questions:allowed-second' }, { name: 'ce-storage:session-a:questions:denied-second' }],
				list_complete: true,
			};
		},
		async get(key) {
			if (Array.isArray(key)) return new Map(key.map((name) => [name, rows.get(name) || null]));
			return rows.get(key) || null;
		},
	};
	const routeArgs = {
		path: '/storage/list',
		method: 'GET',
		env: { CE_STORAGE_INDEX_KV: index },
		config: {
			adminAddress: '0x0000000000000000000000000000000000000abc',
			storageProfile: {
				backend: 'cloudflare',
				payloadAccessControl: { gate: 'none', encryption: 'none' },
			},
		},
		slug: 'session-a',
		uploaderAddress: '0x0000000000000000000000000000000000000bad',
		baseHeaders: {},
		deps: { json },
	};

	const firstResponse = await storageRoute({
		...routeArgs,
		request: new Request('https://worker.example/storage/list?resource=questions&limit=1'),
	});
	const firstPage = await readJson(firstResponse);
	assert.equal(firstResponse.status, 200);
	assert.deepEqual(firstPage, { items: [], cursor: 'page-two', listComplete: false });

	const secondResponse = await storageRoute({
		...routeArgs,
		request: new Request('https://worker.example/storage/list?resource=questions&cursor=page-two&limit=9999'),
	});
	const secondPage = await readJson(secondResponse);
	assert.equal(secondResponse.status, 200);
	assert.deepEqual(
		secondPage.items.map((item) => item.storageRef.id),
		['allowed-second'],
	);
	assert.equal(secondPage.cursor, null);
	assert.equal(secondPage.listComplete, true);
	assert.doesNotMatch(JSON.stringify(secondPage), /denied-second/);
	assert.deepEqual(listCalls, [
		{ prefix: 'ce-storage:session-a:questions:', limit: 1 },
		{ prefix: 'ce-storage:session-a:questions:', cursor: 'page-two', limit: 100 },
	]);
});

test('storageRoute accepts POST list cursors and gives query paging values precedence', async () => {
	const listCalls = [];
	const index = {
		async list(options) {
			if (options.prefix.startsWith('ce-storage-hidden:')) return { keys: [], list_complete: true };
			listCalls.push(options);
			return { keys: [], list_complete: true };
		},
		async get() {
			return null;
		},
	};
	const routeArgs = {
		path: '/storage/list',
		method: 'POST',
		env: { CE_STORAGE_INDEX_KV: index },
		config: {
			storageProfile: {
				backend: 'cloudflare',
				payloadAccessControl: { gate: 'none', encryption: 'none' },
			},
		},
		slug: 'session-a',
		uploaderAddress: '',
		baseHeaders: {},
		deps: { json },
	};

	const bodyPage = await storageRoute({
		...routeArgs,
		request: new Request('https://worker.example/storage/list', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ resource: 'questions', cursor: 'body-cursor', limit: 7 }),
		}),
	});
	assert.equal(bodyPage.status, 200);

	const queryPage = await storageRoute({
		...routeArgs,
		request: new Request('https://worker.example/storage/list?resource=questions&cursor=query-cursor&limit=2', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ resource: 'docsContext', cursor: 'body-cursor', limit: 1 }),
		}),
	});
	assert.equal(queryPage.status, 200);
	assert.deepEqual(listCalls, [
		{ prefix: 'ce-storage:session-a:questions:', cursor: 'body-cursor', limit: 7 },
		{ prefix: 'ce-storage:session-a:questions:', cursor: 'query-cursor', limit: 2 },
	]);
});

test('storageRoute fails closed when an incomplete KV list page omits its cursor', async () => {
	const response = await storageRoute({
		path: '/storage/list',
		method: 'GET',
		request: new Request('https://worker.example/storage/list?resource=questions'),
		env: {
			CE_STORAGE_INDEX_KV: {
				list: async () => ({ keys: [], list_complete: false }),
				get: async () => null,
			},
		},
		config: {
			storageProfile: {
				backend: 'cloudflare',
				payloadAccessControl: { gate: 'none', encryption: 'none' },
			},
		},
		slug: 'session-a',
		uploaderAddress: '',
		baseHeaders: {},
		deps: { json },
	});

	assert.equal(response.status, 503);
	assert.equal((await readJson(response)).error, 'Cloudflare storage list cursor is unavailable.');
});

test('storageRoute rejects a list-only index binding before returning an empty page', async () => {
	let listCalls = 0;
	const response = await storageRoute({
		path: '/storage/list',
		method: 'GET',
		request: new Request('https://worker.example/storage/list?resource=questions'),
		env: {
			CE_STORAGE_INDEX_KV: {
				list: async () => {
					listCalls += 1;
					return {
						keys: [{ name: 'ce-storage:session-a:questions:unreadable-row' }],
						list_complete: true,
					};
				},
			},
		},
		config: {
			storageProfile: {
				backend: 'cloudflare',
				payloadAccessControl: { gate: 'none', encryption: 'none' },
			},
		},
		slug: 'session-a',
		uploaderAddress: '',
		baseHeaders: {},
		deps: { json },
	});

	assert.equal(response.status, 501);
	assert.equal((await readJson(response)).error, 'Cloudflare storage index binding not configured.');
	assert.equal(listCalls, 0);
});

test('storageRoute returns unavailable when a listed index row cannot be read', async () => {
	const response = await storageRoute({
		path: '/storage/list',
		method: 'GET',
		request: new Request('https://worker.example/storage/list?resource=questions'),
		env: {
			CE_STORAGE_INDEX_KV: {
				list: async () => ({
					keys: [{ name: 'ce-storage:session-a:questions:unavailable-row' }],
					list_complete: true,
				}),
				get: async () => {
					throw new Error('KV read unavailable');
				},
			},
		},
		config: {
			storageProfile: {
				backend: 'cloudflare',
				payloadAccessControl: { gate: 'none', encryption: 'none' },
			},
		},
		slug: 'session-a',
		uploaderAddress: '',
		baseHeaders: {},
		deps: { json },
	});

	assert.equal(response.status, 503);
	assert.equal((await readJson(response)).error, 'Cloudflare storage index metadata is unavailable.');
});

test('storageRoute accepts bare Cloudflare role_gate storage access for configured worker roles', async () => {
	const kv = createMockKv();
	const env = { CE_STORAGE_INDEX_KV: kv };
	const config = {
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { gate: 'role_gate', encryption: 'none', role: 'reviewer' },
		},
		workerRoles: {
			reviewer: ['0x0000000000000000000000000000000000000def'],
		},
	};
	await kv.put(
		`ce-storage:session-a:questions:review-row`,
		JSON.stringify({
			id: 'review-row',
			backend: 'cloudflare',
			resource: 'questions',
			contentType: 'text/plain',
			encrypted: false,
			payloadAccessControl: { gate: 'role_gate', encryption: 'none' },
			createdAt: '2026-01-02T03:04:05.000Z',
		}),
	);

	const allowedResponse = await storageRoute({
		path: '/storage/list',
		method: 'GET',
		request: new Request('https://worker.example/storage/list?resource=questions'),
		env,
		config,
		slug: 'session-a',
		uploaderAddress: '0x0000000000000000000000000000000000000def',
		baseHeaders: {},
		deps: { json },
	});
	const allowed = await readJson(allowedResponse);
	assert.equal(allowedResponse.status, 200);
	assert.equal(allowed.items.length, 1);
	assert.equal(allowed.items[0].storageRef.id, 'review-row');
	assert.deepEqual(allowed.items[0].metadata.payloadAccessControl, { gate: 'role_gate', encryption: 'none' });

	const deniedResponse = await storageRoute({
		path: '/storage/list',
		method: 'GET',
		request: new Request('https://worker.example/storage/list?resource=questions'),
		env,
		config,
		slug: 'session-a',
		uploaderAddress: '0x0000000000000000000000000000000000000bad',
		baseHeaders: {},
		deps: { json },
	});
	const denied = await readJson(deniedResponse);
	assert.equal(deniedResponse.status, 403);
	assert.equal(denied.reason, 'worker_role_denied');
});

test('storageRoute worker_envelope stores ciphertext only and audits successful key release', async () => {
	const kv = createMockKv();
	const env = {
		CE_STORAGE_INDEX_KV: kv,
		CE_STORAGE_ENVELOPE_KEK: 'test deployment envelope kek',
	};
	let config = createEnvelopeConfig();
	const setConfig = (nextConfig) => {
		config = nextConfig;
	};
	const { response, body } = await uploadEnvelopePayload({ env, config, setConfig });
	assert.equal(response.status, 200);
	assert.equal(body.storageRef.encrypted, true);

	const dump = [...kv.store.values()].join('\n');
	assert.doesNotMatch(dump, /classified payload/);
	assert.match(dump, /worker_envelope/);
	assert.ok(config.storageEnvelope?.sessionKey?.wrappedKey);

	const readResponse = await storageRoute({
		path: '/storage/read',
		method: 'GET',
		request: new Request(`https://worker.example/storage/read?id=${body.storageRef.id}`),
		env,
		config,
		slug: 'session-a',
		uploaderAddress: '',
		baseHeaders: {},
		deps: {
			json,
			now: () => Date.parse('2026-01-02T03:04:06.000Z'),
			randomUUID: () => 'audit-id',
		},
	});
	assert.equal(readResponse.status, 200);
	assert.equal(readResponse.headers.get('Cache-Control'), 'private, no-store');
	assert.equal(await readResponse.text(), 'classified payload');
	assert.equal(
		[...kv.store.keys()].some((key) => key.startsWith(`ce-storage-audit:session-a:${body.storageRef.id}:`)),
		true,
	);
});

test('storage envelope audits ignore D1 aliases and keep KV authoritative', async () => {
	const d1BindingNames = ['CE_STORAGE_AUDIT_D1', 'STORAGE_AUDIT_D1', 'D1', 'DB'];

	for (const bindingName of d1BindingNames) {
		const kv = createMockKv();
		let d1Calls = 0;
		const d1 = {
			prepare() {
				d1Calls += 1;
				throw new Error(`${bindingName} must not be used for envelope audits`);
			},
		};
		const result = await writeStorageEnvelopeKeyReleaseAudit({
			env: {
				CE_STORAGE_AUDIT_KV: kv,
				[bindingName]: d1,
			},
			slug: 'session-a',
			payloadId: `payload-${bindingName.toLowerCase()}`,
			principal: '0x00000000000000000000000000000000000000aa',
			conditionMatched: 'public',
			deps: {
				now: () => Date.parse('2026-01-02T03:04:06.000Z'),
				randomUUID: () => `audit-${bindingName.toLowerCase()}`,
			},
		});

		assert.equal(result.ok, true, bindingName);
		assert.equal(result.store, 'kv', bindingName);
		assert.equal(d1Calls, 0, bindingName);
		assert.equal(
			[...kv.store.keys()].some((key) => key.startsWith('ce-storage-audit:session-a:')),
			true,
			bindingName,
		);

		await assert.rejects(
			writeStorageEnvelopeKeyReleaseAudit({
				env: { [bindingName]: d1 },
				slug: 'session-a',
				payloadId: `d1-only-${bindingName.toLowerCase()}`,
				principal: '0x00000000000000000000000000000000000000aa',
				conditionMatched: 'public',
			}),
			/Storage envelope audit store is not configured/,
			bindingName,
		);
		assert.equal(d1Calls, 0, bindingName);
	}
});

test('storageRoute normalizes legacy key metadata without rewrapping before a new envelope write', async () => {
	const kv = createMockKv();
	const firstEnv = {
		CE_STORAGE_INDEX_KV: kv,
		CE_STORAGE_ENVELOPE_KEK: 'test deployment envelope kek',
	};
	let firstConfig = createEnvelopeConfig();
	const first = await uploadEnvelopePayload({
		env: firstEnv,
		config: firstConfig,
		setConfig: (nextConfig) => {
			firstConfig = nextConfig;
		},
		data: 'legacy source payload',
	});
	assert.equal(first.response.status, 200);

	const legacyKey = firstConfig.storageEnvelope.sessionKey;
	let legacyConfig = {
		...firstConfig,
		storageEnvelope: {
			sessionKey: {
				iv: legacyKey.iv,
				wrappedKey: legacyKey.wrappedKey,
			},
		},
	};
	const freshEnv = {
		CE_STORAGE_INDEX_KV: kv,
		CE_STORAGE_ENVELOPE_KEK: 'test deployment envelope kek',
	};
	const upgraded = await uploadEnvelopePayload({
		env: freshEnv,
		config: legacyConfig,
		setConfig: (nextConfig) => {
			legacyConfig = nextConfig;
		},
		data: 'post-legacy payload',
		deps: { randomBytes: createSequenceRandomBytes(91) },
	});

	assert.equal(upgraded.response.status, 200);
	assert.equal(legacyConfig.storageEnvelope.sessionKey.version, 1);
	assert.equal(legacyConfig.storageEnvelope.sessionKey.keyProvider, 'worker_secret');
	assert.equal(legacyConfig.storageEnvelope.sessionKey.iv, legacyKey.iv);
	assert.equal(legacyConfig.storageEnvelope.sessionKey.wrappedKey, legacyKey.wrappedKey);
	const read = (id, auditId) =>
		storageRoute({
			path: '/storage/read',
			method: 'GET',
			request: new Request(`https://worker.example/storage/read?id=${id}`),
			env: freshEnv,
			config: legacyConfig,
			slug: 'session-a',
			uploaderAddress: '',
			baseHeaders: {},
			deps: { json, randomUUID: () => auditId },
		});
	const [oldRead, newRead] = await Promise.all([read(first.body.id, 'legacy-source-read'), read(upgraded.body.id, 'legacy-upgrade-read')]);
	assert.equal(oldRead.status, 200);
	assert.equal(await oldRead.text(), 'legacy source payload');
	assert.equal(newRead.status, 200);
	assert.equal(await newRead.text(), 'post-legacy payload');
});

test('storageRoute worker_envelope denies conditions before key unwrap', async () => {
	const kv = createMockKv();
	const env = {
		CE_STORAGE_INDEX_KV: kv,
		CE_STORAGE_ENVELOPE_KEK: 'test deployment envelope kek',
	};
	let config = createEnvelopeConfig();
	const setConfig = (nextConfig) => {
		config = nextConfig;
	};
	const { body } = await uploadEnvelopePayload({ env, config, setConfig });
	const metadata = await readStorageIndexMetadata(kv, 'session-a', 'docsContext', body.storageRef.id);
	metadata.accessConditions = {
		match: 'all',
		conditions: [{ kind: 'worker_role', role: 'admin' }],
	};
	metadata.envelope.accessConditions = metadata.accessConditions;
	await writeStorageIndexMetadata(kv, 'session-a', 'docsContext', metadata);

	const deniedResponse = await storageRoute({
		path: '/storage/read',
		method: 'GET',
		request: new Request(`https://worker.example/storage/read?id=${body.storageRef.id}`),
		env: { CE_STORAGE_INDEX_KV: kv },
		config,
		slug: 'session-a',
		uploaderAddress: '0x0000000000000000000000000000000000000bad',
		baseHeaders: {},
		deps: { json },
	});
	const denied = await readJson(deniedResponse);
	assert.equal(deniedResponse.status, 403);
	assert.equal(denied.reason, 'worker_role_denied');
	assert.equal(
		[...kv.store.keys()].some((key) => key.startsWith('ce-storage-audit:')),
		false,
	);
});

test('storageRoute worker_envelope audits before decrypting payload bytes', async () => {
	const kv = createMockKv();
	const env = {
		CE_STORAGE_INDEX_KV: kv,
		CE_STORAGE_ENVELOPE_KEK: 'test deployment envelope kek',
	};
	let config = createEnvelopeConfig();
	const setConfig = (nextConfig) => {
		config = nextConfig;
	};
	const { body } = await uploadEnvelopePayload({ env, config, setConfig });

	const originalPut = kv.put.bind(kv);
	kv.put = async (key, value) => {
		if (String(key).startsWith('ce-storage-audit:')) {
			throw new Error('audit store unavailable');
		}
		return originalPut(key, value);
	};
	const cryptoSpy = createCryptoDecryptSpy();

	const readResponse = await storageRoute({
		path: '/storage/read',
		method: 'GET',
		request: new Request(`https://worker.example/storage/read?id=${body.storageRef.id}`),
		env,
		config,
		slug: 'session-a',
		uploaderAddress: '',
		baseHeaders: {},
		deps: {
			json,
			crypto: cryptoSpy.crypto,
			randomUUID: () => 'audit-fail',
		},
	});

	const result = await readJson(readResponse);
	assert.equal(readResponse.status, 403);
	assert.match(result.error, /audit store unavailable/);
	assert.equal(cryptoSpy.decryptCalls, 0);
});

test('storageRoute worker_envelope evaluates any/all and supported condition kinds', async () => {
	const kv = createMockKv();
	const groupMembershipDeps = {
		isWorkerGroupMember: readWorkerGroupMembershipProjection,
	};
	const env = {
		CE_STORAGE_INDEX_KV: kv,
		CE_STORAGE_ENVELOPE_KEK: 'test deployment envelope kek',
	};
	let config = createEnvelopeConfig({
		config: { sessionId: WORKER_GROUP_SESSION_ID },
	});
	const setConfig = (nextConfig) => {
		config = nextConfig;
	};
	const { body } = await uploadEnvelopePayload({ env, config, setConfig });
	const setConditions = async (doc) => {
		const metadata = await readStorageIndexMetadata(kv, 'session-a', 'docsContext', body.storageRef.id);
		metadata.accessConditions = doc;
		metadata.envelope.accessConditions = doc;
		await writeStorageIndexMetadata(kv, 'session-a', 'docsContext', metadata);
	};
	let auditCounter = 0;
	const read = async ({
		requesterAddress = '0x0000000000000000000000000000000000000bad',
		authScopes = {},
		checkSbtGate = async () => false,
	} = {}) =>
		storageRoute({
			path: '/storage/read',
			method: 'GET',
			request: new Request(`https://worker.example/storage/read?id=${body.storageRef.id}`),
			env,
			config,
			slug: 'session-a',
			uploaderAddress: requesterAddress,
			authScopes,
			baseHeaders: {},
			deps: {
				json,
				now: () => Date.parse('2026-01-02T03:04:06.000Z'),
				randomUUID: () => {
					auditCounter += 1;
					return `audit-${auditCounter}`;
				},
				resolveRpcUrlListForGate: () => ['https://rpc.example'],
				...groupMembershipDeps,
				checkSbtGate,
			},
		});

	await setConditions({
		match: 'any',
		conditions: [
			{ kind: 'worker_role', role: 'admin' },
			{ kind: 'agent_grant_scope', scope: 'storage' },
		],
	});
	const anyResponse = await read({ authScopes: { storage: true } });
	assert.equal(anyResponse.status, 200);
	assert.equal(await anyResponse.text(), 'classified payload');
	// Only an issued scope satisfies the rule; login tokens carry no grant lists.
	for (const claims of [{ delegationScopes: ['storage'] }, { agentGrant: ['storage'] }, { agent_grant: ['storage'] }]) {
		const claimed = await read({ authScopes: claims });
		assert.equal(claimed.status, 403, JSON.stringify(claims));
	}

	await setConditions({
		match: 'all',
		conditions: [
			{ kind: 'worker_role', role: 'admin' },
			{ kind: 'agent_grant_scope', scope: 'storage' },
		],
	});
	const allDeniedResponse = await read({
		requesterAddress: '0x0000000000000000000000000000000000000abc',
		authScopes: {},
	});
	assert.equal(allDeniedResponse.status, 403);
	assert.equal((await readJson(allDeniedResponse)).reason, 'agent_grant_scope_denied');
	const allAllowedResponse = await read({
		requesterAddress: '0x0000000000000000000000000000000000000abc',
		authScopes: { storage: true },
	});
	assert.equal(allAllowedResponse.status, 200);

	let sbtChecked = false;
	await setConditions({
		match: 'all',
		conditions: [{ kind: 'sbt_onchain', chainId: 11155420, contract: '0x00000000000000000000000000000000000000aa' }],
	});
	const sbtAllowedResponse = await read({
		checkSbtGate: async ({ sbtAddresses, chainId, mode }) => {
			sbtChecked = true;
			assert.deepEqual(sbtAddresses, ['0x00000000000000000000000000000000000000aa']);
			assert.equal(chainId, 11155420);
			assert.equal(mode, 'any');
			return true;
		},
	});
	assert.equal(sbtAllowedResponse.status, 200);
	assert.equal(sbtChecked, true);

	await createWorkerGroup({
		env,
		slug: 'session-a',
		sessionId: WORKER_GROUP_SESSION_ID,
		input: { groupId: 'reviewers', label: 'Reviewers', joinMode: 'admin_add' },
		actorPrincipal: { kind: 'evm_address', address: '0x0000000000000000000000000000000000000abc' },
	});
	await addWorkerGroupMember({
		env,
		slug: 'session-a',
		sessionId: WORKER_GROUP_SESSION_ID,
		groupId: 'reviewers',
		principal: { kind: 'evm_address', address: '0x0000000000000000000000000000000000000bad' },
		actorPrincipal: { kind: 'evm_address', address: '0x0000000000000000000000000000000000000abc' },
	});
	await setConditions({ match: 'all', conditions: [{ kind: 'worker_group', groupId: 'reviewers' }] });
	const groupAllowedResponse = await read();
	assert.equal(groupAllowedResponse.status, 200);
	const groupDeniedResponse = await read({
		requesterAddress: '0x0000000000000000000000000000000000000eee',
	});
	assert.equal(groupDeniedResponse.status, 403);
	// A rule naming groups tells a non-member they need an invite.
	assert.equal((await readJson(groupDeniedResponse)).reason, 'private_session_invite_required');

	await deleteWorkerGroup({
		env,
		slug: 'session-a',
		sessionId: WORKER_GROUP_SESSION_ID,
		groupId: 'reviewers',
		actorPrincipal: { kind: 'evm_address', address: '0x0000000000000000000000000000000000000abc' },
	});
	const deletedGroupResponse = await read();
	assert.equal(deletedGroupResponse.status, 403);
	// A deleted group's former members are refused the same way.
	assert.equal((await readJson(deletedGroupResponse)).reason, 'private_session_invite_required');

	await setConditions({ match: 'all', conditions: [{ kind: 'future_kind' }] });
	const unknownResponse = await read();
	assert.equal(unknownResponse.status, 403);
	assert.equal((await readJson(unknownResponse)).reason, 'unknown_condition_kind');
});

test('a read invite opens a group rule to a signed-out reader, and nothing it was not sent with', async () => {
	const { Wallet } = await import('ethers');
	const { formatWorkerGroupReadInvite, workerGroupReadStatement } = await import('../../shared/workerGroupJoin.mjs');
	const kv = createMockKv();
	const env = { CE_STORAGE_INDEX_KV: kv, CE_STORAGE_ENVELOPE_KEK: 'test deployment envelope kek' };
	let config = createEnvelopeConfig({ config: { sessionId: WORKER_GROUP_SESSION_ID } });
	const { body } = await uploadEnvelopePayload({ env, config, setConfig: (next) => { config = next; } });
	const metadata = await readStorageIndexMetadata(kv, 'session-a', 'docsContext', body.storageRef.id);
	const rule = { match: 'any', conditions: [{ kind: 'worker_role', role: 'admin' }, { kind: 'worker_group', groupIds: ['salon'] }] };
	metadata.accessConditions = rule;
	metadata.envelope.accessConditions = rule;
	await writeStorageIndexMetadata(kv, 'session-a', 'docsContext', metadata);
	const key = new Wallet(`0x${'11'.repeat(32)}`);
	const invite = async (signer = key, groupId = 'salon') => formatWorkerGroupReadInvite({
		groupId, proof: await signer.signMessage(workerGroupReadStatement({ sessionId: WORKER_GROUP_SESSION_ID, groupId })),
	});
	const checked = [];
	const read = async (header, path = '/storage/read') => {
		const response = await storageRoute({
			path,
			method: 'GET',
			request: new Request(`https://worker.example${path}?id=${body.storageRef.id}&resource=docsContext`, header ? { headers: { 'X-CE-Group-Invite': header } } : {}),
			env, config, slug: 'session-a', uploaderAddress: '', authScopes: {}, baseHeaders: {},
			deps: {
				json,
				now: () => Date.parse('2026-01-02T03:04:06.000Z'),
				randomUUID: () => 'audit-1',
				isWorkerGroupMember: async () => ({ ok: false, status: 400, reason: 'missing_principal' }),
				checkWorkerGroupReadInvite: async ({ groupId, signer }) => {
					checked.push(groupId);
					return signer === key.address.toLowerCase() ? { ok: true } : { ok: false, status: 403 };
				},
			},
		});
		return { status: response.status, body: response.status === 200 ? await response.text() : await readJson(response) };
	};
	assert.deepEqual(await read(await invite()), { status: 200, body: 'classified payload' });
	assert.equal((await read()).body.reason, 'private_session_invite_required');
	assert.equal((await read(await invite(new Wallet(`0x${'22'.repeat(32)}`)))).body.reason, 'private_session_invite_invalid');
	assert.equal((await read(await invite(key, 'other'))).body.reason, 'private_session_invite_invalid');
	assert.equal((await read('salon:0x12')).body.reason, 'private_session_invite_invalid');
	// Only the group the invite names is checked, once per request.
	assert.deepEqual(checked, ['salon', 'salon']);
	// An upload never sees the invite: a session whose own rule names the group still refuses a non-member.
	const groupSession = createEnvelopeConfig({ payloadAccessControl: { accessConditions: rule }, config: { sessionId: WORKER_GROUP_SESSION_ID } });
	const upload = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', 'X-CE-Group-Invite': await invite() },
			body: JSON.stringify({ data: 'from a reader', contentType: 'text/plain', resource: 'docsContext' }),
		}),
		env, config: groupSession, slug: 'session-a', uploaderAddress: '0x0000000000000000000000000000000000000eee', authScopes: { storage: true },
		baseHeaders: {},
		deps: {
			json,
			randomBytes: createSequenceRandomBytes(),
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
			isWorkerGroupMember: async () => ({ ok: false, status: 403, reason: 'worker_group_membership_denied' }),
			checkWorkerGroupReadInvite: async () => ({ ok: true }),
		},
	});
	assert.equal(upload.status, 403);
	assert.equal((await readJson(upload)).reason, 'private_session_invite_required');
});

test('exportCloudflareEncryptedPayloadEnvelopes emits ciphertext and envelope metadata only', async () => {
	const kv = createMockKv();
	const env = {
		CE_STORAGE_INDEX_KV: kv,
		CE_STORAGE_ENVELOPE_KEK: 'test deployment envelope kek',
		TOKEN_HMAC_SECRET: 'synthetic-receipt-secret',
	};
	let config = createEnvelopeConfig({
		payloadAccessControl: {
			accessConditions: {
				match: 'any',
				conditions: [{ kind: 'worker_role', role: 'admin' }],
			},
		},
	});
	const setConfig = (nextConfig) => {
		config = nextConfig;
	};
	const { body: envelopeBody } = await uploadEnvelopePayload({
		env,
		config,
		setConfig,
		data: 'classified export payload',
		deps: { randomBytes: createSequenceRandomBytes(41) },
	});

	const litConfig = {
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { gate: 'sbt_gate', encryption: 'lit' },
		},
	};
	const litResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: 'lit ciphertext body',
				contentType: 'text/plain',
				resource: 'responses',
				payloadEncrypted: true,
			}),
		}),
		env,
		config: litConfig,
		slug: 'session-a',
		uploaderAddress: '0x0000000000000000000000000000000000000abc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: createSequenceRandomBytes(91),
			now: () => Date.parse('2026-01-02T03:04:07.000Z'),
		},
	});
	assert.equal(litResponse.status, 200);

	const exported = await exportCloudflareEncryptedPayloadEnvelopes({
		env,
		config,
		slug: 'session-a',
		deps: { now: () => Date.parse('2026-01-02T03:05:00.000Z') },
	});
	assert.equal(exported.ok, true);
	assert.equal(exported.manifest.exportScope, 'encrypted_envelopes_only');
	assert.equal(exported.manifest.storageBackend, 'cloudflare');
	assert.equal(exported.manifest.encryptedPayloadCount, 2, JSON.stringify(exported, null, 2));
	assert.equal(exported.manifest.wrappedKeysIncluded, true);
	assert.equal(exported.manifest.keyProvider, 'mixed');
	assert.equal(exported.manifest.deploymentKekContinuityRequired, true);
	assert.equal(Object.hasOwn(exported.manifest, 'rewrapRequiredForNewDeployment'), false);
	assert.ok(exported.sessionEnvelope.sessionKey.wrappedKey);
	const dump = JSON.stringify(exported);
	assert.doesNotMatch(dump, /classified export payload/);
	assert.match(dump, /ciphertextBase64url/);
	const exportedById = new Map(exported.payloads.map((entry) => [entry.storageRef.id, entry]));
	const envelopeEntry = exportedById.get(envelopeBody.storageRef.id);
	assert.equal(envelopeEntry.metadata.payloadAccessControl.encryption, 'worker_envelope');
	assert.equal(envelopeEntry.keyProvider, 'worker_secret');
	assert.equal(envelopeEntry.envelope.dek.wrappedKey.length > 0, true);
	assert.deepEqual(envelopeEntry.envelope.accessConditions, {
		match: 'any',
		conditions: [{ kind: 'worker_role', role: 'admin' }],
	});
	const litEntry = exported.payloads.find((entry) => entry.metadata.payloadAccessControl.encryption === 'lit');
	assert.equal(litEntry.keyProvider, 'lit');
	assert.equal(litEntry.ciphertextBase64url, 'bGl0IGNpcGhlcnRleHQgYm9keQ');
	assert.equal(litEntry.wrappedKeysIncluded, false);

	const litOnly = await exportCloudflareEncryptedPayloadEnvelopes({
		env,
		config: litConfig,
		slug: 'session-a',
		resource: 'responses',
		includeSessionEnvelope: false,
		deps: { now: () => Date.parse('2026-01-02T03:06:00.000Z') },
	});
	assert.equal(litOnly.manifest.keyProvider, 'lit');
	assert.equal(litOnly.manifest.deploymentKekContinuityRequired, false);

	const emptyLit = await exportCloudflareEncryptedPayloadEnvelopes({
		env,
		config: litConfig,
		slug: 'session-a',
		resource: 'missing-resource',
		includeSessionEnvelope: false,
	});
	assert.equal(emptyLit.manifest.deploymentKekContinuityRequired, false);
});

test('storageRoute /storage/export-envelopes omits session key material', async () => {
	const kv = createMockKv();
	const env = {
		CE_STORAGE_INDEX_KV: kv,
		CE_STORAGE_ENVELOPE_KEK: 'test deployment envelope kek',
	};
	let config = createEnvelopeConfig();
	const setConfig = (nextConfig) => {
		config = nextConfig;
	};
	await uploadEnvelopePayload({
		env,
		config,
		setConfig,
		data: 'route export plaintext',
		deps: { randomBytes: createSequenceRandomBytes(131) },
	});

	const deniedResponse = await storageRoute({
		path: '/storage/export-envelopes',
		method: 'GET',
		request: new Request('https://worker.example/storage/export-envelopes?resource=docsContext'),
		env,
		config,
		slug: 'session-a',
		uploaderAddress: '0x0000000000000000000000000000000000000bad',
		authScopes: { storage: true },
		baseHeaders: {},
		deps: { json },
	});
	assert.equal(deniedResponse.status, 403);
	assert.deepEqual(await readJson(deniedResponse), {
		error: 'Encrypted-envelope export requires a session admin.',
	});

	const response = await storageRoute({
		path: '/storage/export-envelopes',
		method: 'GET',
		request: new Request('https://worker.example/storage/export-envelopes?resource=docsContext'),
		env,
		config,
		slug: 'session-a',
		uploaderAddress: '0x0000000000000000000000000000000000000abc',
		authScopes: { storage: true },
		baseHeaders: {},
		deps: { json },
	});
	const body = await readJson(response);
	assert.equal(response.status, 200);
	assert.equal(body.manifest.exportScope, 'encrypted_envelopes_only');
	assert.equal(body.payloads.length, 1);
	assert.equal(Object.hasOwn(body, 'sessionEnvelope'), false);
	assert.doesNotMatch(JSON.stringify(body), /route export plaintext/);
	assert.match(JSON.stringify(body), /ciphertextBase64url/);

	const postResponse = await storageRoute({
		path: '/storage/export-envelopes',
		method: 'POST',
		request: new Request('https://worker.example/storage/export-envelopes', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ resource: 'docsContext' }),
		}),
		env,
		config,
		slug: 'session-a',
		uploaderAddress: '0x0000000000000000000000000000000000000abc',
		authScopes: { storage: true },
		baseHeaders: {},
		deps: { json },
	});
	const postBody = await readJson(postResponse);
	assert.equal(postResponse.status, 200);
	assert.equal(postBody.manifest.resource, 'docsContext');
	assert.equal(postBody.payloads.length, 1);
});

test('storageRoute /storage/export-envelopes takes a session admin, not a token claim or an export list', async () => {
	const env = {
		CE_STORAGE_INDEX_KV: createMockKv(),
		CE_STORAGE_ENVELOPE_KEK: 'test deployment envelope kek',
	};
	const config = createEnvelopeConfig();
	const outsider = '0x0000000000000000000000000000000000000bad';
	const exportAs = (authScopes, sessionConfig = config) => storageRoute({
		path: '/storage/export-envelopes',
		method: 'GET',
		request: new Request('https://worker.example/storage/export-envelopes?resource=docsContext'),
		env,
		config: sessionConfig,
		slug: 'session-a',
		uploaderAddress: outsider,
		authScopes,
		baseHeaders: {},
		deps: { json },
	});
	// Login tokens carry only issued scopes, and none of these is issued.
	for (const claim of ['responseExport', 'response_export', 'encryptedEnvelopeExport']) {
		assert.equal((await exportAs({ storage: true, [claim]: true })).status, 403, claim);
	}
	// Nothing in Context Engine writes these session config lists.
	for (const list of [
		{ responseExportAllowedAddresses: outsider },
		{ export: { allowedAddresses: [outsider] } },
		{ export: { adminAddresses: [outsider] } },
	]) {
		assert.equal((await exportAs({ storage: true }, { ...config, ...list })).status, 403, JSON.stringify(list));
	}
	assert.equal((await exportAs({ admin: true })).status, 200);
	assert.equal((await exportAs({ storage: true }, { ...config, adminAddresses: [outsider] })).status, 200);
});

test('exportCloudflareEncryptedPayloadEnvelopes counts encrypted rows when payload bytes are missing', async () => {
	const kv = createMockKv();
	const env = {
		CE_STORAGE_INDEX_KV: kv,
		CE_STORAGE_ENVELOPE_KEK: 'test deployment envelope kek',
	};
	let config = createEnvelopeConfig();
	const setConfig = (nextConfig) => {
		config = nextConfig;
	};
	const { body } = await uploadEnvelopePayload({
		env,
		config,
		setConfig,
		data: 'missing payload bytes',
		deps: { randomBytes: createSequenceRandomBytes(141) },
	});
	kv.store.delete(`ce-storage-payload:session-a:${body.storageRef.id}`);

	const exported = await exportCloudflareEncryptedPayloadEnvelopes({
		env,
		config,
		slug: 'session-a',
		resource: 'docsContext',
	});

	assert.equal(exported.ok, true);
	assert.equal(exported.manifest.encryptedPayloadCount, 1);
	assert.equal(exported.manifest.exportedPayloadCount, 0);
	assert.equal(exported.manifest.partial, true);
	assert.deepEqual(exported.manifest.readErrors, [
		{
			id: body.storageRef.id,
			error: 'payload_bytes_missing',
		},
	]);
});

test('storageRoute lists Cloudflare refs from the metadata index without raw object keys', async () => {
	const r2 = createMockR2();
	const kv = createMockKv();
	const env = { CE_STORAGE_R2: r2, CE_STORAGE_INDEX_KV: kv };
	const uploadRequest = new Request('https://worker.example/storage/upload', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ data: 'indexed', contentType: 'text/plain', resource: 'docsContext' }),
	});

	await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: uploadRequest,
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: { json, randomBytes: fixedRandomBytes, now: () => Date.parse('2026-01-02T03:04:05.000Z') },
	});

	const listResponse = await storageRoute({
		path: '/storage/list',
		method: 'GET',
		request: new Request('https://worker.example/storage/list?resource=docsContext'),
		env,
		config: CLOUDFLARE_WORKER_GATE_CONFIG,
		slug: 'session-a',
		uploaderAddress: '0xabc',
		baseHeaders: {},
		deps: { json },
	});

	const body = await readJson(listResponse);
	assert.equal(body.items.length, 1);
	assert.equal(body.items[0].storageRef.id, CF_ID);
	assert.equal(body.items[0].storageRef.backend, 'cloudflare');
	assert.doesNotMatch(JSON.stringify(body), /sessions\/session-a\/storage|bucket|token|secret/i);
});

test('storageRoute enqueues automatic results analysis after response upload without waitUntil generation', async () => {
	const kv = createMockKv();
	await seedStoredQuestion(kv, 'session-a', 'q1');
	let enqueueArgs = null;
	const config = {
		storageProfile: {
			backend: 'cloudflare',
			payloadAccessControl: { gate: 'none', encryption: 'none' },
		},
		sessionModeProfile: {
			authority: { mode: 'worker_canonical' },
			storage: { backend: 'cloudflare' },
		},
		resultsAnalysis: {
			version: 1,
			generationMode: 'automatic',
			views: { circles: true, breakdown: true, riskMatrix: true },
			autoAfter: { threshold: 1, unit: 'distinctParticipants' },
			inputScope: 'submitted',
			publication: 'latest_success_visible',
		},
	};
	const uploadResponse = await storageRoute({
		path: '/storage/upload',
		method: 'POST',
		request: new Request('https://worker.example/storage/upload', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				data: { sessionSlug: 'session-a', questionId: 'q1', answer: 'yes' },
				contentType: 'application/json',
				resource: 'responses',
			}),
		}),
		env: { CE_STORAGE_INDEX_KV: kv },
		config,
		slug: 'session-a',
		uploaderAddress: '0x0000000000000000000000000000000000000abc',
		baseHeaders: {},
		deps: {
			json,
			randomBytes: fixedRandomBytes,
			now: () => Date.parse('2026-01-02T03:04:05.000Z'),
			enqueueResultsAnalysisAutoJob: async (args) => {
				enqueueArgs = args;
				return { ok: true, status: 202, queued: true };
			},
			waitUntil: () => { throw new Error('response uploads must not schedule provider generation with waitUntil'); },
		},
	});
	assert.equal(uploadResponse.status, 200);
	assert.equal(enqueueArgs.job.committedResponses.length, 1);
	assert.equal(enqueueArgs.job.committedResponses[0].metadata.responder, '0x0000000000000000000000000000000000000abc');
	assert.equal(enqueueArgs.job.requestId.startsWith('auto-upload:'), true);
});

for (const gate of ['role_gate', 'group_gate']) {
  test(`uploads cannot replace the session ${gate} with payload conditions`, async () => {
    const env = { CE_STORAGE_INDEX_KV: createMockKv() };
    const config = { storageProfile: { backend: 'cloudflare', payloadAccessControl: {
      gate, encryption: 'none', role: 'reviewer', groupIds: ['restricted'],
    } }, workerRoles: { reviewer: ['0x' + '22'.repeat(20)] } };
    for (const extra of [{}, { accessConditions: { match: 'all', conditions: [{ kind: 'agent_grant_scope', scope: 'storage' }] } }, { groupIds: ['other'] }]) {
      const response = await storageRoute({
        env, config, slug: 'session-a', path: '/storage/upload', method: 'POST',
        uploaderAddress: '0x' + '11'.repeat(20), authScopes: { storage: true },
        baseHeaders: {}, deps: { json, randomBytes: fixedRandomBytes },
        request: new Request('https://worker.example/storage/upload', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: QUESTION_FIXTURE, resource: 'questions', ...extra }),
        }),
      });
      assert.equal(response.status, 403);
    }
    assert.equal(env.CE_STORAGE_INDEX_KV.store.size, 0);
  });
}

test('resource names cannot alias list prefixes or bypass response policy', async () => {
  const kv = createMockKv();
  const common = { env: { CE_STORAGE_INDEX_KV: kv }, slug: 'session-a',
    config: { storageProfile: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } } },
    deps: { json, randomBytes: fixedRandomBytes }, baseHeaders: {},
  };
  for (const resource of ['questions:x', 'responses:x', '__proto__', 'unknown']) {
    for (const encoding of ['json', 'multipart']) {
      const response = await storageRoute({ ...common, path: '/storage/upload', method: 'POST',
        request: createPolicyUploadRequest(encoding, { resource }),
      });
      assert.equal(response.status, 400);
    }
    const response = await storageRoute({ ...common, path: '/storage/list', method: 'GET',
      request: new Request(`https://worker.example/storage/list?resource=${resource}`),
    });
    assert.equal(response.status, 400);
  }
  await kv.put(`ce-storage:session-a:questions:x:${CF_ID}`, JSON.stringify({
    id: CF_ID, backend: 'cloudflare', resource: 'questions:x',
  }));
  const listed = await storageRoute({ ...common, path: '/storage/list', method: 'GET',
    request: new Request('https://worker.example/storage/list?resource=questions'),
  });
  assert.deepEqual((await listed.json()).items, []);
});

test('a list page reads its rows a hundred to a KV call, not one by one', async () => {
  const account = '0x' + '11'.repeat(20);
  const keys = Array.from({ length: 250 }, (_, i) => ({ name: `ce-storage:session-a:responses:cf_response_${i}` }));
  const run = async (query) => {
    const calls = [];
    const env = { CE_STORAGE_INDEX_KV: {
      list: async ({ prefix, limit }) => (prefix.startsWith('ce-storage-hidden:')
        ? { keys: [], list_complete: true }
        : { keys: keys.slice(0, limit), list_complete: true }),
      get: async (key) => {
        calls.push(Array.isArray(key) ? key.length : 1);
        const row = (name) => JSON.stringify({ id: name.split(':').pop(), backend: 'cloudflare', resource: 'responses', responder: account });
        return Array.isArray(key) ? new Map(key.map((name) => [name, row(name)])) : row(key);
      },
    } };
    const response = await storageRoute({
      path: '/storage/list', method: 'GET', env, slug: 'session-a', uploaderAddress: account,
      config: { sessionId: WORKER_GROUP_SESSION_ID, storageProfile: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } } },
      request: new Request(`https://worker.example/storage/list?resource=responses&limit=100${query}`), deps: { json },
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).items.length, query ? 250 : 100);
    return calls;
  };
  // Before, each row was its own read: 100 for a page, 250 for an own-answer scan.
  assert.deepEqual(await run(''), [100]);
  assert.deepEqual(await run('&mine=true'), [100, 100, 50]);
});

test('own-response listing uses authenticated ownership, preserves public rows, and fails closed on unreadable metadata', async () => {
  const kv = createMockKv();
  const account = '0x' + '11'.repeat(20);
  const other = '0x' + '22'.repeat(20);
  const common = { env: { CE_STORAGE_INDEX_KV: kv }, slug: 'session-a',
    config: { sessionId: WORKER_GROUP_SESSION_ID, storageProfile: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } } },
    deps: { json, randomBytes: createSequenceRandomBytes() }, baseHeaders: {},
  };
  for (const uploaderAddress of [account, other]) {
    const uploaded = await storageRoute({ ...common, uploaderAddress, path: '/storage/upload', method: 'POST',
      request: new Request('https://worker.example/storage/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resource: 'responses', data: { questionID: '0xq1', answer: 'yes', responder: other } }),
      }),
    });
    assert.equal(uploaded.status, 200);
  }
  const list = (query, uploaderAddress) => storageRoute({ ...common, uploaderAddress, path: '/storage/list', method: 'GET',
    request: new Request(`https://worker.example/storage/list?resource=responses${query}`),
  });
  const mine = await list('&mine=true&responder=' + other, account);
  assert.equal(mine.headers.get('Cache-Control'), 'private, no-store');
  const result = await mine.json();
  assert.equal(result.sessionId, WORKER_GROUP_SESSION_ID);
  assert.equal(result.responder, account);
  assert.equal(result.listComplete, true);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].metadata.responder, account);
  assert.equal((await (await list('', account)).json()).items.length, 2);
  assert.equal((await list('&mine=true', '')).status, 403);
  const key = [...kv.store.keys()].find((key) => key.startsWith('ce-storage:'));
  await kv.put(key, '{bad');
  assert.equal((await list('&mine=true', account)).status, 503);
});

const OWNERSHIP_ADMIN = '0x00000000000000000000000000000000000000aa';
const OWNERSHIP_AUTHOR = '0x00000000000000000000000000000000000000bb';
const OWNERSHIP_OTHER = '0x00000000000000000000000000000000000000cc';

const createOwnershipHarness = ({ enforceKvWriteRate = true } = {}) => {
	// Each harness call is a separate request at least a second after the last.
	let requestMs = Date.parse('2026-10-10T00:00:00.000Z');
	const nextRequest = () => {
		requestMs += 1_000;
	};
	const kv = createMockKv(enforceKvWriteRate ? { requestClock: () => requestMs } : {});
	let clock = Date.parse('2026-10-10T00:00:00.000Z');
	const common = {
		env: { CE_STORAGE_INDEX_KV: kv },
		slug: 'session-a',
		config: {
			adminAddress: OWNERSHIP_ADMIN,
			storageProfile: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } },
		},
		baseHeaders: {},
		deps: { json, randomBytes: createSequenceRandomBytes(), now: () => (clock += 1_000) },
	};
	const upload = async (uploaderAddress, data, resource = 'questions') => {
		nextRequest();
		const response = await storageRoute({
			...common,
			uploaderAddress,
			path: '/storage/upload',
			method: 'POST',
			request: new Request('https://worker.example/storage/upload', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ data, contentType: 'application/json', resource }),
			}),
		});
		return { status: response.status, body: await readJson(response) };
	};
	const list = async (resource = 'questions') => {
		nextRequest();
		return readJson(await storageRoute({
			...common,
			uploaderAddress: '',
			path: '/storage/list',
			method: 'GET',
			request: new Request(`https://worker.example/storage/list?resource=${resource}`),
		}));
	};
	const read = async (id) => {
		nextRequest();
		return storageRoute({
			...common,
			uploaderAddress: '',
			path: '/storage/read',
			method: 'GET',
			request: new Request(`https://worker.example/storage/read?id=${id}`),
		});
	};
	const hide = async (id, hidden = true, resource = 'questions') => {
		nextRequest();
		return setCloudflareStorageResourceHidden({ ...common, body: { resource, id, hidden }, actor: OWNERSHIP_ADMIN });
	};
	return { common, kv, upload, list, read, hide };
};

const ownedQuestion = (prompt, id = '0xQ1') => ({ id, type: 'binary', prompt, sessionSlug: 'session-a' });

test('question and survey uploads record their authenticated uploader and id', async () => {
	const { upload, list } = createOwnershipHarness();
	assert.equal((await upload(OWNERSHIP_AUTHOR, ownedQuestion('Official?'))).status, 200);
	assert.equal((await upload(OWNERSHIP_AUTHOR, { surveyID: '0xS1', title: 'Survey' }, 'surveys')).status, 200);
	const [question] = (await list()).items;
	assert.equal(question.metadata.uploader, OWNERSHIP_AUTHOR);
	assert.equal(question.metadata.resourceId, '0xq1');
	const [survey] = (await list('surveys')).items;
	assert.equal(survey.metadata.uploader, OWNERSHIP_AUTHOR);
	assert.equal(survey.metadata.resourceId, '0xs1');
});

test('lists preserve server-recorded upload authority through admin rotation for questions and surveys', async () => {
	const { common, kv, upload, list } = createOwnershipHarness();
	const flags = (items) => items.map((item) => [item.metadata.resourceId, item.metadata.uploadAuthority, item.metadata.uploaderIsAdmin]).sort();
	for (const resource of ['questions', 'surveys']) {
		const payload = resource === 'questions' ? ownedQuestion('Original', 'id1') : { surveyID: 'id1', title: 'Original' };
		// Neither payload-authored precedence nor uploader fields are trusted.
		assert.equal((await upload(OWNERSHIP_AUTHOR, { ...payload, uploadAuthority: 'admin', uploaderIsAdmin: true, uploader: OWNERSHIP_ADMIN }, resource)).status, 200);
		common.config.workerRoles = { admin: [OWNERSHIP_OTHER] };
		assert.equal((await upload(OWNERSHIP_OTHER, { ...payload, uploadAuthority: 'author', uploaderIsAdmin: false }, resource)).status, 200);
		common.config.workerRoles = { admin: [OWNERSHIP_AUTHOR] };
		common.config.adminAddress = '';
		assert.deepEqual(flags((await list(resource)).items), [['id1', 'admin', true], ['id1', 'author', false]]);
		common.config.workerRoles = {};
		assert.deepEqual(flags((await list(resource)).items), [['id1', 'admin', true], ['id1', 'author', false]]);
	}
	const metadata = [...kv.store.entries()].filter(([key]) => key.startsWith('ce-storage:')).map(([, value]) => JSON.parse(value));
	assert.equal(metadata.filter((row) => row.uploadAuthority === 'admin').length, 2);
	assert.equal(metadata.filter((row) => row.uploadAuthority === 'author').length, 2);
});

test('lists do not infer upload authority for unstamped rows from current roles or old flags', async () => {
	const { common, kv, list } = createOwnershipHarness({ enforceKvWriteRate: false });
	for (const resource of ['questions', 'surveys']) {
		await kv.put(`ce-storage:session-a:${resource}:unstamped`, JSON.stringify({
			id: 'unstamped', backend: 'cloudflare', resource, resourceId: 'id1',
			uploader: OWNERSHIP_ADMIN, uploaderIsAdmin: true,
			createdAt: '2026-10-01T00:00:00.000Z',
			payloadAccessControl: { gate: 'none', encryption: 'none' },
		}));
		for (const adminAddress of [OWNERSHIP_ADMIN, OWNERSHIP_OTHER, '']) {
			common.config.adminAddress = adminAddress;
			const [item] = (await list(resource)).items;
			assert.equal(item.metadata.uploaderIsAdmin, false);
			assert.equal(Object.hasOwn(item.metadata, 'uploadAuthority'), false);
		}
	}
});

test('only the first author or a session admin can upload an existing question or survey id again', async () => {
	const { upload, list } = createOwnershipHarness();
	assert.equal((await upload(OWNERSHIP_AUTHOR, ownedQuestion('Official?'))).status, 200);

	const overwrite = await upload(OWNERSHIP_OTHER, ownedQuestion('ATTACKER rewrite', '0xq1'));
	assert.equal(overwrite.status, 409);
	assert.equal(overwrite.body.reason, 'storage_resource_id_owned');
	assert.match(overwrite.body.error, /question id already belongs to another author/);

	assert.equal((await upload(OWNERSHIP_AUTHOR, ownedQuestion('Official?'))).status, 200);
	assert.equal((await upload(OWNERSHIP_ADMIN, ownedQuestion('Admin correction'))).status, 200);
	assert.deepEqual((await list()).items.map((item) => item.metadata.uploader).sort(), [OWNERSHIP_AUTHOR, OWNERSHIP_AUTHOR, OWNERSHIP_ADMIN].sort());

	assert.equal((await upload(OWNERSHIP_AUTHOR, { surveyID: '0xs1', title: 'Survey' }, 'surveys')).status, 200);
	assert.equal((await upload(OWNERSHIP_OTHER, { surveyID: '0xS1', title: 'Hijacked' }, 'surveys')).status, 409);
	// A new id is anyone's to create.
	assert.equal((await upload(OWNERSHIP_OTHER, ownedQuestion('New question', '0xq2'))).status, 200);
});

test('a question, survey or answer made for another session is refused, and one that names none is taken', async () => {
	const { common, kv, upload } = createOwnershipHarness();
	common.config.sessionId = WORKER_GROUP_SESSION_ID;
	const otherId = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
	const answer = (extra) => ({ questionID: '0xq1', answer: { value: 'yes' }, ...extra });
	const refused = [
		['questions', { ...ownedQuestion('Elsewhere?', '0xq7'), sessionSlug: 'session-b' }, /This question was made for another session/],
		['questions', { ...ownedQuestion('Elsewhere?', '0xq7'), sessionId: otherId }, /question/],
		['surveys', { surveyID: '0xs7', title: 'Survey', sessionSlug: 'session-b' }, /This survey was made for another session/],
		['responses', answer({ sessionSlug: 'session-b', sessionId: WORKER_GROUP_SESSION_ID }), /This answer was made for another session/],
		['responses', answer({ sessionSlug: 'session-a', sessionId: otherId }), /answer/],
		['responses', answer({ sessionSlug: 'session-a', sessionIdHex: otherId }), /answer/],
		// One stray answer inside a survey's bundle refuses the bundle.
		['responses', { surveyID: '0xs1', sessionSlug: 'session-a', responses: [answer({ sessionSlug: 'session-a' }), answer({ sessionSlug: 'session-b' })] }, /answer/],
	];
	for (const [resource, data, message] of refused) {
		const result = await upload(OWNERSHIP_AUTHOR, data, resource);
		assert.equal(result.status, 400, JSON.stringify(data));
		assert.equal(result.body.reason, 'record_names_another_session');
		assert.match(result.body.error, message);
		assert.match(result.body.error, /was not saved here\. Reload the page and try again\.$/);
	}
	assert.equal(kv.store.size, 0);
	const taken = [
		['questions', ownedQuestion('Here?', '0xq8')],
		// The slug is read as session links are: case and spacing do not make another session.
		['questions', { ...ownedQuestion('Here too?', '0xq9'), sessionSlug: ' Session-A ', sessionId: WORKER_GROUP_SESSION_ID.toUpperCase().replace('0X', '0x') }],
		['questions', { id: '0xq10', type: 'binary', prompt: 'Names no session' }],
		['surveys', { surveyID: '0xs8', title: 'Survey' }],
		['responses', answer({ sessionSlug: 'session-a', sessionId: WORKER_GROUP_SESSION_ID })],
		['responses', answer({})],
		// An id that is not a session id says nothing, as before.
		['responses', answer({ sessionId: 'not-an-id' })],
	];
	for (const [resource, data] of taken) {
		assert.equal((await upload(OWNERSHIP_AUTHOR, data, resource)).status, 200, JSON.stringify(data));
	}
});

test('a first upload that fails while publishing keeps its id for its author', async () => {
	const { common, kv, upload, list } = createOwnershipHarness();
	// As the session coordinator does, a failed publication answers a retryable 503.
	common.deps.executeCoordinatedStoragePublication = async (publication) => {
		try {
			await publishCloudflareOwnedStorageMetadata({ ...publication, config: common.config, actor: publication.metadata.uploader });
			return { ok: true, status: 200, body: { ok: true } };
		} catch (error) {
			return { ok: false, status: error.status || 503, body: { error: error.message } };
		}
	};
	const put = kv.put.bind(kv);
	let failRow = true;
	kv.put = async (key, value) => {
		if (failRow && key.startsWith('ce-storage:session-a:questions:')) {
			failRow = false;
			throw new Error('KV PUT failed: 500 Internal Server Error');
		}
		return put(key, value);
	};
	assert.equal((await upload(OWNERSHIP_AUTHOR, ownedQuestion('Official?'))).status, 503);
	assert.deepEqual((await list()).items, []);

	const claim = await upload(OWNERSHIP_OTHER, ownedQuestion('ATTACKER claim'));
	assert.equal(claim.status, 409);
	assert.equal(claim.body.reason, 'storage_resource_id_owned');
	assert.equal((await upload(OWNERSHIP_AUTHOR, ownedQuestion('Official?'))).status, 200);
	assert.deepEqual((await list()).items.map((item) => item.metadata.uploader), [OWNERSHIP_AUTHOR]);
});

// Strips what this release records, so the rows look like uploads from before it.
const makeLegacyOwnedRows = (kv, resource, resourceIds) => {
	for (const resourceId of resourceIds) kv.store.delete(`ce-storage-owner:session-a:${resource}:${resourceId}`);
	for (const [key, value] of kv.store) {
		if (!key.startsWith(`ce-storage:session-a:${resource}:`)) continue;
		const metadata = JSON.parse(value);
		if (!resourceIds.includes(metadata.resourceId)) continue;
		delete metadata.resourceId;
		delete metadata.uploader;
		kv.store.set(key, JSON.stringify(metadata));
	}
};

const countIndexScans = (kv, resource) => {
	const scans = [];
	const list = kv.list.bind(kv);
	kv.list = async (options = {}) => {
		if (String(options.prefix).startsWith(`ce-storage:session-a:${resource}:`)) scans.push(options.prefix);
		return list(options);
	};
	return scans;
};

for (const coordinated of [false, true]) {
	test(`ids stored before first-writer records are admin-only after an update (${coordinated ? 'coordinator' : 'inline'})`, async () => {
		const { common, kv, upload } = createOwnershipHarness();
		if (coordinated) attachSessionCoordinator(common.env, () => {});
		// Rows the previous release stored (an admin upload never starts the backfill).
		assert.equal((await upload(OWNERSHIP_ADMIN, ownedQuestion('Original?', '0xq1'))).status, 200);
		assert.equal((await upload(OWNERSHIP_ADMIN, { surveyID: '0xs1', title: 'Survey' }, 'surveys')).status, 200);
		makeLegacyOwnedRows(kv, 'questions', ['0xq1']);
		makeLegacyOwnedRows(kv, 'surveys', ['0xs1']);
		const scans = countIndexScans(kv, 'questions');

		const [claim, fresh] = await Promise.all([
			upload(OWNERSHIP_OTHER, { id: '0xQ1', type: 'binary', prompt: 'Rewritten by M', encryption: {} }),
			upload(OWNERSHIP_OTHER, ownedQuestion('A new question', '0xq2')),
		]);
		assert.equal(claim.status, 409);
		assert.equal(claim.body.reason, 'storage_resource_id_owned');
		assert.match(claim.body.error, /only a session admin/);
		assert.equal(fresh.status, 200);
		assert.equal((await upload(OWNERSHIP_OTHER, { surveyID: '0xs1', title: 'Hijacked' }, 'surveys')).status, 409);
		// Its first author was never recorded either.
		assert.equal((await upload(OWNERSHIP_AUTHOR, ownedQuestion('Original edit', '0xq1'))).status, 409);
		assert.equal((await upload(OWNERSHIP_ADMIN, ownedQuestion('Admin edit', '0xq1'))).status, 200);
		assert.equal((await upload(OWNERSHIP_OTHER, ownedQuestion('Another new question', '0xq3'))).status, 200);
		assert.equal((await upload(OWNERSHIP_OTHER, ownedQuestion('Rewrite of a new one', '0xq2'))).status, 200);
		// The coordinator scans once and keeps the answer. The scan writes no KV,
		// so the admin's upload became the id's first recorded owner.
		if (coordinated) assert.equal(scans.length, 1);
		assert.equal(JSON.parse(kv.store.get('ce-storage-owner:session-a:questions:0xq1')).uploader, OWNERSHIP_ADMIN);
	});
}

test('the legacy owner scan advances in bounded steps and keeps its progress', async () => {
	const { common, kv, upload } = createOwnershipHarness();
	const legacyIds = Array.from({ length: 30 }, (_, index) => `0xl${String(index).padStart(2, '0')}`);
	for (const id of legacyIds) assert.equal((await upload(OWNERSHIP_ADMIN, ownedQuestion('Legacy?', id))).status, 200);
	makeLegacyOwnedRows(kv, 'questions', legacyIds);
	attachSessionCoordinator(common.env, () => {}, { legacyScanRowsPerStep: 4 });
	// Count the index rows and payloads each coordinator call reads.
	const reads = { rows: 0, payloads: 0 };
	const get = kv.get.bind(kv);
	kv.get = async (key) => {
		if (key.startsWith('ce-storage:session-a:questions:')) reads.rows += 1;
		if (key.startsWith('ce-storage-payload:')) reads.payloads += 1;
		return get(key);
	};
	const perCall = [];
	const namespace = common.env.CE_SESSION_COORDINATOR;
	const getStub = namespace.get.bind(namespace);
	namespace.get = (id) => {
		const stub = getStub(id);
		return {
			fetch: async (...args) => {
				const before = { ...reads };
				const response = await stub.fetch(...args);
				perCall.push({ rows: reads.rows - before.rows, payloads: reads.payloads - before.payloads });
				return response;
			},
		};
	};

	// Each upload asks the coordinator a few times; each call reads at most 4 rows.
	const first = await upload(OWNERSHIP_OTHER, ownedQuestion('New question', '0xnew'));
	assert.equal(first.status, 503);
	assert.match(first.body.error, /still being indexed/);
	assert.equal((await upload(OWNERSHIP_OTHER, ownedQuestion('New question', '0xnew'))).status, 200);
	assert.equal((await upload(OWNERSHIP_OTHER, ownedQuestion('Claim', legacyIds[29]))).status, 409);
	assert.equal(perCall.every((call) => call.rows <= 4 && call.payloads <= 4), true, JSON.stringify(perCall));
	// Progress is kept: every legacy row is read once in total.
	assert.equal(reads.rows, 30);
	assert.equal(reads.payloads, 30);
});

test('a payload read error fails the legacy scan step instead of skipping the id', async () => {
	const { common, kv, upload } = createOwnershipHarness();
	const legacyIds = ['0xl1', '0xl2', '0xl3'];
	const stored = [];
	for (const id of legacyIds) stored.push((await upload(OWNERSHIP_ADMIN, ownedQuestion('Legacy?', id))).body.id);
	makeLegacyOwnedRows(kv, 'questions', legacyIds);
	attachSessionCoordinator(common.env, () => {});
	// One transient failure reading the second row's payload.
	const failing = `ce-storage-payload:session-a:${stored[1]}`;
	const get = kv.get.bind(kv);
	let failed = false;
	kv.get = async (key) => {
		if (key === failing && !failed) {
			failed = true;
			throw new Error('KV GET failed: 500 Internal Server Error');
		}
		return get(key);
	};
	// Each upload tries a few steps; the failed step is retried from the same place.
	const result = await upload(OWNERSHIP_OTHER, ownedQuestion('New question', '0xnew'));
	assert.equal(failed, true);
	assert.equal(result.status, 503);
	assert.equal((await upload(OWNERSHIP_OTHER, ownedQuestion('New question', '0xnew'))).status, 200);
	for (const id of legacyIds) {
		assert.equal((await upload(OWNERSHIP_OTHER, ownedQuestion('Claim', id))).status, 409, id);
	}
});

test('the legacy scan skips and counts a row whose payload is gone', async () => {
	const { common, kv, upload } = createOwnershipHarness();
	const stored = [];
	for (const id of ['0xl1', '0xl2']) stored.push((await upload(OWNERSHIP_ADMIN, ownedQuestion('Legacy?', id))).body.id);
	makeLegacyOwnedRows(kv, 'questions', ['0xl1', '0xl2']);
	kv.store.delete(`ce-storage-payload:session-a:${stored[0]}`);
	attachSessionCoordinator(common.env, () => {});
	assert.equal((await upload(OWNERSHIP_OTHER, ownedQuestion('New question', '0xnew'))).status, 200);
	assert.equal((await upload(OWNERSHIP_OTHER, ownedQuestion('Claim', '0xl2'))).status, 409);
	const scan = readCoordinatorValue(common.env, 'storage-legacy-scan:questions');
	assert.equal(scan.done, true);
	assert.equal(scan.skippedRows, 1);
});

test('admins hide a question id without deleting it, and unhide restores it', async () => {
	const { kv, upload, list, read, hide: setHidden } = createOwnershipHarness();
	const first = await upload(OWNERSHIP_AUTHOR, ownedQuestion('Spam?', '0xq9'));
	await upload(OWNERSHIP_AUTHOR, ownedQuestion('Kept?', '0xq2'));
	// An upload from before this release has no resourceId in its index row.
	const legacyKey = `ce-storage:session-a:questions:${first.body.id}`;
	const legacyMetadata = JSON.parse(kv.store.get(legacyKey));
	delete legacyMetadata.resourceId;
	delete legacyMetadata.uploader;
	kv.store.set(legacyKey, JSON.stringify(legacyMetadata));

	const hide = await setHidden('0xQ9');
	assert.deepEqual(hide.body, {
		ok: true, resource: 'questions', id: '0xq9', hidden: true, matchedRows: 1, unreadableRows: 0, hiddenIds: ['0xq9'],
	});
	const audit = [...kv.store.entries()].find(([key]) => key.startsWith('ce-storage-audit:session-a:questions:0xq9:'));
	assert.equal(JSON.parse(audit[1]).event, 'storage_resource_hidden');
	assert.equal(JSON.parse(audit[1]).principal, OWNERSHIP_ADMIN);

	const listed = (await list()).items;
	assert.deepEqual(listed.find((item) => item.hidden), { hidden: true, metadata: { resource: 'questions', resourceId: '0xq9', hidden: true } });
	assert.deepEqual(listed.filter((item) => item.storageRef).map((item) => item.metadata.resourceId), ['0xq2']);
	// Soft hide: the stored record is still readable by its storage id.
	assert.equal((await read(first.body.id)).status, 200);
	// The author cannot re-upload a hidden id; an admin can, and it starts hidden.
	const reupload = await upload(OWNERSHIP_AUTHOR, ownedQuestion('Spam?', '0xq9'));
	assert.equal(reupload.status, 409);
	assert.equal(reupload.body.reason, 'storage_resource_id_hidden');
	assert.equal((await upload(OWNERSHIP_ADMIN, ownedQuestion('Spam?', '0xq9'))).status, 200);
	assert.equal((await list()).items.filter((item) => item.hidden).length, 2);
	// A version whose own flag the hide missed is still listed only as a marker.
	const missedKey = [...kv.store.keys()].find((key) => key.startsWith('ce-storage:session-a:questions:') &&
		JSON.parse(kv.store.get(key)).resourceId === '0xq9' && JSON.parse(kv.store.get(key)).uploader === OWNERSHIP_ADMIN);
	const missed = JSON.parse(kv.store.get(missedKey));
	delete missed.hidden;
	kv.store.set(missedKey, JSON.stringify(missed));
	assert.deepEqual((await list()).items.filter((item) => item.storageRef).map((item) => item.metadata.resourceId), ['0xq2']);

	const unhide = await setHidden('0xq9', false);
	assert.equal(unhide.body.matchedRows, 2);
	assert.deepEqual(unhide.body.hiddenIds, []);
	assert.equal((await list()).items.filter((item) => item.storageRef).length, 3);
	assert.equal((await upload(OWNERSHIP_AUTHOR, ownedQuestion('Spam?', '0xq9'))).status, 200);
});

test('hiding reads each legacy payload once and records its id for later scans', async () => {
	const { kv, upload, hide } = createOwnershipHarness();
	const stored = [];
	for (const id of ['0xq1', '0xq2', '0xq3']) stored.push((await upload(OWNERSHIP_AUTHOR, ownedQuestion('Legacy?', id))).body.id);
	// Uploads from before this release have no resourceId in their index row.
	for (const storageId of stored) {
		const key = `ce-storage:session-a:questions:${storageId}`;
		const metadata = JSON.parse(kv.store.get(key));
		delete metadata.resourceId;
		delete metadata.uploader;
		kv.store.set(key, JSON.stringify(metadata));
	}
	const payloadReads = [];
	const get = kv.get.bind(kv);
	kv.get = async (key) => {
		if (key.startsWith('ce-storage-payload:')) payloadReads.push(key);
		return get(key);
	};
	// One request writes each row once: KV refuses a second write of a key
	// within a second, which the harness's KV enforces.
	assert.equal((await hide('0xq1')).body.matchedRows, 1);
	assert.equal(payloadReads.length, 3);
	assert.deepEqual(stored.map((storageId) => JSON.parse(kv.store.get(`ce-storage:session-a:questions:${storageId}`)).resourceId),
		['0xq1', '0xq2', '0xq3']);
	// Later hides and unhides of other ids read only the index.
	assert.equal((await hide('0xq2')).body.matchedRows, 1);
	assert.equal((await hide('0xq1', false)).body.matchedRows, 1);
	assert.equal(payloadReads.length, 3);
});

test('a hide toggled again within a second asks the admin to retry', async () => {
	const { common, upload, list, hide } = createOwnershipHarness();
	assert.equal((await upload(OWNERSHIP_AUTHOR, ownedQuestion('Spam?', '0xq9'))).status, 200);
	assert.equal((await hide('0xq9')).status, 200);
	// Same second: KV refuses a second write of the hidden marker with 429.
	const again = await setCloudflareStorageResourceHidden({
		...common, body: { resource: 'questions', id: '0xq9', hidden: false }, actor: OWNERSHIP_ADMIN,
	});
	assert.equal(again.ok, false);
	assert.equal(again.status, 429);
	assert.match(again.error, /Try again in a moment/);
	// A moment later the unhide goes through.
	assert.equal((await hide('0xq9', false)).body.hiddenIds.length, 0);
	assert.equal((await list()).items.filter((item) => item.storageRef).length, 1);
});

test('hide requests validate the resource, id, and flag', async () => {
	const { common } = createOwnershipHarness();
	for (const [body, error] of [
		[{ resource: 'responses', id: 'q1', hidden: true }, /Only questions and surveys/],
		[{ resource: 'questions', id: 'bad id', hidden: true }, /Invalid questions id/],
		[{ resource: 'surveys', id: 's1', hidden: 'yes' }, /hidden must be true or false/],
	]) {
		const result = await setCloudflareStorageResourceHidden({ ...common, body, actor: OWNERSHIP_ADMIN });
		assert.equal(result.status, 400);
		assert.match(result.error, error);
	}
});


const createResponseReceiptFixture = ({ binding = true, maxKvValueBytes, encrypted = false, r2 = null } = {}) => {
  const kv = createMockKv();
  const env = { CE_STORAGE_INDEX_KV: kv, TOKEN_HMAC_SECRET: 'synthetic-receipt-secret', CE_STORAGE_ENVELOPE_KEK: 'fixture envelope key',
    ...(r2 ? { CE_STORAGE_R2: r2 } : {}) };
  // Answers queue an AI Views run only in sessions that run them automatically.
  let config = { ...(encrypted ? createEnvelopeConfig() : { storageProfile: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } } }),
    resultsAnalysis: { generationMode: 'automatic' } };
  let now = 1_000;
  if (binding) attachSessionCoordinator(env, next => { config = next; }, { now: () => now });
  const queued = [];
  const deps = { json, randomBytes: createSequenceRandomBytes(), now: () => now, maxKvValueBytes,
    enqueueResultsAnalysisAutoJob: async (args) => {
      if (!binding) { queued.push(args); return; }
      const result = await enqueueCoordinatedResultsAnalysisAutoJob(args);
      if (result.ok && !result.replayed) queued.push(args);
      return result;
    },
  };
  const upload = (requestId = 'answer:v1:operation:q1', data = { questionID: 'q1', answer: { value: 'Agree' } }, address = '0x1111111111111111111111111111111111111111') => storageRoute({
    path: '/storage/upload', method: 'POST', env, config, slug: 'session-a', uploaderAddress: address, authScopes: { storage: true }, baseHeaders: {}, deps,
    request: new Request('https://worker.example/storage/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resource: 'responses', requestId, data }),
    }),
  });
  const read = id => storageRoute({ path: '/storage/read', method: 'GET', env, config, slug: 'session-a', uploaderAddress: '', baseHeaders: {}, deps,
    request: new Request(`https://worker.example/storage/read?id=${id}`) });
  return { kv, env, queued, upload, read, advance: (ms) => { now += ms; } };
};

test('response receipts replay the stored reference without writes or another analysis job', async () => {
  const f = createResponseReceiptFixture();
  const first = await (await f.upload()).json();
  const snapshot = [...f.kv.store];
  const response = await f.upload();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...first, replayed: true });
  assert.deepEqual([...f.kv.store], snapshot);
  assert.equal(f.queued.length, 1);
  const conflict = await f.upload(undefined, { questionID: 'q1', answer: { value: 'Edited' } });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).reason, 'upload_request_conflict');
  assert.deepEqual([...f.kv.store], snapshot);
  const other = await (await f.upload(undefined, undefined, '0x2222222222222222222222222222222222222222')).json();
  assert.notEqual(other.id, first.id, 'receipt scope belongs to the authenticated participant');
});

test('pending response uploads wait, and an expired attempt writes its own storage id', async () => {
  const f = createResponseReceiptFixture();
  const put = f.kv.put;
  let failed = false;
  f.kv.put = async (key, value) => {
    if (!failed && key.startsWith('ce-storage:')) { failed = true; throw new Error('index unavailable'); }
    return put(key, value);
  };
  await assert.rejects(f.upload(), /index unavailable/);
  const orphanKey = [...f.kv.store.keys()][0];
  const pending = await f.upload();
  assert.equal(pending.status, 503);
  assert.equal((await pending.json()).reason, 'upload_in_progress');
  f.advance(120_001);
  const retried = await f.upload();
  assert.equal(retried.status, 200);
  const saved = await retried.json();
  // The first attempt might still be running, so its unpublished payload is
  // never rewritten; it stays unlisted because it has no index row.
  assert.notEqual(orphanKey, `ce-storage-payload:session-a:${saved.id}`);
  assert.equal(f.kv.store.has(orphanKey), true);
  assert.deepEqual([...f.kv.store.keys()].filter(key => key.startsWith('ce-storage:session-a:responses:')),
    [`ce-storage:session-a:responses:${saved.id}`]);
  assert.equal(f.queued.length, 1);
});

test('response upload receipts fail closed when coordination is unavailable', async () => {
  const f = createResponseReceiptFixture();
  f.env.CE_SESSION_COORDINATOR.get = () => ({ fetch: async () => { throw new Error('coordinator unavailable'); } });
  const response = await f.upload();
  assert.equal(response.status, 503);
  assert.equal(f.kv.store.size, 0);
  assert.equal(f.queued.length, 0);
});

for (const omitted of [['storageId'], ['createdAt'], ['storageId', 'createdAt']]) {
  test(`an execute receipt missing ${omitted.join(' and ')} cannot fall back to a provisional target`, async () => {
    const f = createResponseReceiptFixture();
    const get = f.env.CE_SESSION_COORDINATOR.get;
    f.env.CE_SESSION_COORDINATOR.get = id => {
      const stub = get(id);
      return { fetch: async (url, init) => {
        const response = await stub.fetch(url, init);
        if (!url.endsWith('/reserve') || !response.ok) return response;
        const body = await response.json();
        for (const field of omitted) delete body[field];
        return Response.json(body);
      } };
    };
    const response = await f.upload();
    assert.equal(response.status, 503);
    assert.equal(f.kv.store.size, 0);
    assert.equal(f.queued.length, 0);
  });
}

test('a lost settlement reply retries to the original saved response', async () => {
  const f = createResponseReceiptFixture();
  const get = f.env.CE_SESSION_COORDINATOR.get;
  let lost = false;
  f.env.CE_SESSION_COORDINATOR.get = (id) => {
    const stub = get(id);
    return { fetch: async (url, init) => {
      const response = await stub.fetch(url, init);
      if (!lost && new URL(url).pathname.endsWith('/settle')) { lost = true; throw new Error('lost reply'); }
      return response;
    } };
  };
  assert.equal((await f.upload()).status, 503);
  const snapshot = [...f.kv.store];
  const replay = await (await f.upload()).json();
  assert.equal(replay.replayed, true);
  assert.deepEqual([...f.kv.store], snapshot);
  assert.equal(f.queued.length, 1, 'the replay queues the saved response for analysis');
  assert.equal((await f.upload()).status, 200);
  assert.equal(f.queued.length, 1, 'another replay does not enqueue again');
});

test('legacy response uploads without a binding or a bounded request id retain their behavior', async () => {
  for (const [binding, requestId] of [[false, 'same-request'], [true, ''], [true, 'x'.repeat(201)]]) {
    const f = createResponseReceiptFixture({ binding });
    const first = await (await f.upload(requestId)).json();
    const second = await (await f.upload(requestId)).json();
    assert.notEqual(first.id, second.id);
    assert.equal(second.replayed, undefined);
    assert.equal(f.queued.length, 2);
  }
});


test('oversize response retries return the same validation failure without reserving a lease', async () => {
  const f = createResponseReceiptFixture({ maxKvValueBytes: 1024 });
  const data = { questionID: 'q1', answer: { value: 'x'.repeat(2000) } };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await f.upload(undefined, data);
    assert.equal(response.status, 413);
  }
  assert.equal(f.kv.store.size, 0);
  assert.equal(f.queued.length, 0);
  assert.equal(f.env.CE_SESSION_COORDINATOR.instances.size, 0);
});


for (const encrypted of [false, true]) for (const interrupted of ['index', 'settle']) {
  test(`${encrypted ? 'encrypted' : 'plaintext'} upload resumes after interruption before ${interrupted}`, async () => {
    const f = createResponseReceiptFixture({ encrypted });
    let fail = true;
    if (interrupted === 'index') {
      const put = f.kv.put;
      f.kv.put = async (key, value) => {
        if (fail && key.startsWith('ce-storage:session-a:responses:')) { fail = false; throw new Error('interrupted index'); }
        return put(key, value);
      };
      await assert.rejects(f.upload(), /interrupted index/);
    } else {
      const get = f.env.CE_SESSION_COORDINATOR.get;
      f.env.CE_SESSION_COORDINATOR.get = id => {
        const stub = get(id);
        return { fetch: async (url, init) => {
          if (fail && url.endsWith('/settle')) { fail = false; throw new Error('interrupted settlement'); }
          return stub.fetch(url, init);
        } };
      };
      assert.equal((await f.upload()).status, 503);
    }
    const payloadKeys = () => [...f.kv.store.keys()].filter(key => key.startsWith('ce-storage-payload:session-a:'));
    const indexKeys = () => [...f.kv.store.keys()].filter(key => key.startsWith('ce-storage:session-a:responses:'));
    const firstKey = payloadKeys()[0];
    const firstMetadata = JSON.parse(f.kv.store.get(firstKey)).metadata;
    const firstId = firstMetadata.id;
    const before = [...f.kv.store];
    f.advance(120001);
    const retried = await f.upload();
    assert.equal(retried.status, 200, await retried.clone().text());
    const result = await retried.json();
    // A published row is adopted unchanged; an unpublished target is never
    // rewritten, because its attempt might still be writing it.
    assert.equal(result.id === firstId, interrupted === 'settle');
    assert.equal(payloadKeys().length, interrupted === 'settle' ? 1 : 2); assert.equal(indexKeys().length, 1);
    assert.equal(JSON.parse(f.kv.store.get(indexKeys()[0])).createdAt, firstMetadata.createdAt);
    if (interrupted === 'settle') assert.deepEqual([...f.kv.store], before, 'published payloads are not rewritten');
    const read = await f.read(result.id);
    assert.equal(read.status, 200, await read.clone().text());
    assert.deepEqual(await read.json(), { questionID: 'q1', answer: { value: 'Agree' } });
    assert.equal(f.queued.length, 1);
  });
}

for (const useR2 of [true, false]) {
  test(`a superseded encrypted attempt that publishes late cannot change the retry's answer (R2 ${useR2})`, async () => {
    const r2 = useR2 ? createMockR2() : null;
    const f = createResponseReceiptFixture({ encrypted: true, r2 });
    const put = f.kv.put;
    let release, arrived;
    const stalled = new Promise(resolve => { arrived = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    let held = false;
    f.kv.put = async (key, value) => {
      if (!held && key.startsWith('ce-storage:session-a:responses:')) { held = true; arrived(); await gate; }
      return put(key, value);
    };
    // The first attempt writes its payload, then stalls past its lease.
    const late = f.upload();
    await stalled;
    f.advance(120_001);
    const retried = await f.upload();
    assert.equal(retried.status, 200, await retried.clone().text());
    const saved = await retried.json();
    const indexKey = `ce-storage:session-a:responses:${saved.id}`;
    const published = f.kv.store.get(indexKey);
    release();
    assert.equal((await late).status, 503);
    assert.equal(f.kv.store.get(indexKey), published, "the retry's row keeps its own envelope");
    const read = await f.read(saved.id);
    assert.equal(read.status, 200, await read.clone().text());
    assert.deepEqual(await read.json(), { questionID: 'q1', answer: { value: 'Agree' } });
    // The late attempt withdrew its own row and payload: one answer remains.
    assert.deepEqual([...f.kv.store.keys()].filter(key => key.startsWith('ce-storage:session-a:responses:')), [indexKey]);
    const payloads = useR2 ? [...r2.store.keys()] : [...f.kv.store.keys()].filter(key => key.startsWith('ce-storage-payload:'));
    assert.equal(payloads.length, 1);
    const replay = await (await f.upload()).json();
    assert.equal(replay.id, saved.id);
    assert.equal(replay.replayed, true);
    assert.equal(f.queued.length, 1);
  });
}

test('stored payload byte reads distinguish empty strings from missing payloads', async () => {
  const { readStoredCloudflarePayloadBytes } = await import('./storageRouteExecution.js');
  const index = createMockKv();
  const metadata = { id: CF_ID, resource: 'docsContext' };
  for (const payloadBase64url of ['', null, 7, undefined]) {
    await index.put(`ce-storage-payload:session-a:${CF_ID}`, JSON.stringify({ metadata, payloadBase64url }));
    const bytes = await readStoredCloudflarePayloadBytes({ env: {}, index, slug: 'session-a', metadata, strict: true });
    if (payloadBase64url === '') assert.deepEqual(bytes, new Uint8Array());
    else assert.equal(bytes, null);
  }
});

for (const useR2 of [false, true]) test(`metadata upload limits include encoded bytes and tag caps (R2 ${useR2})`, async () => {
  const kv = createMockKv();
  const env = { CE_STORAGE_INDEX_KV: kv, ...(useR2 ? { CE_STORAGE_R2: createMockR2() } : {}) };
  const config = { storageProfile: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } } };
  const upload = (tags) => storageRoute({ path: '/storage/upload', method: 'POST', env, config, slug: 'session-a',
    uploaderAddress: '0x00000000000000000000000000000000000000aa', baseHeaders: {},
    deps: { json, randomBytes: fixedRandomBytes, now: () => Date.parse('2026-10-28T00:00:00Z') },
    request: new Request('https://worker.example/storage/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resource: 'docsContext', data: 'small', contentType: 'text/plain', tags }) }),
  });
  const limit = 64 * 1024;
  const tags = Array.from({ length: 32 }, (_, index) => ({ name: `tag-${index}`, value: index < 31 ? 'é'.repeat(1024) : 'x' }));
  assert.equal((await upload(tags)).status, 200);
  const key = `ce-storage:session-a:docsContext:${CF_ID}`;
  tags[31].value = 'x'.repeat(limit - Buffer.byteLength(kv.store.get(key)) + 1);
  assert.ok(tags[31].value.length > 0 && tags[31].value.length <= 1024);
  assert.equal((await upload(tags)).status, 200);
  assert.equal(Buffer.byteLength(kv.store.get(key)), limit);
  const before = [...kv.store];
  const tooLarge = await upload(tags.map((tag, index) => index === 31 ? { ...tag, value: `${tag.value}x` } : tag));
  assert.equal(tooLarge.status, 413);
  assert.match((await tooLarge.json()).error, /metadata/i);
  assert.deepEqual([...kv.store], before);
  for (const invalidTags of [
    Array.from({ length: 33 }, () => ({ name: 'tag', value: 'value' })),
    [{ name: 'n'.repeat(65), value: 'value' }],
    [{ name: 'tag', value: 'v'.repeat(1025) }],
  ]) {
    const response = await upload(invalidTags);
    assert.equal(response.status, 413);
    assert.match((await response.json()).error, /tags/i);
    assert.deepEqual([...kv.store], before);
  }
  assert.equal((await upload([{ name: 'n'.repeat(64), value: 'v'.repeat(1024) }])).status, 200);
});

const membershipListingFixture = ({ count = 100, groups, check, conditions = false }) => {
  const rows = new Map(Array.from({ length: count }, (_, i) => {
    const id = `cf_membership_${i}`;
    const groupIds = groups(i);
    return [`ce-storage:session-a:docsContext:${id}`, JSON.stringify({ id, backend: 'cloudflare', resource: 'docsContext',
      ...(conditions ? { accessConditions: { match: 'any', conditions: [{ kind: 'worker_group', groupIds }] } } : { groupIds }) })];
  }));
  let calls = 0;
  const env = {
    CE_STORAGE_INDEX_KV: { get: async (key) => (Array.isArray(key) ? new Map(key.map((name) => [name, rows.get(name)])) : rows.get(key)), list: async () => ({ keys: [...rows.keys()].map((name) => ({ name })), list_complete: true }) },
    CE_SESSION_COORDINATOR: { idFromName: (name) => name, get: () => ({ fetch: async (_url, init) => {
      calls += 1;
      const result = check(JSON.parse(init.body).groupId);
      return Response.json(result, { status: result.status || 200 });
    } }) },
  };
  return { calls: () => calls, run: () => storageRoute({ path: '/storage/list', method: 'GET',
    request: new Request('https://worker.example/storage/list?resource=docsContext&limit=100'), env,
    config: { sessionId: WORKER_GROUP_SESSION_ID, storageProfile: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } } },
    slug: 'session-a', uploaderAddress: '0x0000000000000000000000000000000000000def', deps: { json },
  }) };
};

test('a listing checks each distinct group once across one hundred records and groups', async () => {
  const groupIds = Array.from({ length: 100 }, (_, i) => `group-${i}`);
  const fixture = membershipListingFixture({ groups: () => groupIds,
    check: (groupId) => groupId === 'group-99' ? { ok: true } : { ok: false, reason: 'worker_group_membership_denied' } });
  const response = await fixture.run();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).items.length, 100);
  assert.equal(fixture.calls(), 100);
  await fixture.run();
  assert.equal(fixture.calls(), 200, 'a later request must check current memberships again');
});

for (const conditions of [false, true]) test(`unavailable membership fails the entire listing page (conditions=${conditions})`, async () => {
  const fixture = membershipListingFixture({ count: 5, conditions, groups: (i) => [`group-${i}`],
    check: (groupId) => groupId === 'group-2' ? { ok: false, status: 503, reason: 'worker_group_coordination_unavailable' } : { ok: true } });
  const response = await fixture.run();
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.retryable, true);
  assert.equal(body.listComplete, undefined);
  assert.equal(body.items, undefined);
});

test('a real membership denial still omits its record', async () => {
  const fixture = membershipListingFixture({ count: 2, groups: (i) => [`group-${i}`],
    check: (groupId) => groupId === 'group-0' ? { ok: false, reason: 'worker_group_membership_denied' } : { ok: true } });
  const response = await fixture.run();
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.items.map((item) => item.storageRef.id), ['cf_membership_1']);
  assert.equal(body.listComplete, true);
});

// Allowed decides ANY and denied decides ALL. Only with neither is an outage the answer.
const policyAdmin = `0x${'a'.repeat(40)}`;
const policyOutsider = `0x${'b'.repeat(40)}`;
const groupRule = (...groupIds) => ({ kind: 'worker_group', groupIds });
const adminRule = { kind: 'worker_role', role: 'admin' };
const readWithPolicy = async (access, requesterAddress) => {
  const result = await authorizeCloudflareStorageResourceRead({
    env: {},
    slug: 'policy',
    resource: 'questions',
    requesterAddress,
    config: { slug: 'policy', adminAddress: policyAdmin, storageProfile: { backend: 'cloudflare', payloadAccessControl: access } },
    deps: {
      json,
      isWorkerGroupMember: async ({ groupId, requesterAddress: principal }) => (
        groupId === 'down' ? { ok: false, status: 503, reason: 'worker_group_membership_unavailable' }
          : groupId === 'member' ? { ok: true, principal }
            : { ok: false, status: 403, reason: 'worker_group_membership_denied' }
      ),
    },
  });
  return result.ok ? 200 : result.response.status;
};
const openAccess = { gate: 'none', encryption: 'none' };
for (const [label, match, conditions, requester, expected] of [
  ['ANY: an outage and a grant', 'any', [groupRule('down'), adminRule], policyAdmin, 200],
  ['ANY: an outage and a denial', 'any', [groupRule('down'), adminRule], policyOutsider, 503],
  ['ANY: only denials', 'any', [groupRule('other'), adminRule], policyOutsider, 403],
  ['ALL: an outage and a denial', 'all', [groupRule('down'), adminRule], policyOutsider, 403],
  ['ALL: an outage and a grant', 'all', [groupRule('down'), adminRule], policyAdmin, 503],
  ['ALL: only grants', 'all', [groupRule('member'), adminRule], policyAdmin, 200],
]) {
  test(`an access policy reads the same in either order: ${label}`, async () => {
    for (const ordered of [conditions, [...conditions].reverse()]) {
      assert.equal(await readWithPolicy({ ...openAccess, accessConditions: { match, conditions: ordered } }, requester), expected);
    }
  });
}

test('an SBT rule the chain can’t answer is an outage to retry, not a denial', async () => {
  const sbtRule = { kind: 'sbt_onchain', contract: `0x${'c'.repeat(40)}`, chainId: 31337 };
  const read = async (deps) => {
    const result = await authorizeCloudflareStorageResourceRead({
      env: {},
      slug: 'policy',
      resource: 'questions',
      requesterAddress: policyOutsider,
      config: {
        slug: 'policy',
        adminAddress: policyAdmin,
        storageProfile: { backend: 'cloudflare', payloadAccessControl: { ...openAccess, accessConditions: { match: 'any', conditions: [sbtRule] } } },
      },
      deps: { json, resolveRpcUrlListForGate: () => ['https://rpc.example.test'], ...deps },
    });
    return result.ok ? 200 : result.response.status;
  };
  assert.equal(await read({ checkSbtGate: async () => true }), 200);
  assert.equal(await read({ checkSbtGate: async () => false }), 403);
  assert.equal(await read({ checkSbtGate: async () => null }), 503);
  assert.equal(await read({ checkSbtGate: async () => true, resolveRpcUrlListForGate: () => [] }), 503);
});
for (const [label, groupIds, expected] of [
  ['an outage and a membership', ['down', 'member'], 200],
  ['an outage and a non-member', ['down', 'other'], 503],
  ['only non-members', ['other', 'another'], 403],
]) {
  test(`one group rule and a group gate read the same in either order: ${label}`, async () => {
    for (const ordered of [groupIds, [...groupIds].reverse()]) {
      const rule = { match: 'any', conditions: [groupRule(...ordered)] };
      assert.equal(await readWithPolicy({ ...openAccess, accessConditions: rule }, policyOutsider), expected);
      assert.equal(await readWithPolicy({ gate: 'group_gate', encryption: 'none', groupIds: ordered }, policyOutsider), expected);
    }
  });
}

test('ordinary storage lists cannot hide a newer revision behind a successful partial read', async () => {
  const slug = 'session-a', resource = 'questions';
  const ids = ['old-question', 'new-question'];
  const keys = ids.map(id => ({ name: `ce-storage:${slug}:${resource}:${id}` }));
  const metadata = id => JSON.stringify({ backend: 'cloudflare', resource, id, resourceId: 'q1', uploadAuthority: 'admin' });
  const read = (latest, list = () => ({ keys, list_complete: true })) => storageRoute({
    path: '/storage/list', method: 'GET', slug,
    env: { CE_STORAGE_INDEX_KV: {
      list: async opts => opts.prefix.startsWith('ce-storage-hidden:') ? { keys: [], list_complete: true } : list(opts),
      get: async names => new Map(names.map(name => [name, name === keys[0].name ? metadata(ids[0]) : latest])),
    } },
    config: { storageProfile: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } } },
    request: new Request('https://worker.example/storage/list?resource=questions&cursor=offset'), deps: { json },
  });
  for (const latest of [null, 'not json', '{}', metadata(ids[0])]) {
    const response = await read(latest);
    assert.equal(response.status, 503, await response.clone().text());
  }
  for (const list of [() => ({}), () => { throw new Error('provider offline'); },
    ({ cursor }) => ({ keys, list_complete: false, cursor })]) {
    const response = await read(metadata(ids[1]), list);
    assert.equal(response.status, 503);
  }
  const recovered = await read(metadata(ids[1]));
  assert.deepEqual((await recovered.json()).items.map(row => row.storageRef.id), ids);
});

test('docsContext listings and withdrawn response uploads tolerate stale KV list entries after deletion', async () => {
  const slug = 'session-a';
  const liveDocKey = `ce-storage:${slug}:docsContext:doc-live`;
  const vanishedDocKey = `ce-storage:${slug}:docsContext:doc-gone`;
  const liveDocMeta = JSON.stringify({ backend: 'cloudflare', resource: 'docsContext', id: 'doc-live', contextSource: true });
  const docList = await storageRoute({
    path: '/storage/list',
    method: 'GET',
    slug,
    env: {
      CE_STORAGE_INDEX_KV: {
        list: async (opts) => opts.prefix.startsWith('ce-storage-hidden:')
          ? { keys: [], list_complete: true }
          : { keys: [{ name: vanishedDocKey }, { name: liveDocKey }], list_complete: true },
        get: async (names) => new Map(names.map((name) => [name, name === liveDocKey ? liveDocMeta : null])),
      },
    },
    config: { storageProfile: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } } },
    request: new Request('https://worker.example/storage/list?resource=docsContext&contextSource=1'),
    deps: { json },
  });
  assert.equal(docList.status, 200);
  assert.deepEqual((await docList.json()).items.map((row) => row.storageRef.id), ['doc-live']);

  const f = createResponseReceiptFixture({ encrypted: true });
  const put = f.kv.put;
  let release;
  let arrived;
  let withdrawnKey = '';
  let held = false;
  const stalled = new Promise((resolve) => { arrived = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  f.kv.put = async (key, value, options) => {
    if (!held && key.startsWith(`ce-storage:${slug}:responses:`)) {
      held = true;
      withdrawnKey = key;
      arrived();
      await gate;
    }
    return put(key, value, options);
  };
  const late = f.upload();
  await stalled;
  f.advance(120_001);
  const retried = await f.upload();
  assert.equal(retried.status, 200);
  const saved = await retried.json();
  release();
  assert.equal((await late).status, 503);

  // Simulate Cloudflare KV list() still showing the deleted superseded key for ~60s while get() returns null.
  const responder = '0x1111111111111111111111111111111111111111';
  const realList = f.kv.list.bind(f.kv);
  const staleIndex = {
    ...f.kv,
    list: async (opts) => {
      const listed = await realList(opts);
      if (opts?.prefix === `ce-storage:${slug}:responses:`) {
        return {
          ...listed,
          keys: [...listed.keys, { name: withdrawnKey, metadata: { responder } }],
        };
      }
      return listed;
    },
  };
  const staleEnv = { ...f.env, CE_STORAGE_INDEX_KV: staleIndex };
  const cfg = { storageProfile: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } } };
  const respList = await storageRoute({
    path: '/storage/list', method: 'GET', slug, env: staleEnv, config: cfg,
    request: new Request('https://worker.example/storage/list?resource=responses'), deps: { json },
  });
  assert.equal(respList.status, 200, await respList.clone().text());
  assert.deepEqual((await respList.json()).items.map((row) => row.storageRef.id), [saved.id]);
  const latestRows = await listLatestResponseRows({
    env: staleEnv, index: staleIndex, slug, sessionId: '', budget: createResultsAnalysisScanBudget(),
  });
  assert.deepEqual(latestRows.map((row) => row.metadata?.id), [saved.id]);
  const fullStrictRows = await listCloudflareMetadataRows({
    env: staleEnv, index: staleIndex, slug, resource: 'responses', budget: createResultsAnalysisScanBudget(), strict: true,
  });
  assert.deepEqual(fullStrictRows.map((row) => row.metadata?.id), [saved.id]);
});

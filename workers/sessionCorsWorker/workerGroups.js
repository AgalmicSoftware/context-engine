import { callSessionConfigCoordinator, logCoordinatorFailure } from './sessionConfigAuthority.js';
import { SESSION_COORDINATOR_UNAVAILABLE } from '../../shared/sessionCoordinatorBusy.mjs';
import { normalizeWorkerGroupUrl } from '../../shared/workerGroupUrl.mjs';
import {
	normalizeWorkerSessionSlug,
	sessionSlugStorageKey,
	validateInboundWorkerSessionSlug,
} from './sessionSlugResolution.js';
import { resolveCanonicalWorkerSessionIdHex } from './sessionConfigMutation.js';
import { workerConfigAllowsAnonymousGroupDiscovery } from '../shared/workerConfigModeValidation.mjs';
import { toStr } from './stringCoercion.js';
import {
	WORKER_GROUP_JOIN_REFUSED,
	WORKER_GROUP_MEMBER_CEILING_MAX,
} from '../../shared/workerGroupJoin.mjs';
import { WORKER_GROUP_ADMINS_MAX, isWorkerGroupAdmin, readWorkerGroupAdminAddresses } from '../../shared/workerGroupAdmins.mjs';
import { validateSessionAgent } from '../../shared/sessionAgent.mjs';

const trim = (value) => toStr(value).trim();
const isObj = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

// Public URL, One-use URLs, Group Password and Admin adds members.
export const WORKER_GROUP_JOIN_MODES = Object.freeze({
	OPEN: 'open',
	ONE_USE: 'one_use',
	GROUP_PASSWORD: 'group_password',
	ADMIN_ADD: 'admin_add',
});

export const WORKER_GROUP_MEMBER_VISIBILITY = Object.freeze({
	ADMIN_ONLY: 'admin_only',
	MEMBERS: 'members',
	SESSION: 'session',
});

// Who may end a membership, like an SBT's burn auth: admins, the member, both or neither.
export const WORKER_GROUP_REMOVAL_AUTH = Object.freeze({
	BOTH: 'both',
	ADMIN_ONLY: 'admin_only',
	MEMBER_ONLY: 'member_only',
	NEITHER: 'neither',
});

export const DEFAULT_WORKER_GROUP_MAX_GROUPS_PER_SESSION = 100;
export const MAX_WORKER_GROUP_IMAGE_URL_LENGTH = 2048;
export const MAX_WORKER_GROUP_DOCUMENT_URLS = 10;
export const MAX_WORKER_GROUP_TAGS = 20;
export const MAX_WORKER_GROUP_TAG_LENGTH = 64;
export const MAX_WORKER_GROUP_ID_LENGTH = 80;
export const MAX_WORKER_GROUP_SESSION_SLUG_LENGTH = 128;
export const DEFAULT_WORKER_GROUP_MEMBER_PAGE_SIZE = 250;
export const MAX_WORKER_GROUP_MEMBER_PAGE_SIZE = 250;
const WORKER_GROUPS_FRESH_BOOTSTRAP_SENTINEL = 'fresh-template-v2';

const JOIN_MODE_SET = new Set(Object.values(WORKER_GROUP_JOIN_MODES));

// The session's most members in any group: its setting, or 0 when it sets none.
export const resolveWorkerGroupMemberCeiling = (value) =>
	(Number.isSafeInteger(value) && value >= 1 && value <= WORKER_GROUP_MEMBER_CEILING_MAX ? value : 0);

// The most members a group may have: the lower of its own limit and the session's ceiling, or 0 for neither.
export const effectiveWorkerGroupMemberLimit = (memberLimit, ceiling) => {
	const own = Number.isSafeInteger(memberLimit) && memberLimit > 0 ? memberLimit : 0;
	return own && ceiling ? Math.min(own, ceiling) : own || ceiling;
};

export const normalizeWorkerGroupId = (value) => {
	const normalized = trim(value).toLowerCase();
	if (!normalized || normalized.length > MAX_WORKER_GROUP_ID_LENGTH) return '';
	if (!/^[a-z0-9][a-z0-9._-]*$/.test(normalized)) return '';
	return normalized;
};

// Whether a group shows in group lists to people who aren't its members. A
// Public URL ('open') group does: anyone may join it. A group stored before
// the setting existed keeps the visibility it had, open or not: listed only
// when its members were visible to the whole session.
export const resolveWorkerGroupListed = ({ joinMode, memberVisibility, listed } = {}) =>
	typeof listed === 'boolean'
		? listed || joinMode === WORKER_GROUP_JOIN_MODES.OPEN
		: memberVisibility === WORKER_GROUP_MEMBER_VISIBILITY.SESSION;

export const isAddressShapedWorkerGroupId = (value) => /^0x[0-9a-f]{40}$/i.test(trim(value));

const encodedPrincipalKeyPart = (value) =>
	btoa(trim(value || 'id'))
		.replace(/\+/g, '-')
		.replace(/\//g, '_')
		.replace(/=+$/g, '') || 'id';

const canonicalSessionIdKeyPart = (value) => {
	const canonicalSessionId = resolveCanonicalWorkerSessionIdHex({ sessionId: value });
	if (!canonicalSessionId) return '';
	const hex = canonicalSessionId.slice(2);
	let binary = '';
	for (let index = 0; index < hex.length; index += 2) {
		binary += String.fromCharCode(Number.parseInt(hex.slice(index, index + 2), 16));
	}
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
};

const canonicalWorkerGroupSessionSlug = (value) => {
	const validated = validateInboundWorkerSessionSlug(value);
	if (!validated.ok) return '';
	const slug = sessionSlugStorageKey(validated.slug);
	return slug.length <= MAX_WORKER_GROUP_SESSION_SLUG_LENGTH ? slug : '';
};

const nowIso = (deps = {}) => new Date(deps.now?.() || Date.now()).toISOString();

const parsePositiveInt = (value, fallback) => {
	const parsed = Number.parseInt(trim(value), 10);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const resolveWorkerGroupMemberPageRequest = ({ cursor, limit } = {}) => {
	const normalizedCursor = cursor == null ? '' : cursor;
	const normalizedLimit = limit == null || limit === '' ? DEFAULT_WORKER_GROUP_MEMBER_PAGE_SIZE : Number(limit);
	if (
		typeof normalizedCursor !== 'string' ||
		normalizedCursor.length > 1024 ||
		!Number.isSafeInteger(normalizedLimit) ||
		normalizedLimit < 1 ||
		normalizedLimit > MAX_WORKER_GROUP_MEMBER_PAGE_SIZE
	) {
		return {
			ok: false,
			status: 400,
			reason: 'worker_group_member_page_invalid',
		};
	}
	return {
		ok: true,
		cursor: normalizedCursor,
		limit: normalizedLimit,
	};
};

const WORKER_GROUP_MEMBER_CURSOR_PREFIX = 'wg2:';

const decodeWorkerGroupMemberCursor = (cursor = '') => {
	if (!cursor.startsWith(WORKER_GROUP_MEMBER_CURSOR_PREFIX)) {
		return { source: 'canonical', cursor };
	}
	const encoded = cursor.slice(WORKER_GROUP_MEMBER_CURSOR_PREFIX.length);
	const separatorIndex = encoded.indexOf(':');
	const source = encoded.slice(0, separatorIndex);
	if (separatorIndex < 0 || source !== 'canonical') {
		throw new Error('Worker group member cursor is invalid.');
	}
	return {
		source,
		cursor: encoded.slice(separatorIndex + 1),
	};
};

const encodeWorkerGroupMemberCursor = (source, cursor = '') => `${WORKER_GROUP_MEMBER_CURSOR_PREFIX}${source}:${cursor}`;

export const resolveWorkerGroupCaps = (env = {}) => ({
	maxGroupsPerSession: parsePositiveInt(env.CE_WORKER_GROUP_MAX_GROUPS_PER_SESSION, DEFAULT_WORKER_GROUP_MAX_GROUPS_PER_SESSION),
});

export const resolveWorkerGroupsKv = (env = {}) =>
	env.CE_WORKER_GROUPS_KV || env.GROUP_KV || env.CE_STORAGE_INDEX_KV || env.STORAGE_INDEX_KV || env.STORAGE_KV || null;

const resolveWorkerGroupStore = (env = {}) => {
	const kv = resolveWorkerGroupsKv(env);
	if (kv && typeof kv.get === 'function' && typeof kv.put === 'function') return { kind: 'kv', store: kv };
	return null;
};

const workerGroupIdentityKeyPrefix = ({ slug, sessionId }) => {
	const canonicalSlug = canonicalWorkerGroupSessionSlug(slug);
	const sessionIdPart = canonicalSessionIdKeyPart(sessionId);
	if (!canonicalSlug || !sessionIdPart) {
		throw new Error('Worker group session identity is invalid.');
	}
	return `${canonicalSlug}:${sessionIdPart}`;
};

export const workerGroupBackupPrefixes = ({ slug, sessionId }) => (
  ['ce-worker-group', 'ce-worker-group-index', 'ce-worker-group-member', 'ce-worker-group-principal']
    .map((prefix) => `${prefix}:${workerGroupIdentityKeyPrefix({ slug, sessionId })}:`)
);

const workerGroupRecordMatchesIdentity = ({ row, slug, sessionId }) => {
	const canonicalSlug = canonicalWorkerGroupSessionSlug(slug);
	const canonicalSessionId = resolveCanonicalWorkerSessionIdHex({ sessionId });
	return (
		isObj(row) &&
		!!canonicalSlug &&
		!!canonicalSessionId &&
		trim(row.sessionSlug) === canonicalSlug &&
		resolveCanonicalWorkerSessionIdHex({ sessionId: row.sessionId }) === canonicalSessionId
	);
};

const groupKey = ({ slug, sessionId, groupId }) =>
	`ce-worker-group:${workerGroupIdentityKeyPrefix({ slug, sessionId })}:${normalizeWorkerGroupId(groupId)}`;
const groupPrefix = ({ slug, sessionId }) => `ce-worker-group:${workerGroupIdentityKeyPrefix({ slug, sessionId })}:`;
const groupIndexKey = ({ slug, sessionId, groupId }) =>
	`ce-worker-group-index:${workerGroupIdentityKeyPrefix({ slug, sessionId })}:${normalizeWorkerGroupId(groupId)}`;
const groupIndexPrefix = ({ slug, sessionId }) => `ce-worker-group-index:${workerGroupIdentityKeyPrefix({ slug, sessionId })}:`;
const memberKey = ({ slug, sessionId, groupId, principalKey }) =>
	`ce-worker-group-member:${workerGroupIdentityKeyPrefix({ slug, sessionId })}:${normalizeWorkerGroupId(groupId)}:${encodedPrincipalKeyPart(principalKey)}`;
const memberIndexKey = ({ slug, sessionId, principalKey, groupId }) =>
	`ce-worker-group-principal:${workerGroupIdentityKeyPrefix({ slug, sessionId })}:${encodedPrincipalKeyPart(principalKey)}:${normalizeWorkerGroupId(groupId)}`;
const memberPrefix = ({ slug, sessionId, groupId }) =>
	`ce-worker-group-member:${workerGroupIdentityKeyPrefix({ slug, sessionId })}:${normalizeWorkerGroupId(groupId)}:`;

const legacyGroupKey = ({ slug, groupId }) => `ce-worker-group:${sessionSlugStorageKey(slug)}:${normalizeWorkerGroupId(groupId)}`;
const legacyGroupPrefix = ({ slug }) => `ce-worker-group:${sessionSlugStorageKey(slug)}:`;
const legacyGroupIndexKey = ({ slug, groupId }) => `ce-worker-group-index:${sessionSlugStorageKey(slug)}:${normalizeWorkerGroupId(groupId)}`;
const legacyGroupIndexPrefix = ({ slug }) => `ce-worker-group-index:${sessionSlugStorageKey(slug)}:`;
const jsonResponse = (deps, body, status, headers) =>
	deps?.json?.(body, status, headers) || new Response(JSON.stringify(body), { status, headers });

const normalizeJoinMode = (value) => {
	const mode = trim(value || WORKER_GROUP_JOIN_MODES.ADMIN_ADD).toLowerCase();
	if (Object.values(WORKER_GROUP_JOIN_MODES).includes(mode)) return mode;
	return '';
};

const normalizeMemberVisibility = (value) => {
	const visibility = trim(value || WORKER_GROUP_MEMBER_VISIBILITY.ADMIN_ONLY).toLowerCase();
	if (Object.values(WORKER_GROUP_MEMBER_VISIBILITY).includes(visibility)) return visibility;
	return '';
};

// A group stored before the setting existed keeps the rule every group had then: both.
const normalizeRemovalAuth = (value) => {
	const auth = trim(value || WORKER_GROUP_REMOVAL_AUTH.BOTH).toLowerCase();
	if (Object.values(WORKER_GROUP_REMOVAL_AUTH).includes(auth)) return auth;
	return '';
};

const REMOVERS_BY_REMOVAL_AUTH = Object.freeze({
	[WORKER_GROUP_REMOVAL_AUTH.BOTH]: ['admin', 'member'],
	[WORKER_GROUP_REMOVAL_AUTH.ADMIN_ONLY]: ['admin'],
	[WORKER_GROUP_REMOVAL_AUTH.MEMBER_ONLY]: ['member'],
	[WORKER_GROUP_REMOVAL_AUTH.NEITHER]: [],
});

/** Why a group's setting stops this remover ('admin' or 'member') ending a membership, or '' if it doesn't. */
export const workerGroupRemovalRefusal = (removalAuth, remover) => {
	if ((REMOVERS_BY_REMOVAL_AUTH[normalizeRemovalAuth(removalAuth)] || []).includes(remover)) return '';
	return remover === 'member' ? 'worker_group_leave_denied' : 'worker_group_removal_denied';
};

const normalizeImageUrl = (value) => {
	const raw = trim(value);
	if (!raw) return { ok: true, value: '' };
	if (raw.length > MAX_WORKER_GROUP_IMAGE_URL_LENGTH) return { ok: false };
	const normalized = normalizeWorkerGroupUrl(raw);
	return normalized === null ? { ok: false } : { ok: true, value: normalized };
};

const normalizeGroupTags = (value) => {
	if (value == null) return { ok: true, value: [] };
	if (!Array.isArray(value) || value.length > MAX_WORKER_GROUP_TAGS) return { ok: false };
	const tags = [];
	const seen = new Set();
	for (const candidate of value) {
		if (typeof candidate !== 'string') return { ok: false };
		const tag = trim(candidate);
		if (!tag || tag.length > MAX_WORKER_GROUP_TAG_LENGTH) return { ok: false };
		const key = tag.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		tags.push(tag);
	}
	return { ok: true, value: tags };
};

const normalizeGroupDocumentUrls = (value) => {
	if (value == null) return { ok: true, value: [] };
	if (!Array.isArray(value) || value.length > MAX_WORKER_GROUP_DOCUMENT_URLS) return { ok: false };
	const documentURLs = [];
	const seen = new Set();
	for (const candidate of value) {
		if (typeof candidate !== 'string') return { ok: false };
		const normalized = normalizeImageUrl(candidate);
		if (!normalized.ok || !normalized.value) return { ok: false };
		if (seen.has(normalized.value)) continue;
		seen.add(normalized.value);
		documentURLs.push(normalized.value);
	}
	return { ok: true, value: documentURLs };
};

const normalizeGroupMemberLimit = (value) => {
	if (value == null || value === '' || Number(value) === 0) return { ok: true, value: 0 };
	const memberLimit = Number(value);
	if (!Number.isSafeInteger(memberLimit) || memberLimit < 1 || memberLimit > WORKER_GROUP_MEMBER_CEILING_MAX) {
		return { ok: false };
	}
	return { ok: true, value: memberLimit };
};

const normalizeGroupJoinEndsAt = (value, deps = {}, { allowPast = false } = {}) => {
	const raw = trim(value);
	if (!raw) return { ok: true, value: '' };
	const timestamp = Date.parse(raw);
	const now = Number(deps.now?.() || Date.now());
	if (!Number.isFinite(timestamp) || (!allowPast && timestamp <= now)) return { ok: false };
	return { ok: true, value: new Date(timestamp).toISOString() };
};

const normalizeEvmAddress = (value, deps = {}) => {
	const address = trim(value);
	if (typeof deps.isAddress === 'function' && !deps.isAddress(address)) return '';
	if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return '';
	if (typeof deps.getAddress === 'function') {
		try {
			const normalized = trim(deps.getAddress(address));
			if (/^0x[0-9a-fA-F]{40}$/.test(normalized)) return normalized;
		} catch {
			return '';
		}
	}
	return address.toLowerCase();
};

// A group's admins as given: valid addresses, each once, at most the shared maximum.
const normalizeGroupAdminAddresses = (value, deps = {}) => {
	if (!Array.isArray(value)) return { ok: false, reason: 'invalid_group_admin_address' };
	const admins = [];
	for (const entry of value) {
		const address = normalizeEvmAddress(entry, deps);
		if (!address) return { ok: false, reason: 'invalid_group_admin_address' };
		if (!admins.some((admin) => admin.toLowerCase() === address.toLowerCase())) admins.push(address);
	}
	if (admins.length > WORKER_GROUP_ADMINS_MAX) return { ok: false, reason: 'too_many_group_admins' };
	return { ok: true, value: admins };
};

const normalizePrincipalId = (value) => {
	const id = trim(value);
	if (!id || id.length > 180) return '';
	if (!/^[A-Za-z0-9:_@./=-]+$/.test(id)) return '';
	return id;
};

const principalKeyFor = (kind, value) => {
	const normalizedValue = trim(value);
	const keyValue = kind === 'evm_address' || kind === 'passkey_account' ? normalizedValue.toLowerCase() : normalizedValue;
	return `${kind}:${keyValue}`;
};

export const normalizeWorkerGroupPrincipal = (input, deps = {}) => {
	if (typeof input === 'string') {
		const address = normalizeEvmAddress(input, deps);
		if (!address) return { ok: false, reason: 'invalid_principal' };
		return {
			ok: true,
			principal: { kind: 'evm_address', address },
			key: principalKeyFor('evm_address', address),
		};
	}
	if (!isObj(input)) return { ok: false, reason: 'invalid_principal' };
	const kind = trim(input.kind || input.type).toLowerCase();
	if (kind === 'passkey_account' || kind === 'evm_address') {
		const address = normalizeEvmAddress(input.address || input.account || input.id, deps);
		if (!address) return { ok: false, reason: 'invalid_principal_address' };
		return {
			ok: true,
			principal: { kind, address },
			key: principalKeyFor(kind, address),
		};
	}
	if (kind === 'telegram') {
		const principalId = normalizePrincipalId(input.principalId || input.id);
		if (!principalId) return { ok: false, reason: 'invalid_telegram_principal' };
		return {
			ok: true,
			principal: { kind, principalId },
			key: principalKeyFor(kind, principalId),
		};
	}
	if (kind === 'agent') {
		const grantId = normalizePrincipalId(input.grantId || input.id);
		if (!grantId) return { ok: false, reason: 'invalid_agent_principal' };
		return {
			ok: true,
			principal: { kind, grantId },
			key: principalKeyFor(kind, grantId),
		};
	}
	return { ok: false, reason: 'unsupported_principal_kind' };
};

export const resolveWorkerGroupPrincipal = ({ requesterAddress, deps = {} } = {}) => {
	// Retained HTTP clients authenticate with SIWE. Historical transport kinds
	// remain readable only through an explicit principal and keep their old keys.
	if (requesterAddress) return normalizeWorkerGroupPrincipal({ kind: 'evm_address', address: requesterAddress }, deps);
	return { ok: false, reason: 'missing_principal' };
};

export const createWorkerGroupId = (deps = {}) => {
	const supplied = trim(deps.randomUUID?.());
	if (supplied) {
		const normalized = normalizeWorkerGroupId(supplied);
		if (normalized) return normalized;
		throw new Error('Generated worker group id is invalid.');
	}
	const cryptoImpl = deps.crypto || globalThis.crypto;
	if (typeof cryptoImpl?.randomUUID === 'function') {
		const normalized = normalizeWorkerGroupId(cryptoImpl.randomUUID());
		if (normalized) return normalized;
	}
	const bytes = new Uint8Array(16);
	const getRandomValues = deps.getRandomValues || cryptoImpl?.getRandomValues?.bind(cryptoImpl);
	if (typeof getRandomValues !== 'function') throw new Error('Secure randomness is required for worker group ids.');
	getRandomValues(bytes);
	return Array.from(bytes)
		.map((byte) => byte.toString(16).padStart(2, '0'))
		.join('');
};

const normalizeGroupPatch = ({ input = {}, actorPrincipal, existing = null, deps = {} } = {}) => {
	const joinMode = normalizeJoinMode(input.joinMode || existing?.joinMode);
	if (!joinMode) return { ok: false, status: 400, reason: 'invalid_join_mode' };
	const memberVisibility = normalizeMemberVisibility(input.memberVisibility || existing?.memberVisibility);
	if (!memberVisibility) return { ok: false, status: 400, reason: 'invalid_member_visibility' };
	if (Object.prototype.hasOwnProperty.call(input, 'listed') && typeof input.listed !== 'boolean') {
		return { ok: false, status: 400, reason: 'invalid_group_listed' };
	}
	// Stored only as chosen; an open group's forced listing applies on read, so
	// it doesn't stick if the group later stops being open. A new group always
	// stores it, so only groups from before the setting read the old rule.
	const listed = Object.prototype.hasOwnProperty.call(input, 'listed')
		? input.listed
		: existing
			? existing.listed
			: memberVisibility === WORKER_GROUP_MEMBER_VISIBILITY.SESSION;
	const removalAuth = normalizeRemovalAuth(input.removalAuth || existing?.removalAuth);
	if (!removalAuth) return { ok: false, status: 400, reason: 'invalid_removal_auth' };
	const label = trim(input.label || existing?.label);
	if (!label || label.length > 120) return { ok: false, status: 400, reason: 'invalid_group_label' };
	const description = trim(input.description ?? existing?.description);
	if (description.length > 500) return { ok: false, status: 400, reason: 'invalid_group_description' };
	const imageUrlResult = normalizeImageUrl(input.imageUrl ?? existing?.imageUrl);
	if (!imageUrlResult.ok) return { ok: false, status: 400, reason: 'invalid_group_image_url' };
	const tagsResult = normalizeGroupTags(input.tags ?? existing?.tags);
	if (!tagsResult.ok) return { ok: false, status: 400, reason: 'invalid_group_tags' };
	const documentUrlsResult = normalizeGroupDocumentUrls(input.documentURLs ?? existing?.documentURLs);
	if (!documentUrlsResult.ok) return { ok: false, status: 400, reason: 'invalid_group_document_urls' };
	const memberLimitResult = normalizeGroupMemberLimit(
		Object.prototype.hasOwnProperty.call(input, 'memberLimit') ? input.memberLimit : existing?.memberLimit,
	);
	if (!memberLimitResult.ok) return { ok: false, status: 400, reason: 'invalid_group_member_limit' };
	const joinEndsAtResult = Object.prototype.hasOwnProperty.call(input, 'joinEndsAt')
		? normalizeGroupJoinEndsAt(input.joinEndsAt, deps, { allowPast: !!existing })
		: { ok: true, value: trim(existing?.joinEndsAt) };
	if (!joinEndsAtResult.ok) return { ok: false, status: 400, reason: 'invalid_group_join_end' };
	// A saved group keeps its admins. A new one takes those it names, or the one a site from before
	// groups had several names, or else whoever makes it.
	const requestedAdmins = Object.prototype.hasOwnProperty.call(input, 'adminAddresses')
		? input.adminAddresses
		: existing
			? readWorkerGroupAdminAddresses(existing)
			: [trim(input.adminAddress)].filter(Boolean);
	const adminsResult = normalizeGroupAdminAddresses(
		!existing && Array.isArray(requestedAdmins) && !requestedAdmins.length
			? [actorPrincipal?.address].filter(Boolean)
			: requestedAdmins,
		deps,
	);
	if (!adminsResult.ok) return { ok: false, status: 400, reason: adminsResult.reason };
	// The group's own agent: the Session Agent's setting, kept with the group so
	// its admins change it as they change the group. Null takes it away.
	const agentResult = Object.prototype.hasOwnProperty.call(input, 'agent')
		? validateSessionAgent(input.agent)
		: { ok: true, value: existing?.agent };
	if (!agentResult.ok) return { ok: false, status: 400, reason: 'invalid_group_agent' };
	// Kept for what a group may one day hold; no Worker stores a value it can't read.
	if (input.treasury != null) return { ok: false, status: 400, reason: 'group_treasury_unavailable' };
	const updatedAt = nowIso(deps);
	return {
		ok: true,
		patch: {
			label,
			description: description || undefined,
			imageUrl: imageUrlResult.value || undefined,
			tags: tagsResult.value.length ? tagsResult.value : undefined,
			documentURLs: documentUrlsResult.value.length ? documentUrlsResult.value : undefined,
			memberLimit: memberLimitResult.value || undefined,
			joinEndsAt: joinEndsAtResult.value || undefined,
			adminAddresses: adminsResult.value.length ? adminsResult.value : undefined,
			agent: agentResult.value || undefined,
			// Saved as the list from now on.
			adminAddress: undefined,
			joinMode,
			memberVisibility,
			listed: typeof listed === 'boolean' ? listed : undefined,
			removalAuth,
			updatedAt,
			...(existing
				? {}
				: {
						createdBy: actorPrincipal,
						createdAt: updatedAt,
					}),
		},
	};
};

const kvGetJsonStrict = async (kv, key) => {
	const raw = await kv.get(key);
	if (raw == null) return null;
	if (typeof raw === 'string') {
		const parsed = JSON.parse(raw);
		if (!isObj(parsed)) throw new Error('Worker group KV record is malformed.');
		return parsed;
	}
	if (!isObj(raw)) throw new Error('Worker group KV record is malformed.');
	return raw;
};

const kvGetLegacyJson = async (kv, key) => {
	try {
		return await kvGetJsonStrict(kv, key);
	} catch {
		return null;
	}
};

export const resolveWorkerGroupBootstrap = async ({ env, slug, sessionId, requireExhaustiveEmptyScan = false } = {}) => {
	const canonicalSlug = canonicalWorkerGroupSessionSlug(slug);
	const canonicalSessionId = resolveCanonicalWorkerSessionIdHex({ sessionId });
	if (!canonicalSlug || !canonicalSessionId) {
		return { ok: false, status: 400, reason: 'worker_group_session_identity_invalid' };
	}
	const explicitBootstrapId = trim(env?.CE_WORKER_GROUPS_BOOTSTRAP);
	if (explicitBootstrapId === WORKER_GROUPS_FRESH_BOOTSTRAP_SENTINEL) {
		const kv = resolveWorkerGroupsKv(env);
		if (requireExhaustiveEmptyScan && typeof kv?.list !== 'function') {
			return {
				ok: false,
				status: 503,
				reason: 'worker_group_capacity_state_unavailable',
			};
		}
		if (typeof kv?.list === 'function') {
			try {
				const existingGroups = await scanWorkerGroupRecordsForIdentity({
					store: { kind: 'kv', store: kv },
					slug: canonicalSlug,
					sessionId: canonicalSessionId,
					includeDeleted: true,
				});
				if (existingGroups.length) {
					return {
						ok: false,
						status: 503,
						reason: 'worker_group_capacity_reconciliation_required',
					};
				}
			} catch {
				return {
					ok: false,
					status: 503,
					reason: 'worker_group_capacity_state_unavailable',
				};
			}
		}
		return { ok: true, bootstrapId: explicitBootstrapId };
	}
	if (explicitBootstrapId) {
		return {
			ok: false,
			status: 503,
			reason: 'worker_group_capacity_reconciliation_required',
		};
	}
	const kv = resolveWorkerGroupsKv(env);
	if (!kv?.get) {
		return { ok: false, status: 501, reason: 'worker_group_store_not_configured' };
	}
	if (requireExhaustiveEmptyScan && typeof kv.list !== 'function') {
		return {
			ok: false,
			status: 503,
			reason: 'worker_group_capacity_state_unavailable',
		};
	}
	try {
		const configSlug = normalizeWorkerSessionSlug(canonicalSlug);
		const config = await kvGetJsonStrict(kv, `session:${configSlug}:config`);
		const bootstrap = isObj(config?.workerGroupsBootstrap) ? config.workerGroupsBootstrap : null;
		const configIdentity = normalizeWorkerSessionSlug(config?.slug);
		const configSessionId = resolveCanonicalWorkerSessionIdHex(config);
		const expectedIdentity = normalizeWorkerSessionSlug(canonicalSlug);
		const bootstrapId = trim(bootstrap?.bootstrapId);
		if (
			Number(bootstrap?.version) === 2 &&
			bootstrap?.state === 'fresh_empty' &&
			/^[0-9a-f]{64}$/.test(bootstrapId) &&
			configIdentity === expectedIdentity &&
			configSessionId === canonicalSessionId
		) {
			const existingGroups =
				typeof kv.list === 'function'
					? await scanWorkerGroupRecordsForIdentity({
							store: { kind: 'kv', store: kv },
							slug: canonicalSlug,
							sessionId: canonicalSessionId,
							includeDeleted: true,
						})
					: [];
			if (existingGroups.length) {
				return {
					ok: false,
					status: 503,
					reason: 'worker_group_capacity_reconciliation_required',
				};
			}
			return { ok: true, bootstrapId };
		}
		return {
			ok: false,
			status: 503,
			reason: 'worker_group_capacity_reconciliation_required',
		};
	} catch {
		return {
			ok: false,
			status: 503,
			reason: 'worker_group_capacity_state_unavailable',
		};
	}
};

const kvListKeys = async (kv, prefix) => {
	if (typeof kv.list !== 'function') return [];
	const keys = [];
	const seenCursors = new Set();
	let cursor = '';
	let hasMore = true;
	while (hasMore) {
		// Cloudflare KV list responses are paginated. Capacity initialization must
		// consume every page or a pre-existing session could be seeded below its
		// real group/member count.
		const listed = await kv.list({ prefix, ...(cursor ? { cursor } : {}) });
		if (!listed || typeof listed !== 'object' || !Array.isArray(listed.keys)) {
			throw new Error('Worker group KV listing returned an invalid page.');
		}
		keys.push(...listed.keys.map((entry) => trim(entry?.name || entry)).filter(Boolean));
		if (listed.list_complete !== false) {
			hasMore = false;
			continue;
		}
		const nextCursor = trim(listed.cursor);
		if (!nextCursor || seenCursors.has(nextCursor)) {
			throw new Error('Worker group KV listing did not provide a usable continuation cursor.');
		}
		seenCursors.add(nextCursor);
		cursor = nextCursor;
	}
	return keys;
};

const kvListKeyPage = async (kv, prefix, { cursor = '', limit } = {}) => {
	const listed = await kv.list({
		prefix,
		limit,
		...(cursor ? { cursor } : {}),
	});
	if (!listed || typeof listed !== 'object' || !Array.isArray(listed.keys)) {
		throw new Error('Worker group KV listing returned an invalid page.');
	}
	if (listed.keys.length > limit) {
		throw new Error('Worker group KV listing exceeded the requested page size.');
	}
	const keys = listed.keys.map((entry) => trim(entry?.name || entry)).filter(Boolean);
	const metadata = new Map(listed.keys.filter((entry) => isObj(entry?.metadata)).map((entry) => [trim(entry.name), entry.metadata]));
	if (listed.list_complete !== false) return { keys, metadata, nextCursor: '' };
	const nextCursor = typeof listed.cursor === 'string' ? listed.cursor : '';
	if (!nextCursor || nextCursor.length > 1024 || nextCursor === cursor) {
		throw new Error('Worker group KV listing did not provide a usable continuation cursor.');
	}
	return { keys, metadata, nextCursor };
};

const readGroupRecord = async ({ store, slug, sessionId, groupId }) => {
	const normalizedGroupId = normalizeWorkerGroupId(groupId);
	const canonicalSessionId = resolveCanonicalWorkerSessionIdHex({ sessionId });
	if (!normalizedGroupId) throw new Error('Worker group id is invalid.');
	if (!canonicalSessionId) throw new Error('Worker group session identity is invalid.');
	const canonicalKey = groupKey({
		slug,
		sessionId: canonicalSessionId,
		groupId: normalizedGroupId,
	});
	const canonicalRow = await kvGetJsonStrict(store.store, canonicalKey);
	if (canonicalRow) {
		if (
			!workerGroupRecordMatchesIdentity({
				row: canonicalRow,
				slug,
				sessionId: canonicalSessionId,
			}) ||
			normalizeWorkerGroupId(canonicalRow.groupId) !== normalizedGroupId
		) {
			throw new Error('Worker group KV record does not match its key.');
		}
		return canonicalRow;
	}

	const legacyRow = await kvGetLegacyJson(store.store, legacyGroupKey({ slug, groupId: normalizedGroupId }));
	if (
		!legacyRow ||
		!workerGroupRecordMatchesIdentity({
			row: legacyRow,
			slug,
			sessionId: canonicalSessionId,
		}) ||
		normalizeWorkerGroupId(legacyRow.groupId) !== normalizedGroupId
	) {
		return null;
	}
	await writeGroupRecord({
		store,
		slug,
		sessionId: canonicalSessionId,
		group: legacyRow,
	});
	return legacyRow;
};

const writeGroupRecord = async ({ store, slug, sessionId, group }) => {
	const canonicalSessionId = resolveCanonicalWorkerSessionIdHex({
		sessionId: sessionId || group?.sessionId,
	});
	if (
		!canonicalSessionId ||
		!workerGroupRecordMatchesIdentity({
			row: group,
			slug,
			sessionId: canonicalSessionId,
		}) ||
		!normalizeWorkerGroupId(group?.groupId)
	) {
		throw new Error('Worker group record identity is invalid.');
	}
	await store.store.put(groupKey({ slug, sessionId: canonicalSessionId, groupId: group.groupId }), JSON.stringify(group));
	await store.store.put(groupIndexKey({ slug, sessionId: canonicalSessionId, groupId: group.groupId }), group.groupId);
};

const listGroupRecords = async ({ store, slug, sessionId, includeDeleted = false }) => {
	const canonicalSessionId = resolveCanonicalWorkerSessionIdHex({ sessionId });
	if (!canonicalSessionId) throw new Error('Worker group session identity is invalid.');
	const legacyPrefix = legacyGroupIndexPrefix({ slug });
	const [canonicalKeys, legacyKeys] = await Promise.all([
		kvListKeys(store.store, groupIndexPrefix({ slug, sessionId: canonicalSessionId })),
		// The legacy prefix also lists every canonical key; a group id holds no ':', so those are never legacy keys.
		kvListKeys(store.store, legacyPrefix).then((keys) => keys.filter((key) => !key.slice(legacyPrefix.length).includes(':'))),
	]);
	// Each group's reads run side by side: one after another, a session with
	// many groups made cold lists wait seconds. Results keep the key order.
	const canonical = await Promise.all(canonicalKeys.map(async (key) => {
		const groupId = await store.store.get(key);
		const normalizedGroupId = normalizeWorkerGroupId(groupId);
		if (
			!normalizedGroupId ||
			key !==
				groupIndexKey({
					slug,
					sessionId: canonicalSessionId,
					groupId: normalizedGroupId,
				})
		) {
			throw new Error('Worker group index record is malformed.');
		}
		const group = await readGroupRecord({
			store,
			slug,
			sessionId: canonicalSessionId,
			groupId: normalizedGroupId,
		});
		if (!group) throw new Error('Worker group index points to a missing group.');
		return [normalizedGroupId, group];
	}));
	const legacy = await Promise.all(legacyKeys.map(async (key) => {
		let groupId;
		try {
			groupId = await store.store.get(key);
		} catch {
			return null;
		}
		const normalizedGroupId = normalizeWorkerGroupId(groupId);
		if (!normalizedGroupId || key !== legacyGroupIndexKey({ slug, groupId: normalizedGroupId })) return null;
		const group = await readGroupRecord({
			store,
			slug,
			sessionId: canonicalSessionId,
			groupId: normalizedGroupId,
		});
		return group ? [normalizedGroupId, group] : null;
	}));
	const groups = new Map();
	for (const [groupId, group] of [...canonical, ...legacy.filter(Boolean)]) {
		if (includeDeleted || !group.deletedAt) groups.set(groupId, group);
	}
	return [...groups.values()];
};

const scanWorkerGroupRecordsForIdentity = async ({ store, slug, sessionId, includeDeleted = false }) => {
	const canonicalSessionId = resolveCanonicalWorkerSessionIdHex({ sessionId });
	if (!canonicalSessionId) throw new Error('Worker group session identity is invalid.');
	const canonicalKeys = await kvListKeys(store.store, groupPrefix({ slug, sessionId: canonicalSessionId }));
	const legacyPrefix = legacyGroupPrefix({ slug });
	const legacyKeys = (await kvListKeys(store.store, legacyPrefix)).filter((key) => !key.slice(legacyPrefix.length).includes(':'));
	const groups = new Map();

	for (const key of canonicalKeys) {
		const row = await kvGetJsonStrict(store.store, key);
		const groupId = normalizeWorkerGroupId(row?.groupId);
		if (
			!groupId ||
			!workerGroupRecordMatchesIdentity({
				row,
				slug,
				sessionId: canonicalSessionId,
			}) ||
			groupKey({ slug, sessionId: canonicalSessionId, groupId }) !== key
		) {
			throw new Error('Worker group KV record does not match its capacity key.');
		}
		if (includeDeleted || !row.deletedAt) groups.set(groupId, row);
	}

	for (const key of legacyKeys) {
		const row = await kvGetLegacyJson(store.store, key);
		const groupId = normalizeWorkerGroupId(row?.groupId);
		if (
			!groupId ||
			key !== legacyGroupKey({ slug, groupId }) ||
			!workerGroupRecordMatchesIdentity({
				row,
				slug,
				sessionId: canonicalSessionId,
			})
		) {
			continue;
		}
		await writeGroupRecord({
			store,
			slug,
			sessionId: canonicalSessionId,
			group: row,
		});
		if (includeDeleted || !row.deletedAt) groups.set(groupId, row);
	}

	return [...groups.values()];
};

const writeMembershipRecord = async ({ store, slug, sessionId, groupId, member }) => {
	const canonicalSessionId = resolveCanonicalWorkerSessionIdHex({
		sessionId: sessionId || member?.sessionId,
	});
	const normalizedGroupId = normalizeWorkerGroupId(groupId);
	const normalizedPrincipal = normalizeWorkerGroupPrincipal(member?.principal);
	if (
		!canonicalSessionId ||
		!normalizedGroupId ||
		!workerGroupRecordMatchesIdentity({
			row: member,
			slug,
			sessionId: canonicalSessionId,
		}) ||
		normalizeWorkerGroupId(member?.groupId) !== normalizedGroupId ||
		!normalizedPrincipal.ok ||
		trim(member?.principalKey) !== normalizedPrincipal.key
	) {
		throw new Error('Worker group membership record identity is invalid.');
	}
	await store.store.put(
		memberKey({
			slug,
			sessionId: canonicalSessionId,
			groupId: normalizedGroupId,
			principalKey: member.principalKey,
		}),
		JSON.stringify(member),
		// What a member list shows, kept with the key so a page of members is one list and no read each.
		{ metadata: { v: 1, a: trim(member.addedAt), ...(member.removedAt ? { x: 1 } : {}) } },
	);
	await store.store.put(
		memberIndexKey({
			slug,
			sessionId: canonicalSessionId,
			principalKey: member.principalKey,
			groupId: normalizedGroupId,
		}),
		normalizedGroupId,
	);
};

const canonicalizeMembershipRecord = ({ row, slug, sessionId, groupId, principalKey = '' }) => {
	if (!row) return null;
	const canonicalSessionId = resolveCanonicalWorkerSessionIdHex({ sessionId });
	const normalizedPrincipal = normalizeWorkerGroupPrincipal(row.principal);
	const canonicalPrincipalKey = normalizedPrincipal.ok ? normalizedPrincipal.key : '';
	if (
		!canonicalSessionId ||
		!canonicalPrincipalKey ||
		(principalKey && canonicalPrincipalKey !== principalKey) ||
		!workerGroupRecordMatchesIdentity({
			row,
			slug,
			sessionId: canonicalSessionId,
		}) ||
		normalizeWorkerGroupId(row.groupId) !== normalizeWorkerGroupId(groupId)
	) {
		return null;
	}
	return {
		...row,
		principal: normalizedPrincipal.principal,
		principalKey: canonicalPrincipalKey,
	};
};

const readMembershipRecord = async ({ store, slug, sessionId, groupId, principalKey }) => {
	const canonicalSessionId = resolveCanonicalWorkerSessionIdHex({ sessionId });
	if (!canonicalSessionId) throw new Error('Worker group session identity is invalid.');
	const canonicalKey = memberKey({
		slug,
		sessionId: canonicalSessionId,
		groupId,
		principalKey,
	});
	const canonicalRow = await kvGetJsonStrict(store.store, canonicalKey);
	if (canonicalRow) {
		const canonical = canonicalizeMembershipRecord({
			row: canonicalRow,
			slug,
			sessionId: canonicalSessionId,
			groupId,
			principalKey,
		});
		if (!canonical) {
			throw new Error('Worker group membership KV record does not match its key.');
		}
		return canonical;
	}

	return null;
};

// A member as a member list shows one, from the key and what was stored with it: no read of the record.
// Null for a record written before that, or of a kind the key alone doesn't settle; those are read.
const memberFromListing = ({ key, prefix, metadata, slug, sessionId, groupId }) => {
	if (metadata?.v !== 1 || typeof metadata.a !== 'string') return null;
	let principalKey = '';
	try { principalKey = atob(key.slice(prefix.length).replace(/-/g, '+').replace(/_/g, '/')); } catch { return null; }
	const at = principalKey.indexOf(':');
	const kind = principalKey.slice(0, at);
	if (kind !== 'evm_address' && kind !== 'passkey_account') return null;
	const normalized = normalizeWorkerGroupPrincipal({ kind, address: principalKey.slice(at + 1) });
	if (!normalized.ok || normalized.key !== principalKey || key !== memberKey({ slug, sessionId, groupId, principalKey })) return null;
	return {
		groupId: normalizeWorkerGroupId(groupId),
		sessionSlug: canonicalWorkerGroupSessionSlug(slug),
		principal: normalized.principal,
		principalKey,
		addedAt: metadata.a,
		removed: metadata.x === 1,
	};
};

// `light`: the page is for a member list that shows only who and since when.
const listMembershipRecordPage = async ({ store, slug, sessionId, groupId, cursor, limit, light = false }) => {
	const canonicalSessionId = resolveCanonicalWorkerSessionIdHex({ sessionId });
	if (!canonicalSessionId) throw new Error('Worker group session identity is invalid.');
	const decodedCursor = decodeWorkerGroupMemberCursor(cursor);
	const prefix = memberPrefix({ slug, sessionId: canonicalSessionId, groupId });
	const page = await kvListKeyPage(store.store, prefix, {
		cursor: decodedCursor.cursor,
		limit,
	});
	const members = [];
	for (const key of page.keys) {
		const listed = light
			? memberFromListing({ key, prefix, metadata: page.metadata.get(key), slug, sessionId: canonicalSessionId, groupId })
			: null;
		if (listed) {
			if (!listed.removed) members.push(listed);
			continue;
		}
		const rawRow = await kvGetJsonStrict(store.store, key);
		const row = canonicalizeMembershipRecord({ row: rawRow, slug, sessionId: canonicalSessionId, groupId });
		if (!row) {
			if (rawRow) throw new Error('Worker group membership KV record does not match its key.');
			continue;
		}
		if (key !== memberKey({ slug, sessionId: canonicalSessionId, groupId, principalKey: row.principalKey })) {
			throw new Error('Worker group membership KV record does not match its key.');
		}
		if (!row.removedAt) members.push(row);
	}
	return {
		members,
		nextCursor: page.nextCursor ? encodeWorkerGroupMemberCursor('canonical', page.nextCursor) : '',
	};
};

const redactGroupForMember = (group) => {
	const adminAddresses = readWorkerGroupAdminAddresses(group);
	return {
		groupId: group.groupId,
		sessionSlug: group.sessionSlug,
		label: group.label,
		...(group.description ? { description: group.description } : {}),
		...(group.imageUrl ? { imageUrl: group.imageUrl } : {}),
		...(Array.isArray(group.tags) && group.tags.length ? { tags: group.tags } : {}),
		...(Array.isArray(group.documentURLs) && group.documentURLs.length ? { documentURLs: group.documentURLs } : {}),
		...(Number.isSafeInteger(group.memberLimit) && group.memberLimit > 0 ? { memberLimit: group.memberLimit } : {}),
		...(group.joinEndsAt ? { joinEndsAt: group.joinEndsAt } : {}),
		...(adminAddresses.length ? { adminAddresses } : {}),
		...(group.agent ? { agent: group.agent } : {}),
		joinMode: group.joinMode,
		memberVisibility: group.memberVisibility,
		listed: resolveWorkerGroupListed(group),
		removalAuth: normalizeRemovalAuth(group.removalAuth),
		createdAt: group.createdAt,
		updatedAt: group.updatedAt,
	};
};

const normalizeWorkerGroupMembershipFailure = (result) => ({
	...(result && typeof result === 'object' ? result : {}),
	ok: false,
	status: Number(result?.status || 0) || 503,
	reason: result?.reason || 'worker_group_coordination_unavailable',
});

export const createWorkerGroup = async ({ env, slug, sessionId, input, actorPrincipal, capacityAuthorized = false, resume = false, deps = {} } = {}) => {
	const store = resolveWorkerGroupStore(env);
	if (!store) return { ok: false, status: 501, reason: 'worker_group_store_not_configured' };
	const canonicalSlug = canonicalWorkerGroupSessionSlug(slug);
	const canonicalSessionId = resolveCanonicalWorkerSessionIdHex({ sessionId });
	if (!canonicalSlug || !canonicalSessionId) {
		return { ok: false, status: 400, reason: 'worker_group_session_identity_invalid' };
	}
	const requestedGroupId = trim(input?.groupId);
	if (requestedGroupId && isAddressShapedWorkerGroupId(requestedGroupId)) {
		return { ok: false, status: 400, reason: 'invalid_worker_group_id' };
	}
	if (resume && normalizeWorkerGroupId(requestedGroupId)) {
		// A replayed create whose earlier attempt already wrote the record adopts it.
		const written = await readGroupRecord({
			store,
			slug: canonicalSlug,
			sessionId: canonicalSessionId,
			groupId: normalizeWorkerGroupId(requestedGroupId),
		});
		if (written && !written.deletedAt) return { ok: true, store: store.kind, group: written, created: false };
	}
	if (!capacityAuthorized) {
		const caps = resolveWorkerGroupCaps(env);
		const existingGroups = await listGroupRecords({
			store,
			slug: canonicalSlug,
			sessionId: canonicalSessionId,
		});
		if (existingGroups.length >= caps.maxGroupsPerSession) {
			return { ok: false, status: 409, reason: 'worker_group_session_cap_exceeded' };
		}
	}
	const normalized = normalizeGroupPatch({ input, actorPrincipal, deps });
	if (!normalized.ok) return normalized;
	const groupId = requestedGroupId ? normalizeWorkerGroupId(requestedGroupId) : createWorkerGroupId(deps);
	if (!groupId) return { ok: false, status: 400, reason: 'invalid_worker_group_id' };
	const existing = await readGroupRecord({
		store,
		slug: canonicalSlug,
		sessionId: canonicalSessionId,
		groupId,
	});
	if (existing) {
		return {
			ok: false,
			status: 409,
			reason: existing.deletedAt ? 'worker_group_id_retired' : 'worker_group_exists',
			groupId,
		};
	}
	const group = {
		groupId,
		sessionSlug: canonicalSlug,
		sessionId: canonicalSessionId,
		...normalized.patch,
	};
	await writeGroupRecord({
		store,
		slug: canonicalSlug,
		sessionId: canonicalSessionId,
		group,
	});
	return { ok: true, store: store.kind, group, created: true };
};

/** The admins a group's saved record names, in lower case; none when the group isn't there. */
export const readWorkerGroupRecordAdmins = async ({ env, slug, sessionId, groupId } = {}) => {
	const store = resolveWorkerGroupStore(env);
	if (!store) return [];
	const group = await readGroupRecord({ store, slug, sessionId, groupId });
	return group && !group.deletedAt ? readWorkerGroupAdminAddresses(group).map((address) => address.toLowerCase()) : [];
};

/** A group's agent setting as its record holds it: null for a group with none, and for one that is gone. */
export const readWorkerGroupAgent = async ({ env, slug, sessionId, groupId } = {}) => {
	const store = resolveWorkerGroupStore(env);
	if (!store) return null;
	const group = await readGroupRecord({ store, slug, sessionId, groupId });
	return group && !group.deletedAt ? group.agent || null : null;
};

export const updateWorkerGroup = async ({ env, slug, sessionId, groupId, input, actorPrincipal, deps = {} } = {}) => {
	const store = resolveWorkerGroupStore(env);
	if (!store) return { ok: false, status: 501, reason: 'worker_group_store_not_configured' };
	const existing = await readGroupRecord({ store, slug, sessionId, groupId });
	if (!existing || existing.deletedAt) return { ok: false, status: 404, reason: 'worker_group_not_found' };
	const normalized = normalizeGroupPatch({ input, actorPrincipal, existing, deps });
	if (!normalized.ok) return normalized;
	const group = { ...existing, ...normalized.patch };
	await writeGroupRecord({ store, slug, sessionId, group });
	return { ok: true, store: store.kind, group };
};

export const deleteWorkerGroup = async ({ env, slug, sessionId, groupId, actorPrincipal, resume = false, deps = {} } = {}) => {
	const store = resolveWorkerGroupStore(env);
	if (!store) return { ok: false, status: 501, reason: 'worker_group_store_not_configured' };
	const existing = await readGroupRecord({ store, slug, sessionId, groupId });
	// A replayed delete whose tombstone already landed only finishes the index removal.
	const tombstoned = resume && !!existing?.deletedAt;
	if (!tombstoned && (!existing || existing.deletedAt)) return { ok: false, status: 404, reason: 'worker_group_not_found' };
	if (!tombstoned) {
		const deletedAt = nowIso(deps);
		const group = { ...existing, deletedAt, deletedBy: actorPrincipal, updatedAt: deletedAt };
		await writeGroupRecord({ store, slug, sessionId, group });
	}
	if (typeof store.store.delete !== 'function') {
		throw new Error('Worker group KV deletion is unavailable.');
	}
	await store.store.delete(groupIndexKey({ slug, sessionId, groupId }));
	// Membership projections are not rewritten here. The strongly consistent
	// coordinator invalidates the entire group before this tombstone is written;
	// eager KV fan-out would exceed the per-invocation operation budget at the
	// configured member cap.
	return {
		ok: true,
		store: store.kind,
		groupId: normalizeWorkerGroupId(groupId),
		membersInvalidated: true,
	};
};

export const addWorkerGroupMember = async ({
	env,
	slug,
	sessionId,
	groupId,
	principal,
	actorPrincipal,
	resume = false,
	deps = {},
} = {}) => {
	const store = resolveWorkerGroupStore(env);
	if (!store) return { ok: false, status: 501, reason: 'worker_group_store_not_configured' };
	const group = await readGroupRecord({ store, slug, sessionId, groupId });
	if (!group || group.deletedAt) return { ok: false, status: 404, reason: 'worker_group_not_found' };
	const normalized = normalizeWorkerGroupPrincipal(principal, deps);
	if (!normalized.ok) return { ok: false, status: 400, reason: normalized.reason };
	// Only the person's own record is read: the coordinator holds the count and
	// the limit, so this cost doesn't grow with the group.
	const existingRecord = await readMembershipRecord({
		store,
		slug,
		sessionId,
		groupId,
		principalKey: normalized.key,
	});
	const existing = existingRecord && !existingRecord.removedAt ? existingRecord : null;
	// Repeated joins are no-ops. An interrupted write still replays the indexes.
	if (existing && !resume) return { ok: true, store: store.kind, group: redactGroupForMember(group), member: existing, created: false };
	const addedAt = nowIso(deps);
	const member = {
		groupId: normalizeWorkerGroupId(groupId),
		sessionSlug: canonicalWorkerGroupSessionSlug(slug),
		sessionId: resolveCanonicalWorkerSessionIdHex({ sessionId }),
		principal: normalized.principal,
		principalKey: normalized.key,
		addedBy: actorPrincipal,
		addedAt: existing?.addedAt || addedAt,
	};
	await writeMembershipRecord({ store, slug, sessionId, groupId, member });
	return {
		ok: true,
		store: store.kind,
		group: redactGroupForMember(group),
		member,
		created: !existing,
	};
};

export const removeWorkerGroupMember = async ({ env, slug, sessionId, groupId, principal, actorPrincipal, remover, resume = false, deps = {} } = {}) => {
	const store = resolveWorkerGroupStore(env);
	if (!store) return { ok: false, status: 501, reason: 'worker_group_store_not_configured' };
	const group = await readGroupRecord({ store, slug, sessionId, groupId });
	if (!group || group.deletedAt) return { ok: false, status: 404, reason: 'worker_group_not_found' };
	const normalized = normalizeWorkerGroupPrincipal(principal, deps);
	if (!normalized.ok) return { ok: false, status: 400, reason: normalized.reason };
	const existing = await readMembershipRecord({
		store,
		slug,
		sessionId,
		groupId,
		principalKey: normalized.key,
	});
	// A replayed removal whose record already landed only finishes the index removal.
	const removed = resume && !!existing?.removedAt;
	if (!removed && (!existing || existing.removedAt)) return { ok: false, status: 404, reason: 'worker_group_member_not_found' };
	// Checked once the membership is found, so only members learn the setting. The
	// coordinator checks it before it reserves the removal; a replay finishes a removal it
	// allowed then, even if an admin has since changed the setting.
	const refusal = resume ? '' : workerGroupRemovalRefusal(group.removalAuth, remover);
	if (refusal) return { ok: false, status: 403, reason: refusal };
	if (!removed) {
		const removedAt = nowIso(deps);
		const member = { ...existing, removedAt, removedBy: actorPrincipal };
		await writeMembershipRecord({ store, slug, sessionId, groupId, member });
	}
	if (typeof store.store.delete !== 'function') {
		throw new Error('Worker group KV deletion is unavailable.');
	}
	await store.store.delete(
		memberIndexKey({
			slug,
			sessionId,
			principalKey: normalized.key,
			groupId,
		}),
	);
	return {
		ok: true,
		store: store.kind,
		groupId: normalizeWorkerGroupId(groupId),
		group: redactGroupForMember(group),
		principal: normalized.principal,
	};
};

export const listWorkerGroups = async ({
	env,
	slug,
	sessionId,
	actorPrincipalResult,
	admin = false,
	includeMemberCount = false,
	expectedGroupCount,
	revealGroupId = '',
	groupAdmin,
} = {}) => {
	const store = resolveWorkerGroupStore(env);
	if (!store) return { ok: false, status: 501, reason: 'worker_group_store_not_configured' };
	const authoritativeGroupCount = Number(expectedGroupCount);
	if (!Number.isSafeInteger(authoritativeGroupCount) || authoritativeGroupCount < 0) {
		return normalizeWorkerGroupMembershipFailure({
			status: 503,
			reason: 'worker_group_projection_unavailable',
		});
	}
	const groups = await listGroupRecords({ store, slug, sessionId });
	if (!groups.length) {
		return authoritativeGroupCount === 0
			? { ok: true, store: store.kind, groups: [] }
			: normalizeWorkerGroupMembershipFailure({
					status: 503,
					reason: 'worker_group_projection_unavailable',
				});
	}
	const catalog = await readCoordinatedWorkerGroupCatalog({
		env,
		slug,
		sessionId,
		groupIds: groups.map((group) => group.groupId),
		principal: admin ? undefined : actorPrincipalResult?.principal,
		admin,
		groupAdmin,
	});
	if (!catalog.ok) return normalizeWorkerGroupMembershipFailure(catalog);
	const authorityByGroupId = new Map();
	for (const authority of catalog.groups || []) {
		const groupId = normalizeWorkerGroupId(authority?.groupId);
		const joinMode = trim(authority?.joinMode).toLowerCase();
		const memberVisibility = trim(authority?.memberVisibility).toLowerCase();
		const memberCount = Number(authority?.memberCount);
		if (
			!groupId ||
			authorityByGroupId.has(groupId) ||
			!JOIN_MODE_SET.has(joinMode) ||
			!Object.values(WORKER_GROUP_MEMBER_VISIBILITY).includes(memberVisibility) ||
			!Number.isSafeInteger(memberCount) ||
			memberCount < 0
		) {
			return normalizeWorkerGroupMembershipFailure();
		}
		authorityByGroupId.set(groupId, {
			joinMode,
			memberVisibility,
			// The catalog has already applied the listing rule; applying it again
			// would list an open group an older Worker hid.
			listed: authority?.listed === true,
			memberCount,
			isMember: authority?.isMember === true,
			isAdmin: authority?.isAdmin === true,
			...(admin && isObj(authority?.admin) ? { adminDetails: authority.admin } : {}),
		});
	}
	// KV indexes are an eventually consistent projection. The Durable Object
	// catalog owns lifecycle truth, so never report a partial/false-empty list
	// when its active count proves that an index row is still missing.
	if (authorityByGroupId.size !== authoritativeGroupCount) {
		return normalizeWorkerGroupMembershipFailure({
			status: 503,
			reason: 'worker_group_projection_unavailable',
		});
	}
	// Someone a group's record names as its admin sees it in their own list, listed
	// or not, so they can reach it to run it. Their actions are checked as made.
	const viewer = admin ? '' : actorPrincipalResult?.principal?.address;
	const visible = [];
	for (const group of groups) {
		const authority = authorityByGroupId.get(normalizeWorkerGroupId(group.groupId));
		if (!authority) continue;
		const authoritativeGroup = {
			...group,
			joinMode: authority.joinMode,
			memberVisibility: authority.memberVisibility,
			listed: authority.listed,
		};
		// Member visibility governs only the member list: an unlisted group shows
		// to its members and admins, a listed one to everyone this list serves,
		// and any group to someone holding its read invite.
		const revealed = !!revealGroupId && normalizeWorkerGroupId(group.groupId) === revealGroupId;
		if (!admin && !authority.listed && !authority.isMember && !revealed && !isWorkerGroupAdmin(group, viewer)) continue;
		// A group's own admin lists, as an admin, only the groups they administer.
		if (groupAdmin && !authority.isAdmin) continue;
		visible.push({
			...redactGroupForMember(authoritativeGroup),
			...(includeMemberCount ? { memberCount: authority.memberCount } : {}),
			...(authority.adminDetails || {}),
		});
	}
	return { ok: true, store: store.kind, groups: visible };
};

export const listWorkerGroupMembers = async ({ env, slug, sessionId, groupId, cursor, limit, groupAdmin, light = false } = {}) => {
	const store = resolveWorkerGroupStore(env);
	if (!store) return { ok: false, status: 501, reason: 'worker_group_store_not_configured' };
	const pageRequest = resolveWorkerGroupMemberPageRequest({ cursor, limit });
	if (!pageRequest.ok) return pageRequest;
	const normalizedGroupId = normalizeWorkerGroupId(groupId);
	if (!normalizedGroupId) {
		return { ok: false, status: 400, reason: 'invalid_worker_group_id' };
	}
	if (sessionId) {
		const catalog = await readCoordinatedWorkerGroupCatalog({
			env,
			slug,
			sessionId,
			groupIds: [normalizedGroupId],
			groupAdmin,
		});
		if (!catalog.ok) return normalizeWorkerGroupMembershipFailure(catalog);
		const found = Array.isArray(catalog.groups) &&
			catalog.groups.length === 1 &&
			normalizeWorkerGroupId(catalog.groups[0]?.groupId) === normalizedGroupId;
		// A group's own admin is refused alike whether the group is missing or isn't theirs.
		if (groupAdmin && !(found && catalog.groups[0].isAdmin === true)) {
			return { ok: false, status: 403, reason: 'worker_group_admin_required' };
		}
		if (!found) return { ok: false, status: 404, reason: 'worker_group_not_found' };
	} else if (groupAdmin) {
		return { ok: false, status: 403, reason: 'worker_group_admin_required' };
	}
	const group = await readGroupRecord({ store, slug, sessionId, groupId });
	if (!group || group.deletedAt) return { ok: false, status: 404, reason: 'worker_group_not_found' };
	const page = await listMembershipRecordPage({
		store,
		slug,
		sessionId,
		groupId,
		cursor: pageRequest.cursor,
		limit: pageRequest.limit,
		light,
	});
	return {
		ok: true,
		store: store.kind,
		group: redactGroupForMember(group),
		members: page.members,
		nextCursor: page.nextCursor,
	};
};

const redactWorkerGroupMemberForViewer = (member) => ({
	groupId: normalizeWorkerGroupId(member?.groupId),
	sessionSlug: normalizeWorkerSessionSlug(member?.sessionSlug),
	principal: member?.principal,
	addedAt: trim(member?.addedAt),
});

const MEMBER_LIST_SETTLE_MS = 120_000;
export const listWorkerGroupMembersForPrincipal = async ({
	env,
	slug,
	sessionId,
	groupId,
	principal,
	cursor,
	limit,
	known,
	deps = {},
} = {}) => {
	const normalizedGroupId = normalizeWorkerGroupId(groupId);
	if (!normalizedGroupId) {
		return { ok: false, status: 400, reason: 'invalid_worker_group_id' };
	}
	const catalog = await (deps.readCoordinatedWorkerGroupCatalog || readCoordinatedWorkerGroupCatalog)({
		env,
		slug,
		sessionId,
		groupIds: [normalizedGroupId],
		principal,
	});
	if (!catalog.ok) return normalizeWorkerGroupMembershipFailure(catalog);
	if (
		!Array.isArray(catalog.groups) ||
		catalog.groups.length !== 1 ||
		normalizeWorkerGroupId(catalog.groups[0]?.groupId) !== normalizedGroupId
	) {
		return { ok: false, status: 404, reason: 'worker_group_not_found' };
	}
	const authority = catalog.groups[0];
	// To anyone but its members, an unlisted group is as absent as an unknown one;
	// admins read its members through the signed Admin route.
	if (authority?.listed !== true && authority?.isMember !== true) {
		return { ok: false, status: 404, reason: 'worker_group_not_found' };
	}
	const memberVisibility = trim(authority?.memberVisibility).toLowerCase();
	const joinMode = trim(authority?.joinMode).toLowerCase();
	const memberCount = Number(authority?.memberCount);
	if (
		!Object.values(WORKER_GROUP_MEMBER_VISIBILITY).includes(memberVisibility) ||
		!JOIN_MODE_SET.has(joinMode) ||
		!Number.isSafeInteger(memberCount) ||
		memberCount < 0
	) {
		return normalizeWorkerGroupMembershipFailure();
	}
	const canViewMembers =
		memberVisibility === WORKER_GROUP_MEMBER_VISIBILITY.SESSION ||
		(memberVisibility === WORKER_GROUP_MEMBER_VISIBILITY.MEMBERS && authority?.isMember === true);
	if (!canViewMembers) {
		return { ok: false, status: 403, reason: 'worker_group_member_list_forbidden' };
	}
	// The group's object counts every change to who is in it. A reader who sends the version it holds the
	// whole list for, and may still see the list, is told nothing changed and no member is read.
	// The member records are listed from KV, which can trail a change by up to a minute elsewhere, so a
	// list read sooner than that after a change carries no version: nobody keeps one that may be behind.
	const revision = Number(authority?.membersRevision);
	const settled = Date.now() - Number(authority?.membersChangedAt || 0) >= MEMBER_LIST_SETTLE_MS;
	const version = settled && Number.isSafeInteger(revision) && revision >= 0 ? `${revision}.${memberCount}` : '';
	const unchanged = !!version && !cursor && known === version;
	const page = await (deps.listWorkerGroupMembers || listWorkerGroupMembers)({
		env,
		slug,
		sessionId,
		groupId: normalizedGroupId,
		cursor,
		limit: unchanged ? 1 : limit,
		light: true,
	});
	if (!page.ok) return page;
	return {
		...page,
		...(version ? { version } : {}),
		...(unchanged ? { unchanged: true, nextCursor: '' } : {}),
		group: redactGroupForMember({
			...page.group,
			joinMode,
			memberVisibility,
			listed: authority?.listed,
		}),
		members: unchanged ? [] : (page.members || []).map(redactWorkerGroupMemberForViewer),
		memberCount,
	};
};

export const listWorkerGroupMemberships = async ({ env, slug, sessionId, principal, deps = {} } = {}) => {
	const store = resolveWorkerGroupStore(env);
	if (!store) return { ok: false, status: 501, reason: 'worker_group_store_not_configured' };
	const normalized = normalizeWorkerGroupPrincipal(principal, deps);
	if (!normalized.ok) return { ok: false, status: 400, reason: normalized.reason };
	const authority = await (deps.readCoordinatedWorkerGroupMemberships || readCoordinatedWorkerGroupMemberships)({
		env,
		slug,
		sessionId,
		principal: normalized.principal,
	});
	if (!authority.ok) return normalizeWorkerGroupMembershipFailure(authority);
	if (!Array.isArray(authority.groups)) return normalizeWorkerGroupMembershipFailure();
	const memberships = [];
	const seenGroupIds = new Set();
	for (const authoritativeGroup of authority.groups) {
		const authoritativeGroupId = normalizeWorkerGroupId(authoritativeGroup?.groupId);
		const authoritativeJoinMode = trim(authoritativeGroup?.joinMode).toLowerCase();
		const authoritativeVisibility = trim(authoritativeGroup?.memberVisibility).toLowerCase();
		const authoritativeMemberCount = Number(authoritativeGroup?.memberCount);
		if (
			!authoritativeGroupId ||
			seenGroupIds.has(authoritativeGroupId) ||
			!JOIN_MODE_SET.has(authoritativeJoinMode) ||
			!Object.values(WORKER_GROUP_MEMBER_VISIBILITY).includes(authoritativeVisibility) ||
			!Number.isSafeInteger(authoritativeMemberCount) ||
			authoritativeMemberCount < 0
		) {
			return normalizeWorkerGroupMembershipFailure();
		}
		seenGroupIds.add(authoritativeGroupId);
		const group = await readGroupRecord({ store, slug, sessionId, groupId: authoritativeGroupId });
		const member = await readMembershipRecord({
			store,
			slug,
			sessionId,
			groupId: authoritativeGroupId,
			principalKey: normalized.key,
		});
		if (!group || group.deletedAt || !member || member.removedAt) {
			return normalizeWorkerGroupMembershipFailure({
				status: 503,
				reason: 'worker_group_projection_unavailable',
			});
		}
		try {
			const canonicalIndexKey = memberIndexKey({
				slug,
				sessionId,
				principalKey: normalized.key,
				groupId: authoritativeGroupId,
			});
			if ((await store.store.get(canonicalIndexKey)) !== authoritativeGroupId) {
				await store.store.put(canonicalIndexKey, authoritativeGroupId);
			}
		} catch {
			// Principal indexes are optional discovery aids; coordinator authority
			// plus the exact group/member projections determine this response.
		}
		memberships.push({
			group: redactGroupForMember({
				...group,
				joinMode: authoritativeJoinMode,
				memberVisibility: authoritativeVisibility,
				listed: authoritativeGroup?.listed,
			}),
			member,
			memberCount: authoritativeMemberCount,
		});
	}
	return { ok: true, store: store.kind, principal: normalized.principal, memberships };
};

export const executeWorkerGroupMutation = async ({
	env,
	slug,
	sessionId,
	operation,
	input,
	groupId,
	principal,
	actorPrincipal,
	remover,
	capacityAuthorized = false,
	resume = false,
	deps = {},
} = {}) => {
	if (operation === 'create') {
		return createWorkerGroup({
			env,
			slug,
			sessionId,
			input,
			actorPrincipal,
			capacityAuthorized,
			resume,
			deps,
		});
	}
	if (operation === 'update') {
		return updateWorkerGroup({ env, slug, sessionId, groupId, input, actorPrincipal, deps });
	}
	if (operation === 'delete') {
		return deleteWorkerGroup({ env, slug, sessionId, groupId, actorPrincipal, resume, deps });
	}
	if (operation === 'add-member') {
		return addWorkerGroupMember({
			env,
			slug,
			sessionId,
			groupId,
			principal,
			actorPrincipal,
			capacityAuthorized,
			resume,
			deps,
		});
	}
	if (operation === 'remove-member') {
		return removeWorkerGroupMember({
			env,
			slug,
			sessionId,
			groupId,
			principal,
			actorPrincipal,
			remover,
			capacityAuthorized,
			resume,
			deps,
		});
	}
	if (operation === 'join') {
		const store = resolveWorkerGroupStore(env);
		if (!store) {
			return { ok: false, status: 501, reason: 'worker_group_store_not_configured' };
		}
		const group = await readGroupRecord({ store, slug, sessionId, groupId });
		if (!group || group.deletedAt) {
			return { ok: false, status: 404, reason: 'worker_group_not_found' };
		}
		// The coordinator has already checked the mode, the deadline and any
		// code or password, with the seat; checking again here could refuse a
		// join it has admitted.
		if (!capacityAuthorized) {
			if (group.joinMode !== WORKER_GROUP_JOIN_MODES.OPEN) {
				return { ok: false, status: 403, reason: WORKER_GROUP_JOIN_REFUSED };
			}
			const joinEndsAt = Date.parse(trim(group.joinEndsAt));
			if (Number.isFinite(joinEndsAt) && joinEndsAt <= Number(deps.now?.() || Date.now())) {
				return { ok: false, status: 403, reason: 'worker_group_join_ended' };
			}
		}
		return addWorkerGroupMember({
			env,
			slug,
			sessionId,
			groupId: group.groupId,
			principal,
			actorPrincipal,
			capacityAuthorized,
			resume,
			deps,
		});
	}
	return { ok: false, status: 400, reason: 'worker_group_mutation_invalid' };
};

// Group answers that a moment's wait clears; the rest need someone to act.
const TRANSIENT_WORKER_GROUP_REASONS = new Set([
	'worker_group_coordination_unavailable',
	'worker_group_membership_state_pending',
	'worker_group_mutation_ambiguous',
]);

const workerGroupCoordinationUnavailable = () => ({
	ok: false,
	status: 503,
	reason: 'worker_group_coordination_unavailable',
});

const callWorkerGroupCoordinator = async ({ env, slug, sessionId, path, payload = {} } = {}) => {
	const sessionSlug = canonicalWorkerGroupSessionSlug(slug);
	const canonicalSessionId = resolveCanonicalWorkerSessionIdHex({ sessionId });
	if (!sessionSlug || !canonicalSessionId) {
		return { ok: false, status: 400, reason: 'worker_group_session_identity_invalid' };
	}
	const coordinator = env?.CE_WORKER_GROUP_COORDINATOR || env?.CE_SESSION_COORDINATOR;
	if (!coordinator?.idFromName || !coordinator?.get) {
		return workerGroupCoordinationUnavailable();
	}
	let stub;
	try {
		const coordinatorId = coordinator.idFromName(`worker-groups:${sessionSlug}:${canonicalSessionId}`);
		stub = coordinator.get(coordinatorId);
	} catch {
		return workerGroupCoordinationUnavailable();
	}
	if (!stub?.fetch) return workerGroupCoordinationUnavailable();
	let response = null;
	try {
		response = await stub.fetch(`https://session-coordinator.internal${path}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ ...payload, slug: sessionSlug, sessionId: canonicalSessionId }),
		});
		const result = await response.json().catch(() => null);
		if (!result || typeof result !== 'object') {
			logCoordinatorFailure(`worker-groups${path}`, new Error('No JSON reply.'), { status: response.status });
			return workerGroupCoordinationUnavailable();
		}
		return {
			...result,
			status: Number(result.status || 0) || response.status,
		};
	} catch (error) {
		logCoordinatorFailure(`worker-groups${path}`, error, response ? { status: response.status } : {});
		return workerGroupCoordinationUnavailable();
	}
};

export const coordinateWorkerGroupBackup = ({ env, slug, sessionId, operation, archiveId, snapshot, snapshotId, cursor, operations, checkOnly } = {}) =>
  callWorkerGroupCoordinator({ env, slug, sessionId, path: `/worker-groups/backup/${operation}`, payload: { archiveId, snapshot, snapshotId, cursor, operations, checkOnly } });

export const checkCoordinatedWorkerGroupReady = async ({ env, slug, sessionId } = {}) =>
	callWorkerGroupCoordinator({
		env,
		slug,
		sessionId,
		path: '/worker-groups/ready',
	});

export const reconcileCoordinatedWorkerGroupCapacity = async ({ env, slug, sessionId } = {}) =>
	callWorkerGroupCoordinator({
		env,
		slug,
		sessionId,
		path: '/worker-groups/reconcile-empty',
	});

export const readCoordinatedWorkerGroupCatalog = async ({ env, slug, sessionId, groupIds, principal, admin = false, groupAdmin } = {}) =>
	callWorkerGroupCoordinator({
		env,
		slug,
		sessionId,
		path: '/worker-groups/catalog',
		payload: {
			groupIds,
			...(principal ? { principal } : {}),
			...(admin ? { admin: true } : {}),
			// Asks, for each group, whether this address is one of its admins.
			...(groupAdmin ? { groupAdmin } : {}),
		},
	});

export const readCoordinatedWorkerGroupMemberships = async ({ env, slug, sessionId, principal } = {}) =>
	callWorkerGroupCoordinator({
		env,
		slug,
		sessionId,
		path: '/worker-groups/memberships',
		payload: { principal },
	});

export const isWorkerGroupMember = async ({ env, slug, sessionId, groupId, principal, requesterAddress, deps = {} } = {}) => {
	const normalized = principal
		? normalizeWorkerGroupPrincipal(principal, deps)
		: resolveWorkerGroupPrincipal({ requesterAddress, deps });
	const normalizedGroupId = normalizeWorkerGroupId(groupId);
	if (!normalized.ok) {
		return { ok: false, status: 400, reason: normalized.reason || 'missing_principal' };
	}
	if (!normalizedGroupId) {
		return { ok: false, status: 400, reason: 'invalid_worker_group_id' };
	}
	return callWorkerGroupCoordinator({
		env,
		slug,
		sessionId,
		path: '/worker-groups/authorize',
		payload: {
			groupId: normalizedGroupId,
			principal: normalized.principal,
		},
	});
};

/** Whether a read invite's signer holds the group's current password; a read spends nothing. */
export const checkWorkerGroupReadInvite = ({ env, slug, sessionId, groupId, signer, code, from } = {}) =>
	callWorkerGroupCoordinator({
		env,
		slug,
		sessionId,
		path: '/worker-groups/read-invite',
		// A password's signer, or a one-use code's proof: one or the other.
		payload: { groupId: normalizeWorkerGroupId(groupId), ...(code ? { code, from: typeof from === 'string' ? from : '' } : { signer }) },
	});

export const forwardWorkerGroupMutation = async ({
	env,
	slug,
	sessionId,
	operation,
	input,
	groupId,
	principal,
	actorPrincipal,
	remover,
	memberCeiling,
	credential,
	groupAdmin,
} = {}) => {
	return callWorkerGroupCoordinator({
		env,
		slug,
		sessionId,
		path: groupAdmin ? '/worker-groups/mutate-as-group-admin' : '/worker-groups/mutate',
		payload: {
			operation,
			input,
			groupId,
			principal,
			actorPrincipal,
			remover,
			memberCeiling,
			credential,
			// Set when only the group's own admins may make this change: the
			// coordinator checks this address against them as it makes it.
			...(groupAdmin ? { groupAdmin } : {}),
		},
	});
};

// A change only a group's own admins may make travels on its own path at each
// hop. During a deploy, old and new code can briefly run side by side, and a
// coordinator from before group admins answers that path 404 rather than make
// the change as a session admin's.
export const executeCoordinatedWorkerGroupMutation = async ({ env, slug, expectedAuthority, ...mutation } = {}) => {
	const result = await callSessionConfigCoordinator({ env, slug, expectedAuthority,
		path: mutation.groupAdmin ? 'worker-groups/mutate-as-group-admin' : 'worker-groups/mutate', ...mutation });
	return { ...result.body, ok: result.ok, status: result.status,
		...(!result.ok && !result.body?.reason ? { reason: result.status === 409
			? 'session_authority_changed' : 'worker_group_coordination_unavailable' } : {}) };
};

const parseRouteBody = async (request) => {
	try {
		const body = await request?.json?.();
		return isObj(body) ? { ok: true, body } : { ok: false, error: 'Invalid JSON.' };
	} catch {
		return { ok: false, error: 'Invalid JSON.' };
	}
};

const routeError = (deps, result, headers) =>
	jsonResponse(
		deps,
		{ error: 'Worker group request failed.', reason: result.reason || 'worker_group_failed' },
		result.status || 403,
		headers,
	);

const resolveWorkerGroupSessionIdentity = ({ config, slug } = {}) => {
	const sessionSlug = canonicalWorkerGroupSessionSlug(slug);
	const sessionId = resolveCanonicalWorkerSessionIdHex(config);
	if (!sessionSlug || !sessionId) {
		return {
			ok: false,
			status: 503,
			reason: 'worker_group_session_identity_unavailable',
		};
	}
	return { ok: true, sessionSlug, sessionId };
};

const participantGroupCreationAllowed = (config) => config?.groupCreationPolicy === 'participants';

// Whether someone could join this group on their own right now, as a join link does.
const isSelfJoinableWorkerGroup = (group, nowMs) => {
	const joinEndsAt = Date.parse(trim(group?.joinEndsAt));
	return group?.joinMode === WORKER_GROUP_JOIN_MODES.OPEN && !(Number.isFinite(joinEndsAt) && joinEndsAt <= nowMs);
};

/** Whether a group listed with its member count has room under its own limit and the session's ceiling. */
const workerGroupHasRoom = (group, config) => {
	const limit = effectiveWorkerGroupMemberLimit(group.memberLimit, resolveWorkerGroupMemberCeiling(config?.groupMemberCeiling));
	return !limit || group.memberCount < limit;
};

/**
 * The groups a signed-out visitor may see: listed groups only. A private session shows them only to
 * someone whose join link names a listed group, so an unlisted group's link reveals nothing.
 * `invitedOnly`: a visitor to a session whose rule names groups, whose read invite has been checked for
 * `inviteGroupId`, sees that group and no other, listed or not.
 */
export const listWorkerGroupsForVisitor = async ({
	env,
	config,
	slug,
	inviteGroupId,
	invitedOnly = false,
	includeMemberCount = false,
	deps = {},
} = {}) => {
	const sessionIdentity = resolveWorkerGroupSessionIdentity({ config, slug });
	if (!sessionIdentity.ok) return sessionIdentity;
	const publicDiscovery = !invitedOnly && workerConfigAllowsAnonymousGroupDiscovery(config);
	const invite = publicDiscovery ? '' : normalizeWorkerGroupId(inviteGroupId);
	if (!publicDiscovery && !invite) return { ok: false, status: 403, reason: 'worker_group_discovery_not_public' };
	const ready = await (deps?.checkCoordinatedWorkerGroupReady || checkCoordinatedWorkerGroupReady)({
		env,
		slug,
		sessionId: sessionIdentity.sessionId,
	});
	if (!ready.ok) return ready;
	let result;
	try {
		result = await (deps?.listWorkerGroups || listWorkerGroups)({
			env,
			slug,
			sessionId: sessionIdentity.sessionId,
			admin: false,
			includeMemberCount,
			expectedGroupCount: ready.meta?.groupCount,
			...(invitedOnly ? { revealGroupId: invite } : {}),
		});
	} catch {
		result = {
			ok: false,
			status: 503,
			reason: 'worker_group_projection_unavailable',
		};
	}
	if (!result.ok) return result;
	const nowMs = Number(deps.now?.() || Date.now());
	if (!invite) return { ok: true, sessionIdentity, store: result.store, groups: result.groups };
	if (!result.groups.some((group) => group.groupId === invite)) {
		return { ok: false, status: 403, reason: 'worker_group_discovery_not_public' };
	}
	// A link shows group names, not who runs each group: a participant's group names its creator.
	const groups = result.groups
		.filter((group) => !invitedOnly || group.groupId === invite)
		.map(({ adminAddresses: _adminAddresses, ...group }) => group);
	return { ok: true, sessionIdentity, store: result.store, groups };
};

/** The groups a visitor could join on their own, for an AI to match them to. Empty when none may be shown. */
export const listSelfJoinableWorkerGroupsForVisitor = async (args = {}) => {
	try {
		// Counts only to leave out full groups; a signed-out visitor is never shown them.
		const result = await listWorkerGroupsForVisitor({ ...args, includeMemberCount: true });
		const nowMs = Number(args.deps?.now?.() || Date.now());
		if (!result.ok) return [];
		return result.groups
			.filter((group) => isSelfJoinableWorkerGroup(group, nowMs) && workerGroupHasRoom(group, args.config))
			.map(({ memberCount: _memberCount, ...group }) => group);
	} catch {
		return [];
	}
};

/** The groups a signed-in person could join on their own and hasn't yet, for their AI to match them to. */
export const listSelfJoinableWorkerGroupsForMember = async ({ env, config, slug, address, deps = {} } = {}) => {
	try {
		const sessionIdentity = resolveWorkerGroupSessionIdentity({ config, slug });
		const actor = resolveWorkerGroupPrincipal({ requesterAddress: address, deps });
		if (!sessionIdentity.ok || !actor.ok) return [];
		const { sessionId } = sessionIdentity;
		const ready = await (deps?.checkCoordinatedWorkerGroupReady || checkCoordinatedWorkerGroupReady)({ env, slug, sessionId });
		if (!ready.ok) return [];
		const listed = await (deps?.listWorkerGroups || listWorkerGroups)({
			env,
			slug,
			sessionId,
			actorPrincipalResult: actor,
			admin: false,
			includeMemberCount: true,
			expectedGroupCount: ready.meta?.groupCount,
		});
		const joined = await (deps?.listWorkerGroupMemberships || listWorkerGroupMemberships)({
			env,
			slug,
			sessionId,
			principal: actor.principal,
			deps,
		});
		if (!listed.ok || !joined.ok) return [];
		const joinedIds = new Set(joined.memberships.map((membership) => normalizeWorkerGroupId(membership?.group?.groupId)));
		const nowMs = Number(deps.now?.() || Date.now());
		return listed.groups.filter(
			(group) => isSelfJoinableWorkerGroup(group, nowMs) && !joinedIds.has(group.groupId) && workerGroupHasRoom(group, config),
		);
	} catch {
		return [];
	}
};

export const dispatchPublicWorkerGroupListRequest = async ({ request, config, env, slug, baseHeaders, invitedOnly = false, deps = {} } = {}) => {
	const sessionIdentity = resolveWorkerGroupSessionIdentity({ config, slug });
	if (!sessionIdentity.ok) return routeError(deps, sessionIdentity, baseHeaders);
	let params = new URLSearchParams();
	try {
		params = new URL(request?.url || '').searchParams;
	} catch {
		params = new URLSearchParams();
	}
	const inviteGroupIds = params.getAll('joinGroup');
	const inviteGroupId = inviteGroupIds.length === 1 ? normalizeWorkerGroupId(inviteGroupIds[0]) : '';
	if (!inviteGroupId && !workerConfigAllowsAnonymousGroupDiscovery(config)) {
		return routeError(
			deps,
			{
				status: 403,
				reason: 'worker_group_discovery_not_public',
			},
			baseHeaders,
		);
	}
	const requestedSessionId = resolveCanonicalWorkerSessionIdHex({ sessionId: params.get('sessionId') });
	if (requestedSessionId !== sessionIdentity.sessionId) {
		return routeError(
			deps,
			{
				status: 409,
				reason: 'worker_group_session_identity_mismatch',
			},
			baseHeaders,
		);
	}
	const result = await listWorkerGroupsForVisitor({ env, config, slug, inviteGroupId, invitedOnly, deps });
	if (!result.ok) return routeError(deps, result, baseHeaders);
	return jsonResponse(deps, { ok: true, ...sessionIdentity, store: result.store, groups: result.groups }, 200, baseHeaders);
};

// The admin actions on a group's one-use codes and password, by the coordinator operation each runs.
const WORKER_GROUP_SECRET_ACTIONS = Object.freeze({
	'groups/invites/add': 'invites-add',
	'groups/invites/list': 'invites-list',
	'groups/invites/revoke': 'invites-revoke',
	'groups/password/set': 'password-set',
});

// Adding or removing one of a group's admins, by the coordinator operation each runs.
const WORKER_GROUP_ADMIN_LIST_ACTIONS = Object.freeze({
	'groups/admins/add': 'admins-add',
	'groups/admins/remove': 'admins-remove',
});

// The signed actions a group's own admins may take for that group, as session
// admins may for every group. Making a group stays with the session.
export const WORKER_GROUP_ADMIN_ACTIONS = new Set([
	'groups/update',
	'groups/delete',
	'groups/add-member',
	'groups/remove-member',
	'groups/list',
	'groups/list-members',
	...Object.keys(WORKER_GROUP_SECRET_ACTIONS),
	...Object.keys(WORKER_GROUP_ADMIN_LIST_ACTIONS),
]);

// `asGroupAdmin`: the signer is not a session admin, so each action reaches only
// groups they administer, checked by the group coordinator as it acts.
export const dispatchAdminWorkerGroupRequest = async ({ action, body, config, env, slug, adminAddress, asGroupAdmin = false, expectedAuthority, headers, deps } = {}) => {
	const sessionIdentity = resolveWorkerGroupSessionIdentity({ config, slug });
	if (!sessionIdentity.ok) return routeError(deps, sessionIdentity, headers);
	const requestedSessionId = resolveCanonicalWorkerSessionIdHex({ sessionId: body?.sessionId });
	if (!requestedSessionId || requestedSessionId !== sessionIdentity.sessionId) {
		return routeError(
			deps,
			{
				status: 409,
				reason: 'worker_group_session_identity_mismatch',
			},
			headers,
		);
	}
	// A group admin acts only as the address that signed.
	const actor = normalizeWorkerGroupPrincipal(
		(!asGroupAdmin && body?.actorPrincipal) || { kind: 'evm_address', address: adminAddress || body?.address },
		deps,
	);
	if (!actor.ok) {
		return jsonResponse(deps, { error: 'Invalid admin principal.', reason: actor.reason }, 400, headers);
	}
	const groupAdmin = asGroupAdmin ? actor.principal.address : undefined;
	if (groupAdmin && !WORKER_GROUP_ADMIN_ACTIONS.has(action)) {
		return routeError(deps, { status: 403, reason: 'worker_group_admin_required' }, headers);
	}
	if (action === 'groups/reconcile-empty') {
		const result = await (deps?.reconcileCoordinatedWorkerGroupCapacity || reconcileCoordinatedWorkerGroupCapacity)({
			env,
			slug,
			sessionId: sessionIdentity.sessionId,
		});
		if (!result.ok) return routeError(deps, result, headers);
		return jsonResponse(
			deps,
			{
				ok: true,
				...sessionIdentity,
				store: 'durable_object',
				repaired: result.repaired === true,
				groupCount: Number(result.meta?.groupCount || 0),
			},
			200,
			headers,
		);
	}
	const coordinate = deps?.executeCoordinatedWorkerGroupMutation || executeCoordinatedWorkerGroupMutation;
	const mutate = (mutation) => coordinate({ ...mutation, ...(groupAdmin ? { groupAdmin } : {}) });
	if (action === 'groups/create') {
		const result = await mutate({
			expectedAuthority,
			env,
			slug,
			sessionId: sessionIdentity.sessionId,
			operation: 'create',
			input: body?.group || body,
			actorPrincipal: actor.principal,
		});
		if (!result.ok) return routeError(deps, result, headers);
		return jsonResponse(deps, { ok: true, ...sessionIdentity, store: result.store, group: result.group }, 200, headers);
	}
	if (action === 'groups/update') {
		// Admins change one at a time, through groups/admins/add and /remove, never with the group's details.
		const requested = body?.group || body;
		const { adminAddresses: _adminAddresses, adminAddress: _adminAddress, ...details } = isObj(requested) ? requested : {};
		const result = await mutate({
			expectedAuthority,
			env,
			slug,
			sessionId: sessionIdentity.sessionId,
			operation: 'update',
			groupId: body?.groupId || body?.group?.groupId,
			input: details,
			actorPrincipal: actor.principal,
		});
		if (!result.ok) return routeError(deps, result, headers);
		return jsonResponse(deps, { ok: true, ...sessionIdentity, store: result.store, group: result.group }, 200, headers);
	}
	if (Object.hasOwn(WORKER_GROUP_ADMIN_LIST_ACTIONS, action)) {
		const result = await mutate({
			expectedAuthority,
			env,
			slug,
			sessionId: sessionIdentity.sessionId,
			operation: WORKER_GROUP_ADMIN_LIST_ACTIONS[action],
			groupId: body?.groupId,
			input: { address: body?.admin },
			actorPrincipal: actor.principal,
		});
		if (!result.ok) return routeError(deps, result, headers);
		return jsonResponse(deps, { ok: true, ...sessionIdentity, store: result.store, group: result.group }, 200, headers);
	}
	if (action === 'groups/delete') {
		const result = await mutate({
			expectedAuthority,
			env,
			slug,
			sessionId: sessionIdentity.sessionId,
			operation: 'delete',
			groupId: body?.groupId || body?.group?.groupId,
			actorPrincipal: actor.principal,
		});
		if (!result.ok) return routeError(deps, result, headers);
		return jsonResponse(
			deps,
			{
				ok: true,
				...sessionIdentity,
				store: result.store,
				groupId: result.groupId,
				removedMembers: result.removedMembers,
			},
			200,
			headers,
		);
	}
	if (action === 'groups/add-member') {
		const result = await mutate({
			expectedAuthority,
			env,
			slug,
			sessionId: sessionIdentity.sessionId,
			operation: 'add-member',
			groupId: body?.groupId,
			principal: body?.principal || body?.member,
			actorPrincipal: actor.principal,
		});
		if (!result.ok) return routeError(deps, result, headers);
		return jsonResponse(
			deps,
			{
				ok: true,
				...sessionIdentity,
				store: result.store,
				group: result.group,
				member: result.member,
			},
			200,
			headers,
		);
	}
	if (action === 'groups/remove-member') {
		const result = await mutate({
			expectedAuthority,
			env,
			slug,
			sessionId: sessionIdentity.sessionId,
			operation: 'remove-member',
			groupId: body?.groupId,
			principal: body?.principal || body?.member,
			actorPrincipal: actor.principal,
			remover: 'admin',
		});
		if (!result.ok) return routeError(deps, result, headers);
		return jsonResponse(
			deps,
			{
				ok: true,
				...sessionIdentity,
				store: result.store,
				groupId: result.groupId,
				principal: result.principal,
			},
			200,
			headers,
		);
	}
	if (Object.hasOwn(WORKER_GROUP_SECRET_ACTIONS, action)) {
		const result = await mutate({
			expectedAuthority,
			env,
			slug,
			sessionId: sessionIdentity.sessionId,
			operation: WORKER_GROUP_SECRET_ACTIONS[action],
			groupId: body?.groupId,
			input: Object.fromEntries(
				['hashes', 'expiresAt', 'cursor', 'limit', 'allUnused', 'signer', 'passwordCopyId']
					.filter((key) => Object.hasOwn(body || {}, key))
					.map((key) => [key, body[key]]),
			),
			actorPrincipal: actor.principal,
		});
		if (!result.ok) return routeError(deps, result, headers);
		const { ok: _ok, status: _status, store: _store, ...answer } = result;
		return jsonResponse(deps, { ok: true, ...sessionIdentity, ...answer }, 200, headers);
	}
	if (action === 'groups/list') {
		const ready = await (deps?.checkCoordinatedWorkerGroupReady || checkCoordinatedWorkerGroupReady)({
			env,
			slug,
			sessionId: sessionIdentity.sessionId,
		});
		if (!ready.ok) return routeError(deps, ready, headers);
		let result;
		try {
			result = await listWorkerGroups({
				env,
				slug,
				sessionId: sessionIdentity.sessionId,
				actorPrincipalResult: actor,
				admin: true,
				includeMemberCount: true,
				expectedGroupCount: ready.meta?.groupCount,
				...(groupAdmin ? { groupAdmin } : {}),
			});
		} catch {
			result = {
				ok: false,
				status: 503,
				reason: 'worker_group_projection_unavailable',
			};
		}
		if (!result.ok) return routeError(deps, result, headers);
		// Someone who runs none of the session's groups is refused, as before group admins.
		if (groupAdmin && !result.groups.length) {
			return routeError(deps, { status: 403, reason: 'worker_group_admin_required' }, headers);
		}
		return jsonResponse(deps, { ok: true, ...sessionIdentity, store: result.store, groups: result.groups }, 200, headers);
	}
	if (action === 'groups/list-members') {
		const ready = await (deps?.checkCoordinatedWorkerGroupReady || checkCoordinatedWorkerGroupReady)({
			env,
			slug,
			sessionId: sessionIdentity.sessionId,
		});
		if (!ready.ok) return routeError(deps, ready, headers);
		let result;
		try {
			result = await listWorkerGroupMembers({
				env,
				slug,
				sessionId: sessionIdentity.sessionId,
				groupId: body?.groupId,
				cursor: body?.cursor,
				limit: body?.limit,
				...(groupAdmin ? { groupAdmin } : {}),
			});
		} catch {
			result = {
				ok: false,
				status: 503,
				reason: 'worker_group_projection_unavailable',
			};
		}
		if (!result.ok) return routeError(deps, result, headers);
		return jsonResponse(
			deps,
			{
				ok: true,
				...sessionIdentity,
				store: result.store,
				group: result.group,
				members: result.members,
				nextCursor: result.nextCursor,
			},
			200,
			headers,
		);
	}
	return null;
};

export const workerGroupsRoute = async ({
	path,
	method,
	request,
	config,
	env,
	slug,
	requesterAddress,
	expectedAuthority,
	baseHeaders,
	deps,
} = {}) => {
	const sessionIdentity = resolveWorkerGroupSessionIdentity({ config, slug });
	if (!sessionIdentity.ok) return routeError(deps, sessionIdentity, baseHeaders);
	let routeBody = null;
	let requestedSessionId = '';
	if (method === 'POST') {
		const parsed = await parseRouteBody(request);
		if (!parsed.ok) return jsonResponse(deps, { error: parsed.error }, 400, baseHeaders);
		routeBody = parsed.body;
		requestedSessionId = resolveCanonicalWorkerSessionIdHex({ sessionId: routeBody.sessionId });
	} else if (method === 'GET') {
		try {
			requestedSessionId = resolveCanonicalWorkerSessionIdHex({
				sessionId: new URL(request?.url || '').searchParams.get('sessionId'),
			});
		} catch {
			requestedSessionId = '';
		}
	}
	if (requestedSessionId !== sessionIdentity.sessionId) {
		return routeError(
			deps,
			{
				status: 409,
				reason: 'worker_group_session_identity_mismatch',
			},
			baseHeaders,
		);
	}
	const actor = resolveWorkerGroupPrincipal({ requesterAddress, deps });
	if (!actor.ok) {
		return jsonResponse(deps, { error: 'Missing worker group principal.', reason: actor.reason }, 401, baseHeaders);
	}
	if (path === '/groups/my-memberships' && (method === 'GET' || method === 'POST')) {
		const ready = await (deps?.checkCoordinatedWorkerGroupReady || checkCoordinatedWorkerGroupReady)({
			env,
			slug,
			sessionId: sessionIdentity.sessionId,
		});
		if (!ready.ok) return routeError(deps, ready, baseHeaders);
		let result;
		try {
			result = await listWorkerGroupMemberships({
				env,
				slug,
				sessionId: sessionIdentity.sessionId,
				principal: actor.principal,
				deps,
			});
		} catch {
			result = {
				ok: false,
				status: 503,
				reason: 'worker_group_projection_unavailable',
			};
		}
		if (!result.ok) return routeError(deps, result, baseHeaders);
		return jsonResponse(
			deps,
			{
				ok: true,
				...sessionIdentity,
				store: result.store,
				principal: result.principal,
				memberships: result.memberships,
			},
			200,
			baseHeaders,
		);
	}
	if (path === '/groups/members' && (method === 'GET' || method === 'POST')) {
		const ready = await (deps?.checkCoordinatedWorkerGroupReady || checkCoordinatedWorkerGroupReady)({
			env,
			slug,
			sessionId: sessionIdentity.sessionId,
		});
		if (!ready.ok) return routeError(deps, ready, baseHeaders);
		let result;
		try {
			const requestUrl = method === 'GET' ? new URL(request?.url || '') : null;
			result = await (deps?.listWorkerGroupMembersForPrincipal || listWorkerGroupMembersForPrincipal)({
				env,
				slug,
				sessionId: sessionIdentity.sessionId,
				groupId: method === 'GET' ? requestUrl?.searchParams.get('groupId') : routeBody?.groupId,
				principal: actor.principal,
				cursor: method === 'GET' ? requestUrl?.searchParams.get('cursor') : routeBody?.cursor,
				limit: method === 'GET' ? requestUrl?.searchParams.get('limit') : routeBody?.limit,
				known: method === 'GET' ? requestUrl?.searchParams.get('known') : routeBody?.known,
				deps,
			});
		} catch {
			result = {
				ok: false,
				status: 503,
				reason: 'worker_group_projection_unavailable',
			};
		}
		if (!result.ok) return routeError(deps, result, baseHeaders);
		return jsonResponse(
			deps,
			{
				ok: true,
				...sessionIdentity,
				store: result.store,
				group: result.group,
				members: result.members,
				memberCount: result.memberCount,
				nextCursor: result.nextCursor,
				...(result.version ? { version: result.version } : {}),
				...(result.unchanged ? { unchanged: true } : {}),
			},
			200,
			baseHeaders,
		);
	}
	if (path === '/groups/list' && (method === 'GET' || method === 'POST')) {
		const ready = await (deps?.checkCoordinatedWorkerGroupReady || checkCoordinatedWorkerGroupReady)({
			env,
			slug,
			sessionId: sessionIdentity.sessionId,
		});
		if (!ready.ok) return routeError(deps, ready, baseHeaders);
		let result;
		try {
			result = await listWorkerGroups({
				env,
				slug,
				sessionId: sessionIdentity.sessionId,
				actorPrincipalResult: actor,
				admin: false,
				includeMemberCount: true,
				expectedGroupCount: ready.meta?.groupCount,
			});
		} catch {
			result = {
				ok: false,
				status: 503,
				reason: 'worker_group_projection_unavailable',
			};
		}
		if (!result.ok) return routeError(deps, result, baseHeaders);
		return jsonResponse(deps, { ok: true, ...sessionIdentity, store: result.store, groups: result.groups }, 200, baseHeaders);
	}
	if (path === '/groups/create' && method === 'POST') {
		if (!participantGroupCreationAllowed(config)) {
			return routeError(
				deps,
				{
					status: 403,
					reason: 'worker_group_creation_admin_only',
				},
				baseHeaders,
			);
		}
		const mutate = deps?.executeCoordinatedWorkerGroupMutation || executeCoordinatedWorkerGroupMutation;
		const result = await mutate({
			expectedAuthority,
			env,
			slug,
			sessionId: sessionIdentity.sessionId,
			operation: 'create',
			input: {
				label: routeBody?.group?.label,
				description: routeBody?.group?.description,
				imageUrl: routeBody?.group?.imageUrl,
				tags: routeBody?.group?.tags,
				documentURLs: routeBody?.group?.documentURLs,
				memberLimit: routeBody?.group?.memberLimit,
				joinEndsAt: routeBody?.group?.joinEndsAt,
				// Whoever makes the group is its first admin; they may name others.
				adminAddresses: [actor.principal?.address].concat(routeBody?.group?.adminAddresses ?? []),
				joinMode: WORKER_GROUP_JOIN_MODES.OPEN,
				memberVisibility: WORKER_GROUP_MEMBER_VISIBILITY.SESSION,
				removalAuth: routeBody?.group?.removalAuth,
			},
			actorPrincipal: actor.principal,
		});
		if (!result.ok) return routeError(deps, result, baseHeaders);
		return jsonResponse(deps, { ok: true, ...sessionIdentity, store: result.store, group: result.group }, 200, baseHeaders);
	}
	if (path === '/groups/join' && method === 'POST') {
		const mutate = deps?.executeCoordinatedWorkerGroupMutation || executeCoordinatedWorkerGroupMutation;
		const result = await mutate({
			expectedAuthority,
			env,
			slug,
			sessionId: sessionIdentity.sessionId,
			operation: 'join',
			groupId: routeBody.groupId,
			principal: actor.principal,
			actorPrincipal: actor.principal,
			// Only the coordinator reads these; they are never stored or logged.
			credential: { secret: routeBody.secret, proof: routeBody.proof },
		});
		// Joining again is a no-op and finishes an interrupted join, so a busy
		// answer carries the text and the wait clients use to send it again.
		if (!result.ok && result.status === 503 && TRANSIENT_WORKER_GROUP_REASONS.has(result.reason)) {
			const headers = new Headers(baseHeaders || {});
			headers.set('Retry-After', '1');
			return jsonResponse(deps, { error: SESSION_COORDINATOR_UNAVAILABLE, reason: result.reason || 'worker_group_failed' }, 503, headers);
		}
		if (!result.ok) return routeError(deps, result, baseHeaders);
		if (!Number.isSafeInteger(result.memberCount) || result.memberCount < 0) {
			return routeError(deps, { status: 503, reason: 'worker_group_projection_unavailable' }, baseHeaders);
		}
		return jsonResponse(
			deps,
			{
				ok: true,
				...sessionIdentity,
				store: result.store,
				group: result.group,
				member: result.member,
				memberCount: result.memberCount,
			},
			200,
			baseHeaders,
		);
	}
	if (path === '/groups/leave' && method === 'POST') {
		const mutate = deps?.executeCoordinatedWorkerGroupMutation || executeCoordinatedWorkerGroupMutation;
		const result = await mutate({
			expectedAuthority,
			env,
			slug,
			sessionId: sessionIdentity.sessionId,
			operation: 'remove-member',
			groupId: routeBody.groupId,
			// A participant may only remove the principal authenticated by this
			// request. Never accept a caller-supplied principal on this route.
			principal: actor.principal,
			actorPrincipal: actor.principal,
			remover: 'member',
		});
		// Leaving a group that doesn't exist reads as leaving one you aren't in,
		// so the answer never shows whether an unlisted group is there.
		if (result.reason === 'worker_group_not_found') {
			return routeError(deps, { status: 404, reason: 'worker_group_member_not_found' }, baseHeaders);
		}
		if (!result.ok) return routeError(deps, result, baseHeaders);
		if (!Number.isSafeInteger(result.memberCount) || result.memberCount < 0) {
			return routeError(deps, { status: 503, reason: 'worker_group_projection_unavailable' }, baseHeaders);
		}
		// Someone who left still sees a listed group, so the answer keeps it.
		const retainGroup = result.group?.listed === true;
		return jsonResponse(
			deps,
			{
				ok: true,
				...sessionIdentity,
				store: result.store,
				groupId: result.groupId,
				principal: result.principal,
				...(retainGroup ? { group: result.group, memberCount: result.memberCount } : {}),
			},
			200,
			baseHeaders,
		);
	}
	return jsonResponse(deps, { error: 'Not found.' }, 404, baseHeaders);
};

export const __test__workerGroups = {
	readGroupRecord,
	readMembershipRecord,
	redactGroupForMember,
	resolveWorkerGroupStore,
	scanWorkerGroupRecordsForIdentity,
};

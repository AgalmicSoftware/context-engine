import { isResponseFieldEnvelope } from '../../shared/encryption/envelopeValidation.mjs';
import { UPLOAD_TOO_LARGE_ERROR } from './uploadSizeLimits.js';

const KIB = 1024;
const decoder = new TextDecoder();
const encoder = new TextEncoder();

// Questions, surveys, and responses are small JSON records that every reader
// downloads, so they get bounded caps. Documents, media, and images keep the
// deployment-wide CE_MAX_UPLOAD_BYTES limit.
export const STORAGE_RESOURCE_MAX_BYTES = Object.freeze({
  questions: 128 * KIB,
  surveys: 256 * KIB,
  // A survey submission bundles every changed answer, so it gets more room
  // than one answer; each bundled answer still has the per-answer cap.
  responses: 2 * 1024 * KIB,
});
// One answer as stored, including its encrypted field envelopes. Locking a
// field pads it to 128 bytes, base64-encodes it (4/3) and adds about 2 KiB of
// recipients, so answer and comment text within MAX_RESPONSE_PLAINTEXT_BYTES
// (their JSON strings in UTF-8) stay under this cap even when both and both
// ratings are locked: about 72 KiB, leaving room for the copied prompt and Lit
// recipients. Clients check the plaintext budget before upload.
export const MAX_RESPONSE_ITEM_BYTES = 96 * KIB;
export const MAX_RESPONSE_PLAINTEXT_BYTES = 48 * KIB;

// Question ids are keccak hashes and survey ids sha256 hashes (0x + 64 hex);
// this also admits short fixture ids while keeping index keys bounded.
const RESOURCE_ID_RE = /^[a-z0-9][a-z0-9._:-]{0,127}$/;

export const isStorageResourceId = (value) => typeof value === 'string' && RESOURCE_ID_RE.test(value);

const isObj = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim() !== '';
const jsonBytes = (value) => encoder.encode(JSON.stringify(value)).byteLength;

const invalid = (resource, detail) => ({ ok: false, status: 400, error: `Invalid ${resource} payload: ${detail}.` });

// Mirrors the client's hydration key: questions use id, questionId, or
// questionID; surveys use surveyID or id.
export const readStoragePayloadResourceId = (resource, payload) => {
  const raw = resource === 'questions'
    ? (payload?.id || payload?.questionId || payload?.questionID)
    : (payload?.surveyID || payload?.id);
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
};

const validateResponseItem = (item, label) => {
  if (!isObj(item) || !isText(item.questionID || item.questionId)) {
    return invalid('responses', `${label} needs a questionID`);
  }
  // Readers take either spelling, so one answer naming two questions would be
  // checked against one and counted under the other.
  if (isText(item.questionID) && isText(item.questionId) &&
      item.questionID.trim().toLowerCase() !== item.questionId.trim().toLowerCase()) {
    return invalid('responses', `${label} names two different questions`);
  }
  if (jsonBytes(item) > MAX_RESPONSE_ITEM_BYTES) {
    return {
      ok: false,
      status: 413,
      error: `${UPLOAD_TOO_LARGE_ERROR} Each answer may use at most ${MAX_RESPONSE_ITEM_BYTES} bytes.`,
    };
  }
  for (const key of ['answer', 'additional']) {
    const field = item[key];
    if (!isObj(field)) continue;
    if (field.encrypted === true && !isResponseFieldEnvelope(field.encryptedPortion)) {
      return invalid('responses', `${label}.${key} requires a valid encrypted envelope`);
    }
    if (typeof field.value === 'string' && field.value.trim() === '*' && field.encrypted !== true) {
      return invalid('responses', `${label}.${key}: A lone * can't be saved; add more text`);
    }
  }
  return null;
};

const WORKER_FIELD_RECIPIENT = 'worker-response-field-v1';
const MAX_ANSWER_DEPTH = 12;

// Readers find an envelope under several field names, as a string or an object, so every value
// of an answer is searched for a Worker recipient. One hidden deeper than any answer nests counts
// as another account's.
const collectFieldKeyOwners = (value, owners, depth) => {
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text.startsWith('{')) return;
    try { value = JSON.parse(text); } catch { return; }
  }
  if (!value || typeof value !== 'object') return;
  if (depth > MAX_ANSWER_DEPTH) {
    if (JSON.stringify(value).includes(WORKER_FIELD_RECIPIENT)) owners.add('');
    return;
  }
  if (value.type === WORKER_FIELD_RECIPIENT) owners.add(String(value.policy?.owner ?? '').toLowerCase());
  for (const child of Object.values(value)) collectFieldKeyOwners(child, owners, depth + 1);
};

// The accounts an answer's Worker-wrapped field keys were wrapped for. The wrap route names the
// signed-in account, so each of an answer's own fields names the account that uploads it.
export const responseFieldKeyOwners = (payload) => {
  const owners = new Set();
  collectFieldKeyOwners(payload, owners, 0);
  return owners;
};

// Size and basic shape checks for the JSON records readers depend on. Returns
// the parsed payload and its resource id so callers do not parse twice.
export const validateStorageUploadPayload = ({ resource, bytes, payloadEncrypted = false } = {}) => {
  const maxBytes = STORAGE_RESOURCE_MAX_BYTES[resource];
  if (!maxBytes) return { ok: true };
  if (Number(bytes?.byteLength || 0) > maxBytes) {
    return {
      ok: false,
      status: 413,
      error: `${UPLOAD_TOO_LARGE_ERROR} Maximum allowed ${resource} upload is ${maxBytes} bytes.`,
    };
  }
  if (payloadEncrypted) {
    // Client-encrypted answers are opaque here; questions and surveys must
    // stay readable so the Worker can check who owns their id.
    return resource === 'responses' ? { ok: true } : invalid(resource, 'expected plaintext JSON');
  }

  let payload;
  try {
    payload = JSON.parse(decoder.decode(bytes || new Uint8Array()));
  } catch {
    return invalid(resource, 'expected JSON');
  }
  if (!isObj(payload)) return invalid(resource, 'expected a JSON object');

  if (resource === 'responses') {
    if (payload.responses !== undefined) {
      if (!Array.isArray(payload.responses) || !payload.responses.length) {
        return invalid(resource, 'responses must be a non-empty array');
      }
      // A bundle's answers are its responses alone; one beside them would go unchecked.
      if (['questionID', 'questionId', 'answer'].some((field) => payload[field] !== undefined)) {
        return invalid(resource, 'a bundle carries its answers in responses only');
      }
      for (const [index, item] of payload.responses.entries()) {
        const failure = validateResponseItem(item, `responses[${index}]`);
        if (failure) return failure;
      }
      return { ok: true, payload };
    }
    return validateResponseItem(payload, 'an answer') || { ok: true, payload };
  }

  const resourceId = readStoragePayloadResourceId(resource, payload);
  if (!isStorageResourceId(resourceId)) {
    return invalid(resource, 'expected a string id of up to 128 letters, digits, or ._:- characters');
  }
  if (resource === 'questions') {
    if (!isText(payload.type)) return invalid(resource, 'expected a string type');
    if (payload.prompt != null && typeof payload.prompt !== 'string') {
      return invalid(resource, 'expected a string prompt');
    }
    if (payload.options != null && !Array.isArray(payload.options)) {
      return invalid(resource, 'expected an options array');
    }
    if (Array.isArray(payload.options) && payload.options.some((option) => typeof option !== 'string')) {
      return invalid(resource, 'expected options to be strings');
    }
  } else {
    if (typeof payload.title !== 'string') return invalid(resource, 'expected a string title');
    if (payload.questionIDs != null && (
      !Array.isArray(payload.questionIDs) || payload.questionIDs.some((id) => typeof id !== 'string')
    )) {
      return invalid(resource, 'expected questionIDs to be a list of strings');
    }
  }
  return { ok: true, payload, resourceId };
};

import { normalizeRatingScale } from './ratingValue.js';
import { getVoiceCredits, validateQuadraticAllocation } from '../../../../shared/questions/quadraticAllocation.mjs';
import { isBlankQuadraticAllocation } from './quadraticAnswer';
import { tr } from '../i18n/translate';
/**
 * @file compareUsers.js
 * @module compareUsers
 * @description User comparison algorithms — pure math and deterministic computation helpers
 *              for PCA, clustering, similarity scoring, and stance encoding.
 *
 * Key exports: buildUsersFromCaches, pcaLiteCompass, deriveUserLabels
 */

// Purpose: centralize compare/computation helpers (pure math + deterministic logic).
// No LLM, no network, no React. Pure functions only.

/* =========================
 * Tiny helpers
 * ========================= */

import { createLogger } from '../logging.js';
import {
  buildOnchainSbtMembershipIdentity,
  projectOnchainSbtMembership,
  selectCanonicalMembershipProjection,
  type CanonicalMembershipIdentity,
  type CanonicalMembershipProjection,
} from '../../domains/membership/membershipProjection';
import { getSbtDisplayName, getSbtMaskedFieldValue } from '../sbt/sbtDisplayNames.js';
import { RATING_MAX, RATING_MIN } from './ratingValue.js';
import { hashSeed, mulberry32 } from './seededPrng.js';

type UnknownRecord = Record<string, unknown>;

interface CompareSbtEntry extends UnknownRecord {
  name?: string;
  sbtName?: string;
  label?: string;
  token?: string;
  address?: string;
  compareKey?: string;
  sbtAddress?: string;
  sbtInfo?: UnknownRecord;
}

interface CompareQuestion extends UnknownRecord {
  id?: string;
  questionID?: string;
  questionId?: string;
  type?: string;
  prompt?: string;
  answer?: unknown;
  importance?: unknown;
  tags?: unknown;
  additionalComment?: string;
}

interface CompareSurvey extends UnknownRecord {
  id?: string;
  title?: string;
}

export interface CompareUser extends UnknownRecord {
  address?: string;
  addressLower?: string;
  label?: string;
  sbts?: CompareSbtEntry[];
  questions?: CompareQuestion[];
  surveys?: unknown[];
  tokens?: Map<string, StanceToken>;
}

interface BuiltCompareSbtEntry extends CompareSbtEntry {
  name: string;
  address: string;
  compareKey: string;
  kind: 'sbt_onchain';
  membershipKey: string;
  chainId: string;
  sessionSlug: string;
}

export interface BuiltCompareUser extends CompareUser {
  address: string;
  sbts: BuiltCompareSbtEntry[];
  questions: CompareQuestion[];
  surveys: CompareSurvey[];
}

export type BuildUsersFromCachesOptions = {
  sessionSlug?: unknown;
};

interface StanceToken {
  sign: number;
  weight: number;
}

interface EncodedStances {
  tokens: Map<string, StanceToken>;
}

interface CompassAxis {
  id: 'x' | 'y';
  negativeLabel?: string;
  positiveLabel?: string;
  label: string;
  description: string;
}

interface CompassPoint {
  address: string;
  x: number;
  y: number;
}

interface CompassBundle {
  axes: CompassAxis[];
  points: CompassPoint[];
  evidence: {
    x: string[];
    y: string[];
  };
}

interface SbtAggregate {
  identity: CanonicalMembershipIdentity;
  sbtAddress: string;
  sbtInfo: UnknownRecord | null;
  ownershipByAddress: Record<string, CanonicalMembershipProjection | undefined>;
}

interface BookmarkEntry {
  [key: string]: unknown;
  address: string;
  addressLower: string;
  label: string;
}

const asRecord = (value: unknown): UnknownRecord =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as UnknownRecord) : {};
const asRecordOrNull = (value: unknown): UnknownRecord | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as UnknownRecord) : null;

const cacheLog = createLogger('cache');

const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);
const toLower = (s: unknown): string =>
  String(s || '')
    .toLowerCase()
    .trim();
const MASKED_SBT_LABEL = getSbtMaskedFieldValue();

export function getCompareSbtLabel(entry: Partial<CompareSbtEntry> | null = null): string {
  const info = entry?.sbtInfo;
  const displayName = info && typeof info === 'object' ? getSbtDisplayName(info) : '';
  return String(displayName || entry?.name || entry?.sbtName || entry?.label || entry?.token || '').trim();
}

export function getCompareSbtKey(entry: Partial<CompareSbtEntry> | null = null): string {
  const explicitKey = toLower(entry?.compareKey);
  if (explicitKey) return explicitKey;
  const label = getCompareSbtLabel(entry);
  const address = toLower(entry?.address || entry?.sbtAddress || entry?.sbtInfo?.sbtAddress || '');
  if (label === MASKED_SBT_LABEL && address) return address;
  return toLower(label) || address;
}

export function shortenPlain(addr: unknown): string {
  const a = String(addr || '');
  return /^0x[0-9a-fA-F]{40}$/.test(a) && a.length > 10 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

export function isValidAddress(address: unknown): boolean {
  const s = String(address || '').trim();
  return /^0x[0-9a-fA-F]{40}$/.test(s) || s.endsWith('.eth');
}

/* =========================
 * Opinion encoding (merged from opinionEncoding.js)
 * ========================= */
function importanceMultiplier(imp: unknown): number {
  const n = typeof imp === 'number' ? imp : imp != null ? Number(imp) : NaN;
  return clamp(isFinite(n) ? 1 + n / 10 : 1, 1, 2);
}
function normalizeBinarySign(val: unknown): number {
  const v = typeof val === 'string' ? toLower(val) : val;
  if (v === true || v === 'true' || v === 'agree' || v === 'yes' || v === 'y') return 1;
  if (v === false || v === 'false' || v === 'disagree' || v === 'no' || v === 'n') return -1;
  if (v === 'unsure' || v === 'unknown' || v === 'neutral' || v === 'null' || v === '0') return 0;
  return 0;
}
// Exported for cross-implementation parity fixtures. Without a usable question
// scale, answers are read on the canonical 0-10 scale.
export function normalizeRatingSignedValue(valRaw: unknown, scale?: unknown): number {
  const scaleRecord = scale && typeof scale === 'object' ? (scale as Record<string, unknown>) : {};
  const scaleMin = scaleRecord.min;
  const scaleMax = scaleRecord.max;
  const hasScale =
    typeof scaleMin === 'number' &&
    typeof scaleMax === 'number' &&
    Number.isFinite(scaleMin) &&
    Number.isFinite(scaleMax) &&
    scaleMax > scaleMin;
  const min = hasScale ? scaleMin : RATING_MIN;
  const max = hasScale ? scaleMax : RATING_MAX;
  const v = typeof valRaw === 'number' ? valRaw : Number(valRaw);
  const span = max - min;
  if (!Number.isFinite(v) || v < min || v > max || span <= 0) return 0;
  const mid = (min + max) / 2;
  return clamp((2 * (v - mid)) / span, -1, 1);
}
function makeToken(qid: unknown, option: unknown = undefined): string {
  const q = toLower(qid);
  return option != null ? `${q}::${toLower(option)}` : q;
}

/** encodeStancesForUser(user) → { tokens: Map<token,{sign,weight}> } */
export function encodeStancesForUser(user: Partial<CompareUser> = {}): EncodedStances {
  const tokens = new Map<string, StanceToken>();
  const questions = Array.isArray(user?.questions) ? user.questions : [];
  for (const q of questions) {
    const qid = q?.id || q?.questionID || q?.questionId;
    if (!qid) continue;
    const type = toLower(q?.type || '');
    const ans = q?.answer;
    if (ans == null || ans === '*' || (typeof ans === 'string' && ans.trim() === '')) continue;
    const impMul = importanceMultiplier(q?.importance);
    if (type === 'binary') {
      const sign = normalizeBinarySign(ans);
      if (sign !== 0) tokens.set(makeToken(qid), { sign, weight: 1 * impMul });
    } else if (type === 'rating') {
      const v = normalizeRatingSignedValue(ans, q?.scale);
      if (v !== 0) tokens.set(makeToken(qid), { sign: v > 0 ? 1 : -1, weight: Math.abs(v) * impMul });
    } else if (type === 'quadratic' && Array.isArray(ans) && ans.length >= 2 && ans.every(Number.isSafeInteger)) {
      ans.forEach((vote, index) => {
        if (vote !== 0)
          tokens.set(makeToken(qid, String(index)), { sign: vote > 0 ? 1 : -1, weight: Math.abs(vote) * impMul });
      });
    } else if (type === 'multichoice') {
      const arr = Array.isArray(ans) ? ans : typeof ans === 'string' ? [ans] : [];
      for (const opt of arr) {
        const s = String(opt || '').trim();
        if (s) tokens.set(makeToken(qid, s), { sign: 1, weight: 1 * impMul });
      }
    }
  }
  return { tokens };
}

/** pcaLiteCompass(users) → deterministic axes+points in [-1,1] */
export function pcaLiteCompass(users: CompareUser[] = []): CompassBundle {
  const safe = Array.isArray(users) ? users : [];
  const addrList = safe.map((u) => String(u?.address || '').toLowerCase());
  const encs = safe.map(encodeStancesForUser);
  const tokenSet = new Set<string>();
  encs.forEach((e) => e.tokens.forEach((_, t) => tokenSet.add(t)));
  const tokens = Array.from(tokenSet);
  const U = safe.length,
    T = tokens.length;
  const axes: CompassAxis[] = [
    // i18n-ignore: compass bundle data; the local fallback axes are never drawn
    { id: 'x', label: 'Axis 1', description: 'First principal direction of encoded opinions.' },
    // i18n-ignore: compass bundle data; the local fallback axes are never drawn
    { id: 'y', label: 'Axis 2', description: 'Second principal direction of encoded opinions.' },
  ];
  if (U <= 1 || T === 0) {
    const points = addrList.map((a, i) => ({ address: a, x: U > 1 ? clamp(-1 + (2 * i) / (U - 1), -1, 1) : 0, y: 0 }));
    return { axes, points, evidence: { x: [], y: [] } };
  }
  const X: number[][] = Array.from({ length: U }, () => Array(T).fill(0));
  for (let i = 0; i < U; i++) {
    const m = encs[i].tokens;
    for (let j = 0; j < T; j++) {
      const cell = m.get(tokens[j]);
      X[i][j] = cell ? cell.sign * cell.weight : 0;
    }
  }
  const means = Array(T).fill(0);
  for (let j = 0; j < T; j++) {
    let s = 0;
    for (let i = 0; i < U; i++) s += X[i][j];
    means[j] = s / U;
    for (let i = 0; i < U; i++) X[i][j] -= means[j];
  }
  let allZero = true;
  outer: for (let i = 0; i < U; i++) {
    for (let j = 0; j < T; j++) {
      if (X[i][j] !== 0) {
        allZero = false;
        break outer;
      }
    }
  }
  if (allZero) {
    const points = addrList.map((a, i) => ({ address: a, x: U > 1 ? clamp(-1 + (2 * i) / (U - 1), -1, 1) : 0, y: 0 }));
    return { axes, points, evidence: { x: [], y: [] } };
  }
  const rand = mulberry32(hashSeed(JSON.stringify({ addresses: addrList, tokens })));
  const Av = (v: number[]): number[] => {
    const y = Array<number>(U).fill(0);
    for (let i = 0; i < U; i++) {
      let s = 0;
      const row = X[i];
      for (let j = 0; j < T; j++) s += row[j] * v[j];
      y[i] = s;
    }
    return y;
  };
  const ATy = (y: number[]): number[] => {
    const z = Array<number>(T).fill(0);
    for (let j = 0; j < T; j++) {
      let s = 0;
      for (let i = 0; i < U; i++) s += X[i][j] * y[i];
      z[j] = s;
    }
    return z;
  };
  const dot = (a: number[], b: number[]): number => a.reduce((s, v, i) => s + v * b[i], 0);
  const norm = (v: number[]): number => {
    let sum = 0;
    for (let i = 0; i < v.length; i++) sum += v[i] * v[i];
    return Math.sqrt(sum);
  };
  const scale = (v: number[], k: number): number[] => v.map((x) => x * k);
  const sub = (a: number[], b: number[]): number[] => a.map((x, i) => x - b[i]);
  const powerIter = (q: number[] | null = null, iters = 10): number[] => {
    let v = Array(T)
      .fill(0)
      .map(() => rand() - 0.5);
    let vn = norm(v) || 1;
    v = scale(v, 1 / vn);
    for (let k = 0; k < iters; k++) {
      let w = ATy(Av(v));
      if (q) {
        const proj = dot(w, q);
        w = sub(w, scale(q, proj));
      }
      const wn = norm(w) || 1;
      v = scale(w, 1 / wn);
    }
    return v;
  };
  const v1 = powerIter(null, 10),
    v2 = powerIter(v1, 10);
  const s1 = Av(v1),
    s2 = Av(v2);
  const S1 = s1.reduce((a, b) => a + b, 0) >= 0 ? s1 : s1.map((v) => -v);
  const S2 = s2.reduce((a, b) => a + b, 0) >= 0 ? s2 : s2.map((v) => -v);
  const rawMaxAbs = (arr: number[]): number => arr.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  const maxAbsS1 = rawMaxAbs(S1);
  const maxAbsS2 = rawMaxAbs(S2);
  const adjustedS2 = maxAbsS1 > 0 && maxAbsS2 < 1e-6 * maxAbsS1 ? S2.map(() => 0) : S2;
  const Xmax = Math.max(1e-9, maxAbsS1);
  const Ymax = Math.max(1e-9, rawMaxAbs(adjustedS2));
  const points = addrList.map((a, i) => ({
    address: a,
    x: clamp(S1[i] / Xmax, -1, 1),
    y: clamp(adjustedS2[i] / Ymax, -1, 1),
  }));
  return { axes, points, evidence: { x: [], y: [] } };
}

/** sanitizeCompass(bundle, addressesInOrder?) – clamp points, ensure axes & order */
export function sanitizeCompass(bundle: unknown, addressesInOrder: unknown[] = []): CompassBundle | null {
  if (!bundle || typeof bundle !== 'object') return null;
  const bundleRecord = asRecord(bundle);
  const axIn = Array.isArray(bundleRecord.axes) ? bundleRecord.axes.map(asRecord) : [];
  const axX = axIn.find((a) => String(a?.id || '').toLowerCase() === 'x') || axIn[0] || {};
  const axY = axIn.find((a) => String(a?.id || '').toLowerCase() === 'y') || axIn[1] || {};
  const axes: CompassAxis[] = [
    {
      id: 'x',
      // i18n-ignore: compass bundle data; the local fallback axes are never drawn
      label: String(axX?.label || 'Axis 1'),
      ...(typeof axX.negativeLabel === 'string' && axX.negativeLabel.trim()
        ? { negativeLabel: axX.negativeLabel.trim().slice(0, 80) }
        : {}),
      ...(typeof axX.positiveLabel === 'string' && axX.positiveLabel.trim()
        ? { positiveLabel: axX.positiveLabel.trim().slice(0, 80) }
        : {}),
      // i18n-ignore: compass bundle data; the local fallback axes are never drawn
      description: String(axX?.description || 'First principal direction of encoded opinions.'),
    },
    {
      id: 'y',
      // i18n-ignore: compass bundle data; the local fallback axes are never drawn
      label: String(axY?.label || 'Axis 2'),
      ...(typeof axY.negativeLabel === 'string' && axY.negativeLabel.trim()
        ? { negativeLabel: axY.negativeLabel.trim().slice(0, 80) }
        : {}),
      ...(typeof axY.positiveLabel === 'string' && axY.positiveLabel.trim()
        ? { positiveLabel: axY.positiveLabel.trim().slice(0, 80) }
        : {}),
      // i18n-ignore: compass bundle data; the local fallback axes are never drawn
      description: String(axY?.description || 'Second principal direction of encoded opinions.'),
    },
  ];
  const ptsMap = new Map<string, CompassPoint>();
  (Array.isArray(bundleRecord.points) ? bundleRecord.points : []).forEach((point) => {
    const p = asRecord(point);
    const a = String(p?.address || '').toLowerCase();
    if (!a) return;
    const x = clamp(Number(p?.x ?? 0), -1, 1),
      y = clamp(Number(p?.y ?? 0), -1, 1);
    ptsMap.set(a, { address: a, x, y });
  });
  const list =
    Array.isArray(addressesInOrder) && addressesInOrder.length
      ? addressesInOrder.map((a) => String(a || '').toLowerCase())
      : Array.from(ptsMap.keys());
  const points = list.map((a) => ptsMap.get(a) || { address: a, x: 0, y: 0 });
  const evidence =
    bundleRecord.evidence && typeof bundleRecord.evidence === 'object'
      ? {
          x: Array.isArray(asRecord(bundleRecord.evidence).x)
            ? (asRecord(bundleRecord.evidence).x as unknown[]).slice(0, 5).map(String)
            : [],
          y: Array.isArray(asRecord(bundleRecord.evidence).y)
            ? (asRecord(bundleRecord.evidence).y as unknown[]).slice(0, 5).map(String)
            : [],
        }
      : { x: [], y: [] };
  return { axes, points, evidence };
}

/* =========================
 * Deterministic bullets fallback (convenience for AI orchestrator)
 * ========================= */
export function fallbackBullets(users: CompareUser[] = []): { agreements: string[]; disagreements: string[] } {
  try {
    const agreements: string[] = [];
    const disagreements: string[] = [];

    // Agreements via common SBTs
    const labelByKey = new Map<string, string>();
    const sets = (users || []).map((u) => {
      const set = new Set<string>();
      (u?.sbts || []).forEach((s) => {
        const key = getCompareSbtKey(s);
        if (!key) return;
        set.add(key);
        if (!labelByKey.has(key)) {
          const label = getCompareSbtLabel(s);
          if (label) labelByKey.set(key, label);
        }
      });
      return set;
    });
    const common = sets.length ? [...sets[0]].filter((key) => sets.every((S) => S.has(key))) : [];
    if (common.length) {
      agreements.push(
        tr('Shared group memberships: {groups}', {
          groups: common
            .slice(0, 5)
            .map((key) => labelByKey.get(key) || key)
            .join(', '),
        }),
      );
    }

    // Disagreements via answer diffs on same prompt
    const normalizeFallbackAnswer = (answer: unknown, preserveOrder = false): unknown => {
      if (Array.isArray(answer)) {
        const normalized = answer.map((entry) => normalizeFallbackAnswer(entry, preserveOrder));
        return preserveOrder ? normalized : normalized.sort();
      }
      if (answer && typeof answer === 'object') {
        const answerRecord = asRecord(answer);
        if (Object.prototype.hasOwnProperty.call(answerRecord, 'value')) {
          return normalizeFallbackAnswer(answerRecord.value, preserveOrder);
        }
        if (Object.prototype.hasOwnProperty.call(answerRecord, 'answer')) {
          return normalizeFallbackAnswer(answerRecord.answer, preserveOrder);
        }
      }
      return answer;
    };
    const pmaps = (users || []).map((u) => {
      const m = new Map<string, unknown>();
      (u?.questions || []).forEach((q) => {
        const key = (q?.prompt || '').trim().toLowerCase();
        if (key) m.set(key, normalizeFallbackAnswer(q?.answer, q?.type === 'quadratic'));
      });
      return m;
    });
    const allPrompts = new Set(pmaps.flatMap((m) => Array.from(m.keys())));
    const diffs: string[] = [];
    allPrompts.forEach((p) => {
      const vals = new Set(pmaps.map((m) => (m.has(p) ? JSON.stringify(m.get(p)) : '')));
      if (vals.size > 1) diffs.push(p);
    });
    if (diffs.length)
      disagreements.push(tr('Different answers on: {questions}', { questions: diffs.slice(0, 5).join(', ') }));

    return { agreements: agreements.slice(0, 12), disagreements: disagreements.slice(0, 12) };
  } catch {
    return { agreements: [], disagreements: [] };
  }
}

/* =========================
 * Deterministic user shaping from caches (Pure Aggregation)
 * ========================= */

const extractAdditionalComment = (obj: unknown): string | null => {
  const record = asRecordOrNull(obj);
  if (!record) return null;
  const candidates = [
    record.additional,
    record.additionalComment,
    record.additionalComments,
    record.comment,
    record.comments,
  ];
  for (const c of candidates) {
    if (c == null) continue;
    const commentRecord = asRecordOrNull(c);
    const val = typeof c === 'string' ? c : (commentRecord?.value ?? commentRecord?.text ?? null);
    const enc = commentRecord?.encrypted === true;
    if (val && val !== '*' && !enc && String(val).trim() !== '*') return String(val);
  }
  return null;
};

const extractImportance = (obj: unknown): unknown => {
  const record = asRecord(obj);
  const meta = asRecord(record.meta);
  const answer = asRecord(record.answer);
  const cand =
    record.importance ??
    record.conviction ??
    meta.importance ??
    meta.conviction ??
    answer.importance ??
    answer.conviction;
  return cand === '*' || asRecordOrNull(cand)?.encrypted === true ? undefined : cand;
};

const isNonBlankAnswer = (val: unknown): boolean =>
  Array.isArray(val) ? val.length > 0 : val !== '*' && val !== '' && val != null;

const responseToCompareQuestion = (qid: string, candidate: unknown, qData: UnknownRecord): CompareQuestion | null => {
  let response = candidate;
  if (typeof response === 'string') {
    try {
      response = JSON.parse(response);
    } catch {
      return null;
    }
  }
  const record = asRecord(response);
  const answer = asRecord(record.answer).value;
  if (!isNonBlankAnswer(answer)) return null;
  const type = String(qData.type || record.type || 'unknown');
  if (type === 'quadratic' && isBlankQuadraticAllocation(answer)) return null;
  if (qData.type === 'quadratic' && validateQuadraticAllocation(answer, qData)) return null;
  return {
    id: qid,
    type,
    // i18n-ignore: comparison data sent to the AI model
    prompt: String(qData.prompt || record.prompt || 'Unknown Question'),
    answer,
    ...(Array.isArray(qData.options) ? { options: qData.options } : {}),
    ...(qData.type === 'rating' ? { scale: normalizeRatingScale(qData) } : {}),
    ...(qData.type === 'quadratic' ? { voiceCredits: getVoiceCredits(qData) } : {}),
    importance: extractImportance(record),
    additionalComment: extractAdditionalComment(record) || undefined,
  };
};

/** buildUsersFromCaches(addresses, sbtCaches, questionsCaches, surveysCaches, options) – session-scoped aggregation */
export function buildUsersFromCaches(
  addresses: unknown[] = [],
  sbtCaches: UnknownRecord[] = [],
  questionsCaches: UnknownRecord[] = [],
  surveysCaches: UnknownRecord[] = [],
  options: BuildUsersFromCachesOptions = {},
): BuiltCompareUser[] {
  // Normalize & dedupe addresses (keep order of first occurrence)
  const seen = new Set<string>();
  const addrs: string[] = [];
  (addresses || []).forEach((a) => {
    const s = String(a || '').trim();
    if (!s) return;
    if (seen.has(s.toLowerCase())) return;
    seen.add(s.toLowerCase());
    addrs.push(s);
  });

  // ---------- Aggregate SBTs across all groups & networks ----------
  // Membership identity includes the active session, chain, and contract.
  const sbtAgg: Record<string, SbtAggregate> = {};
  try {
    sbtCaches.forEach((cacheObj) => {
      if (!cacheObj || typeof cacheObj !== 'object') return;
      Object.keys(cacheObj).forEach((netKey) => {
        const netObj = asRecord(cacheObj[netKey]);
        const list = asRecord(netObj.sbtList);
        Object.keys(list).forEach((addrLowerKey) => {
          const entry = asRecord(list[addrLowerKey]);
          const contractAddress = String(entry.sbtAddress || addrLowerKey || '').trim();
          if (!contractAddress) return;
          const identity = buildOnchainSbtMembershipIdentity({
            chainId: netKey,
            contractAddress,
            sessionSlug: options.sessionSlug,
          });
          const key = identity.key;
          const a = sbtAgg[key] || {
            identity,
            sbtAddress: contractAddress,
            sbtInfo: null,
            ownershipByAddress: {},
          };

          // Prefer richer sbtInfo (merge shallow)
          const entryInfo = asRecordOrNull(entry.sbtInfo);
          if (entryInfo) a.sbtInfo = a.sbtInfo ? { ...a.sbtInfo, ...entryInfo } : entryInfo;

          addrs.forEach((address) => {
            const addressLower = address.toLowerCase();
            const candidate = projectOnchainSbtMembership({
              chainId: netKey,
              contractAddress,
              entry,
              sessionSlug: options.sessionSlug,
              subjectAddress: addressLower,
            });
            a.ownershipByAddress[addressLower] = selectCanonicalMembershipProjection(
              a.ownershipByAddress[addressLower],
              candidate,
            );
          });

          if (entry.sbtAddress) a.sbtAddress = String(entry.sbtAddress);
          sbtAgg[key] = a;
        });
      });
    });
  } catch (e) {
    cacheLog.error('compareUsers: error aggregating SBT caches:', e);
  }

  // ---------- Aggregate Questions across all groups & networks ----------
  // qIdLower -> questionData
  const combinedQuestions: Record<string, UnknownRecord> = {};
  // qIdLower -> { responderLower -> responseObj_or_string }
  const combinedQuestionResponses: Record<string, Record<string, unknown>> = {};
  try {
    questionsCaches.forEach((cacheObj) => {
      if (!cacheObj || typeof cacheObj !== 'object') return;
      Object.keys(cacheObj).forEach((netKey) => {
        const netObj = asRecord(cacheObj[netKey]);
        const qMap = asRecord(netObj.questions);
        Object.keys(qMap).forEach((qidRaw) => {
          const qid = String(qidRaw || '').toLowerCase();
          if (!combinedQuestions[qid]) combinedQuestions[qid] = asRecord(qMap[qidRaw] || qMap[qid]);
        });

        const qrMap = asRecord(netObj.questionResponses);
        Object.keys(qrMap).forEach((qidRaw) => {
          const qid = String(qidRaw || '').toLowerCase();
          if (!combinedQuestionResponses[qid]) combinedQuestionResponses[qid] = {};
          const perQ = asRecord(qrMap[qidRaw] || qrMap[qid]);
          Object.keys(perQ).forEach((resAddrRaw) => {
            const ra = String(resAddrRaw || '').toLowerCase();
            combinedQuestionResponses[qid][ra] = perQ[resAddrRaw];
          });
        });
      });
    });
  } catch (e) {
    cacheLog.error('compareUsers: error aggregating question caches:', e);
  }

  // ---------- Aggregate Surveys across all groups & networks ----------
  // surveyIdLower -> surveyData
  const combinedSurveys: Record<string, UnknownRecord> = {};
  // surveyIdLower -> { responderLower -> responseObj_or_string }
  const combinedSurveyResponses: Record<string, Record<string, unknown>> = {};
  try {
    surveysCaches.forEach((cacheObj) => {
      if (!cacheObj || typeof cacheObj !== 'object') return;
      Object.keys(cacheObj).forEach((netKey) => {
        const netObj = asRecord(cacheObj[netKey]);

        const sMap = asRecord(netObj.surveys);
        Object.keys(sMap).forEach((sidRaw) => {
          const sid = String(sidRaw || '').toLowerCase();
          if (!combinedSurveys[sid]) combinedSurveys[sid] = asRecord(sMap[sidRaw] || sMap[sid]);
        });

        const srMap = asRecord(netObj.surveyResponses);
        Object.keys(srMap).forEach((sidRaw) => {
          const sid = String(sidRaw || '').toLowerCase();
          if (!combinedSurveyResponses[sid]) combinedSurveyResponses[sid] = {};
          const perS = asRecord(srMap[sidRaw] || srMap[sid]);
          Object.keys(perS).forEach((resAddrRaw) => {
            const ra = String(resAddrRaw || '').toLowerCase();
            combinedSurveyResponses[sid][ra] = perS[resAddrRaw];
          });
        });
      });
    });
  } catch (e) {
    cacheLog.error('compareUsers: error aggregating survey caches:', e);
  }

  // ---------- Build per-user profiles ----------
  const users = addrs.map((address) => {
    const addrLower = String(address || '').toLowerCase();

    // SBTs
    const sbts: BuiltCompareSbtEntry[] = [];
    Object.keys(sbtAgg).forEach((key) => {
      const e = sbtAgg[key];
      const displayName = getSbtDisplayName(e?.sbtInfo || null);
      const listed = !!displayName;
      if (!listed) return;
      const sbtAddress = e.sbtAddress || key;
      const ownership = e.ownershipByAddress[addrLower];
      if (ownership?.status === 'member') {
        sbts.push({
          name: displayName,
          address: sbtAddress,
          compareKey: e.identity.key,
          membershipKey: e.identity.key,
          kind: 'sbt_onchain',
          chainId: e.identity.chainId,
          sessionSlug: e.identity.sessionSlug,
          ...(e?.sbtInfo ? { sbtInfo: e.sbtInfo } : {}),
          ...(typeof e?.sbtInfo?.image === 'string' ? { image: e.sbtInfo.image } : {}),
        });
      }
    });

    // Questions (union of direct questionResponses + surveyResponses-derived answers)
    const questions: CompareQuestion[] = [];
    const qSeen = new Set<string>(); // dedupe by qid

    // From questionResponses
    Object.keys(combinedQuestionResponses).forEach((qid) => {
      const perQ = combinedQuestionResponses[qid] || {};
      const candidate = perQ[addrLower];
      if (!candidate) return;

      const question = responseToCompareQuestion(qid, candidate, combinedQuestions[qid] || {});
      if (!question) return;
      qSeen.add(qid);
      questions.push(question);
    });

    // From surveyResponses (fill gaps only)
    Object.keys(combinedSurveyResponses).forEach((sid) => {
      const perS = combinedSurveyResponses[sid] || {};
      const raw = perS[addrLower];
      if (!raw) return;

      let respObj: unknown = raw;
      if (typeof respObj === 'string') {
        try {
          respObj = JSON.parse(respObj);
        } catch {
          respObj = null;
        }
      }
      const respRecord = asRecord(respObj);
      if (!respObj || !Array.isArray(respRecord.responses)) return;

      respRecord.responses.forEach((rawResponse) => {
        const r = asRecord(rawResponse);
        const qid = String(r?.questionID || '').toLowerCase();
        if (!qid || qSeen.has(qid)) return;
        const question = responseToCompareQuestion(qid, r, combinedQuestions[qid] || {});
        if (!question) return;
        qSeen.add(qid);
        questions.push(question);
      });
    });

    // Surveys: only those with an answer that would be compared, so not one left blank, cleared or unreadable.
    const surveys: CompareSurvey[] = [];
    Object.keys(combinedSurveyResponses).forEach((sid) => {
      const perS = combinedSurveyResponses[sid] || {};
      const raw = perS[addrLower];
      if (!raw) return;

      let respObj: unknown = raw;
      if (typeof respObj === 'string') {
        try {
          respObj = JSON.parse(respObj);
        } catch {
          respObj = null;
        }
      }
      const respRecord = asRecord(respObj);
      if (!respObj || !Array.isArray(respRecord.responses)) return;

      // Read as the comparison reads a survey's answers above.
      const hasNonBlank = respRecord.responses.some((rawResponse) => {
        const r = asRecord(rawResponse);
        const qid = String(r.questionID || '').toLowerCase();
        return responseToCompareQuestion(qid, r, combinedQuestions[qid] || {}) !== null;
      });
      if (hasNonBlank) {
        const sData = combinedSurveys[sid] || {};
        surveys.push({
          id: sid,
          // i18n-ignore: comparison data sent to the AI model
          title: String(sData.title || 'Untitled Survey'),
        });
      }
    });

    return {
      address,
      sbts,
      questions,
      surveys,
    };
  });

  return users;
}

/** readBookmarksNormalized(rawJson) → [{address,addressLower,label}] */
export function readBookmarksNormalized(rawJson: unknown): BookmarkEntry[] {
  const out: BookmarkEntry[] = [];
  try {
    if (!rawJson) return out;
    const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
    const parsedRecord = asRecord(parsed);
    const users = Array.isArray(parsedRecord.users) ? parsedRecord.users : [];
    const seen = new Set<string>();
    for (const u of users) {
      let addrRaw: string | null = null;
      let label: string | null = null;
      if (typeof u === 'string') {
        addrRaw = String(u || '').trim();
      } else if (u && typeof u === 'object') {
        const userRecord = asRecord(u);
        addrRaw = String(userRecord.address || '').trim();
        const nick = typeof userRecord.nickname === 'string' ? userRecord.nickname.trim() : '';
        const uname = typeof userRecord.username === 'string' ? userRecord.username.trim() : '';
        label = nick || uname || null;
      }
      if (!addrRaw) continue;
      const lower = addrRaw.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      out.push({ address: addrRaw, addressLower: lower, label: label || shortenPlain(addrRaw) });
    }
  } catch (e) {
    cacheLog.warn('compareUsers: fallback', e);
  }
  return out;
}

/** deriveUserLabels(users, bookmarks) – nickname/username/shortened */
export function deriveUserLabels(users: CompareUser[] = [], bookmarks: Array<Partial<BookmarkEntry>> = []): string[] {
  const map = new Map((bookmarks || []).map((b) => [String(b.addressLower || '').toLowerCase(), b.label]));
  return (users || []).map(
    (u, i) =>
      map.get(String(u?.address || '').toLowerCase()) ||
      String(u?.label || '').trim() ||
      shortenPlain(u?.address || '') ||
      `User ${i + 1}`,
  );
}

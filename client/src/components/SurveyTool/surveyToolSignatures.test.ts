import {
  buildPendingSubmitSignature,
  buildQuestionIdScopeSignature,
  buildRenderedIdsSignature,
  buildSliceToken,
  buildSurveyResponseSliceSignature,
  normalizeQuestionIdKey,
} from './surveyToolSignatures.js';

describe('surveyToolSignatures', () => {
  it('normalizes question ids consistently for signature keys', () => {
    expect(normalizeQuestionIdKey(' Q1 ')).toBe('q1');
    expect(normalizeQuestionIdKey(null)).toBe('');
  });

  it('builds stable slice tokens for equivalent structured payloads regardless of key order', () => {
    expect(
      buildSliceToken({
        b: ['x', { y: 2 }],
        a: { nested: true },
      }),
    ).toBe(
      buildSliceToken({
        a: { nested: true },
        b: ['x', { y: 2 }],
      }),
    );
  });

  it('changes survey response slice signatures when filtered question payloads change', () => {
    const base = {
      answers: {
        q1: {
          value: 'hello',
          encrypted: false,
        },
        q2: {
          value: 'ignored',
          encrypted: false,
        },
      },
      additionalComments: {
        q1: { value: '', encrypted: false },
      },
      importance: {
        q1: 3,
      },
      conviction: {
        q1: 4,
      },
    };
    const next = {
      ...base,
      answers: {
        ...base.answers,
        q1: {
          value: 'changed',
          encrypted: false,
        },
      },
    };

    expect(
      buildSurveyResponseSliceSignature(base, {
        normalizedIdFilter: new Set(['q1']),
      }),
    ).not.toBe(
      buildSurveyResponseSliceSignature(next, {
        normalizedIdFilter: new Set(['q1']),
      }),
    );

    expect(
      buildSurveyResponseSliceSignature(base, {
        normalizedIdFilter: new Set(['q2']),
      }),
    ).toBe(
      buildSurveyResponseSliceSignature(next, {
        normalizedIdFilter: new Set(['q2']),
      }),
    );
  });

  it('accepts an already saved guest answer only when the exact field still matches', () => {
    const answers = { first: { value: 'A' }, fourth: { value: 'B', encryptedPortion: '' } };
    const request = buildPendingSubmitSignature({ answers }, { first: { answer: 1 }, fourth: { answer: 1 } });
    const resume = (first: object) =>
      buildPendingSubmitSignature(
        { answers: { ...first, fourth: { value: 'B' } } },
        { fourth: { answer: 1 } },
        request,
      );
    expect(resume({ first: answers.first })).toBe(request);
    expect(resume({ FIRST: answers.first })).toBe(request);
    expect(resume({})).not.toBe(request);
    expect(resume({ first: { value: 'C' } })).not.toBe(request);
    expect(resume({ other: answers.first })).not.toBe(request);
  });

  it('rejects new edits, changed recipients, and changed consent after sign-in', () => {
    const answer = { value: 'Private response', encrypted: true, encryptionAudience: 'self' };
    const slice = { answers: { q: answer }, additionalComments: { q: { value: 'Saved note' } } };
    const fields = { q: { answer: 1 } };
    const request = buildPendingSubmitSignature(slice, fields);
    expect(request).not.toContain(answer.value);
    expect(buildPendingSubmitSignature(slice, { q: { answer: 1, additional: 1 } }, request)).not.toBe(request);
    const changed = { answers: { q: { ...answer, encryptionAudience: 'session' } } };
    expect(buildPendingSubmitSignature(changed, fields, request)).not.toBe(request);
    for (const flag of ['encryptedAdditional', 'conviction', 'importance', 'interviewConsent']) {
      expect(buildPendingSubmitSignature(slice, { q: { answer: 1, [flag]: 1 } }, request)).not.toBe(request);
    }
  });

  it('checks explicit interview choices on a new answer even without a saved consent baseline', () => {
    const slice = { answers: { q: { value: 'New answer' } } };
    const named = { ...slice, interviewProvenance: { q: { responderName: 'Reader' } } };
    const fields = { q: { answer: 1 } };
    const request = buildPendingSubmitSignature(slice, fields);
    const signed = buildPendingSubmitSignature(named, fields);
    expect(buildPendingSubmitSignature(named, fields, request)).not.toBe(request);
    expect(buildPendingSubmitSignature(slice, fields, signed)).not.toBe(signed);
    expect(buildPendingSubmitSignature(named, fields, signed)).toBe(signed);
  });

  it('builds rendered-id and question-scope signatures from normalized ids', () => {
    expect(buildRenderedIdsSignature(['Q1', 'q2', '', 'Q3'])).toBe('q1|q2|q3');
    expect(buildQuestionIdScopeSignature([{ id: 'Q2' }, { id: 'q1' }, { id: 'Q2' }])).toBe('q1|q2');
  });
});

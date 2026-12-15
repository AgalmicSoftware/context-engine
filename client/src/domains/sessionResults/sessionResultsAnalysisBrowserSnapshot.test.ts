import { resolveGeneratedResultsControllerState } from './sessionResultsAnalysisController';
import { buildResultsAnalysisBrowserSnapshotFromCacheNode } from './sessionResultsAnalysisBrowserSnapshot';
import { loadAdminSnapshotResultsAnalysisSource } from '../../../../workers/sessionCorsWorker/resultsAnalysisGeneration';

describe('sessionResultsAnalysisBrowserSnapshot', () => {
  it('leaves hidden questions and their answers out of what the AI receives', () => {
    const answer = (value: string) => ({ answer: { value, encrypted: false }, sessionSlug: 'edge' });
    const result = buildResultsAnalysisBrowserSnapshotFromCacheNode({
      hiddenQuestionIds: new Set(['q2']),
      sessionSlug: 'edge',
      networkNode: {
        questions: {
          q1: { id: 'q1', prompt: 'Shown', type: 'text', sessionSlug: 'edge' },
          Q2: { id: 'Q2', prompt: 'Hidden', type: 'text', sessionSlug: 'edge' },
        },
        questionResponses: { q1: { '0xaaa': answer('Visible') }, Q2: { '0xaaa': answer('Secret') } },
      },
    });
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).toContain('Visible');
    expect(JSON.stringify(result)).not.toContain('Hidden');
    expect(JSON.stringify(result)).not.toContain('Secret');
  });

  it('builds sanitized same-session snapshots and skips locked/demo rows', () => {
    const result = buildResultsAnalysisBrowserSnapshotFromCacheNode({
      sessionSlug: 'edge',
      networkNode: {
        questions: {
          q1: { id: 'q1', prompt: 'What should improve?', type: 'text', sessionSlug: 'edge' },
        },
        questionResponses: {
          q1: {
            '0xaaa': {
              answer: { value: 'Use clearer reports' },
              additional: { value: 'Add source counts' },
              sessionSlug: 'edge',
            },
            '0xbbb': { answer: { value: '*', encrypted: true }, sessionSlug: 'edge' },
            '0xbbc': {
              answer: { value: 'Visible answer' },
              additionalComments: { encryptedPortion: 'ciphertext' },
              sessionSlug: 'edge',
            },
            '0xccc': { source: 'demo-polis-data', answer: { value: 'seeded' }, sessionSlug: 'edge' },
            '0xddd': { answer: { value: 'foreign' }, sessionSlug: 'other' },
          },
        },
      },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.snapshot.questions).toHaveLength(1);
      expect(result.snapshot.responses).toEqual([
        expect.objectContaining({ questionId: 'q1', participantId: '0xaaa', answer: 'Use clearer reports' }),
        expect.objectContaining({ questionId: 'q1', participantId: '0xbbc', answer: 'Visible answer' }),
      ]);
      expect(result.snapshot.responses[0]).toEqual(
        expect.objectContaining({ additionalComments: 'Add source counts' }),
      );
      expect(result.counts.lockedCount).toBe(1);
    }
  });

  it('preserves canonical scale, selection and allocation semantics through the Worker snapshot reader', async () => {
    const scale = { min: 0, max: 100, minLabel: 'Impossible', maxLabel: 'Certain' };
    const questions = {
      rating: { id: 'rating', type: 'rating', prompt: 'Probability?', ratingScale: scale },
      single: { id: 'single', type: 'multichoice', prompt: 'Choose one', options: ['A', 'B'], singleSelect: true },
      multi: {
        id: 'multi',
        type: 'multichoice',
        prompt: 'Choose up to two',
        options: ['A', 'B', 'C'],
        singleSelect: false,
        maxSelections: 2,
      },
      quadratic: { id: 'quadratic', type: 'quadratic', prompt: 'Allocate', options: ['A', 'B'], voiceCredits: 25 },
    };
    const values = { rating: 0, single: ['A'], multi: ['A', 'B'], quadratic: [3, -4] };
    const result = buildResultsAnalysisBrowserSnapshotFromCacheNode({
      sessionSlug: 'edge',
      networkNode: {
        questions,
        questionResponses: Object.fromEntries(
          Object.entries(values).map(([id, value]) => [
            id,
            { participant: { answer: { value }, sessionSlug: 'edge' } },
          ]),
        ),
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.reason);
    expect(result.snapshot.questions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'rating', scale: { ...scale, step: 1 } }),
        expect.objectContaining({ id: 'single', singleSelect: true }),
        expect.objectContaining({ id: 'multi', singleSelect: false, maxSelections: 2 }),
        expect.objectContaining({ id: 'quadratic', voiceCredits: 25 }),
      ]),
    );
    expect(result.snapshot.responses).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ questionId: 'quadratic', answer: [3, -4] }),
        expect.objectContaining({ questionId: 'multi', answer: ['A', 'B'] }),
        expect.objectContaining({ questionId: 'rating', answer: 0 }),
      ]),
    );
    const source = await loadAdminSnapshotResultsAnalysisSource({
      slug: 'edge',
      config: { slug: 'edge' },
      body: { source: { kind: 'admin-snapshot', snapshot: result.snapshot } },
    });
    expect(source.ok).toBe(true);
    const aiSnapshot = source.ok && 'aiSnapshot' in source ? source.aiSnapshot : undefined;
    if (!aiSnapshot) throw new Error('Worker did not return an AI snapshot.');
    expect(aiSnapshot.questions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'single', singleSelect: true }),
        expect.objectContaining({ id: 'multi', singleSelect: false, maxSelections: 2 }),
      ]),
    );
    expect(aiSnapshot.questions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'rating', scale: { ...scale, step: 1 } }),
        expect.objectContaining({ id: 'quadratic', voiceCredits: 25 }),
      ]),
    );
  });

  it('reads a cleared allocation as blank, keeps its comment, and excludes unrelated cached metadata', async () => {
    const result = buildResultsAnalysisBrowserSnapshotFromCacheNode({
      sessionSlug: 'edge',
      networkNode: {
        questions: {
          q: { id: 'q', type: 'quadratic', options: ['A', 'B'], privateNotes: 'Never export', secret: 'Never export' },
        },
        questionResponses: {
          // Clearing an allocation leaves every vote at 0.
          q: {
            participant: { sessionSlug: 'edge', answer: { value: [0, 0] }, additional: { value: ['one', 'two'] } },
            cleared: { sessionSlug: 'edge', answer: { value: [0, 0] } },
            voter: { sessionSlug: 'edge', answer: { value: [2, -1] } },
          },
        },
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.reason);
    expect(result.snapshot.responses).toEqual([
      expect.objectContaining({ participantId: 'participant', answer: '', additionalComments: 'one; two' }),
      expect.objectContaining({ participantId: 'voter', answer: [2, -1] }),
    ]);
    expect(result.counts).toEqual(expect.objectContaining({ participantCount: 2, responseCount: 2, skippedCount: 1 }));
    const source = await loadAdminSnapshotResultsAnalysisSource({
      slug: 'edge',
      config: { slug: 'edge' },
      body: { source: { kind: 'admin-snapshot', snapshot: result.snapshot } },
    });
    if (!source.ok || !('counts' in source)) throw new Error('Worker did not accept the snapshot.');
    expect(source.counts).toEqual(expect.objectContaining({ responseCount: 2, excludedCount: 0 }));
    expect(result.snapshot.questions[0]).toEqual({
      id: 'q',
      prompt: '',
      type: 'quadratic',
      options: ['A', 'B'],
      tags: [],
      voiceCredits: 99,
    });
  });

  it('keeps inner option spacing so the Worker still matches the answers', async () => {
    const result = buildResultsAnalysisBrowserSnapshotFromCacheNode({
      sessionSlug: 'edge',
      networkNode: {
        questions: { q1: { id: 'q1', prompt: 'Pick', type: 'multichoice', options: ['Option  A', ' Option B ', ' '] } },
        questionResponses: {
          q1: {
            first: JSON.stringify({ sessionSlug: 'edge', answer: ['Option  A'] }),
            second: JSON.stringify({ sessionSlug: 'edge', answer: ['Option B'] }),
          },
        },
      },
    });
    if (!result.ok) throw new Error(result.reason);
    expect(result.snapshot.questions[0]).toEqual(expect.objectContaining({ options: ['Option  A', 'Option B'] }));
    const source = await loadAdminSnapshotResultsAnalysisSource({
      slug: 'edge',
      config: { slug: 'edge' },
      body: { source: { kind: 'admin-snapshot', snapshot: result.snapshot } },
    });
    if (!source.ok || !('counts' in source)) throw new Error('Worker did not accept the snapshot.');
    expect(source.counts).toEqual(expect.objectContaining({ responseCount: 2, excludedCount: 0 }));
  });

  it('leaves questions with author-encrypted text and their answers out of the shared snapshot', () => {
    const result = buildResultsAnalysisBrowserSnapshotFromCacheNode({
      sessionSlug: 'edge',
      networkNode: {
        questions: {
          q1: { id: 'q1', prompt: 'Open question?', type: 'text', sessionSlug: 'edge' },
          q2: {
            id: 'q2',
            prompt: 'Decrypted gated prompt',
            promptDecrypted: true,
            promptEncrypted: { ciphertext: 'fixture' },
            options: ['Gated option'],
            type: 'multichoice',
            sessionSlug: 'edge',
          },
        },
        questionResponses: {
          q1: { '0xaaa': { answer: { value: 'Visible answer' }, sessionSlug: 'edge' } },
          q2: { '0xaaa': { answer: { value: ['Gated option'] }, sessionSlug: 'edge' } },
        },
      },
    });

    expect(result.ok).toBe(true);
    const serialized = JSON.stringify(result);
    expect(serialized).toContain('Open question?');
    expect(serialized).not.toContain('Decrypted gated prompt');
    expect(serialized).not.toContain('Gated option');
  });

  it('reports unsupported when cache is not hydrated', () => {
    const result = buildResultsAnalysisBrowserSnapshotFromCacheNode({ networkNode: {}, sessionSlug: 'edge' });
    expect(result.ok).toBe(false);
  });

  it.each(['additional', 'additionalComments', 'comments', 'comment'])(
    'keeps public answers while withholding a locked %s and rating envelopes',
    async (commentField) => {
      const result = buildResultsAnalysisBrowserSnapshotFromCacheNode({
        sessionSlug: 'edge',
        networkNode: {
          questions: { q1: { id: 'q1', prompt: 'Public answer?', type: 'text' } },
          questionResponses: {
            q1: {
              participant: {
                sessionSlug: 'edge',
                answer: { value: 'public answer' },
                [commentField]: { value: 'private note', encrypted: true, encryptedPortion: 'ciphertext' },
                importanceEncrypted: { ciphertext: 'private rating' },
              },
            },
          },
        },
      });
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(result.reason);
      expect(result.snapshot.responses).toEqual([
        expect.objectContaining({ questionId: 'q1', answer: 'public answer' }),
      ]);
      expect(JSON.stringify(result.snapshot)).not.toMatch(/private note|ciphertext|private rating/);
      const worker = await loadAdminSnapshotResultsAnalysisSource({
        slug: 'edge',
        config: { slug: 'edge' },
        body: { source: { kind: 'admin-snapshot', snapshot: result.snapshot } },
      });
      expect(worker.ok).toBe(true);
    },
  );

  it('withholds a masked comment and rejects an answer still carrying ciphertext', () => {
    const result = buildResultsAnalysisBrowserSnapshotFromCacheNode({
      sessionSlug: 'edge',
      networkNode: {
        questions: { q1: { id: 'q1', prompt: 'Public answer?', type: 'text' } },
        questionResponses: {
          q1: {
            public: { sessionSlug: 'edge', answer: { value: 'public answer' }, additional: '*' },
            locked: { sessionSlug: 'edge', answer: { value: 'decrypted answer', encryptedPortion: 'ciphertext' } },
          },
        },
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.reason);
    expect(result.snapshot.responses).toHaveLength(1);
    expect(result.snapshot.responses[0]).not.toHaveProperty('additionalComments');
    expect(result.counts.lockedCount).toBe(1);
  });
});

it('counts a note-only encrypted response as locked like the Worker', () => {
  const result = buildResultsAnalysisBrowserSnapshotFromCacheNode({
    sessionSlug: 'edge',
    networkNode: {
      questions: { q1: { id: 'q1', prompt: 'Question', type: 'text', sessionSlug: 'edge' } },
      questionResponses: {
        q1: {
          first: { answer: { value: 'Visible' }, sessionSlug: 'edge' },
          second: {
            answer: { value: '' },
            additional: { value: '*', encrypted: true, encryptedPortion: 'ciphertext' },
            sessionSlug: 'edge',
          },
        },
      },
    },
  });
  if (!result.ok) throw new Error(result.reason);
  expect(result.counts.lockedCount).toBe(1);
  expect(result.counts.skippedCount).toBe(1);
  expect(result.snapshot.responses).toHaveLength(1);
});

it.each(['Two  spaces', 'Non\u00a0breaking'])(
  'keeps option whitespace from Worker through the live controller: %s',
  async (option) => {
    const source = await loadAdminSnapshotResultsAnalysisSource({
      slug: 'edge',
      config: { slug: 'edge' },
      body: {
        source: {
          kind: 'admin-snapshot',
          snapshot: {
            sessionSlug: 'edge',
            questions: [{ id: 'q1', prompt: 'Choose', type: 'multichoice', options: [option, 'Other'] }],
            responses: [
              { questionId: 'q1', participantId: 'participant-one', answer: [` ${option} `] },
              { questionId: 'q1', participantId: 'participant-two', answer: ['Other'] },
            ],
          },
        },
      },
    });
    expect(source.ok).toBe(true);
    const snapshot = source.ok && 'snapshot' in source ? source.snapshot : undefined;
    if (!snapshot) throw new Error('Worker did not return a normalized snapshot.');
    expect(snapshot.responses.map((row: { answer: unknown }) => row.answer)).toEqual(
      expect.arrayContaining([[option], ['Other']]),
    );
    const state = resolveGeneratedResultsControllerState({
      statusBody: {
        ok: true,
        viewerAuthorized: true,
        state: { jobState: 'succeeded', lastGood: { snapshot } },
      },
    });
    expect(state.questions).toEqual([expect.objectContaining({ id: 'q1', options: [option, 'Other'] })]);
    expect(state.responses.map(({ answer }) => answer)).toEqual(expect.arrayContaining([[option], ['Other']]));
  },
);

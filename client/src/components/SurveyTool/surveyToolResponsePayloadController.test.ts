import { isSurveyToolRecord } from './surveyToolTypes';
import { buildMergedSurveyResponseState } from './surveyToolHydrationFlow';
import {
  buildResponsePayload,
  captureInterviewPredictionComparisonSubmissions,
  type BuildResponsePayloadOptions,
} from './surveyToolResponsePayloadController';
import { getConvictionFromSlice, getImportanceFromSlice } from './surveyToolResponseState';
import { planDraftTextSync } from './sessionInterviewDraftText';
import { buildSavedInterviewConsent, capInterviewTranscript } from './sessionInterviewConsent';

const defaultOpts = (overrides: Partial<BuildResponsePayloadOptions> = {}): BuildResponsePayloadOptions => ({
  isStandalone: false,
  singleQuestionMode: false,
  surveyId: 'survey-1',
  account: '0xUser',
  surveyIndex: 0,
  surveyResponseState: {
    answers: {},
    additionalComments: {},
    importance: {},
    conviction: {},
  },
  questionPool: [],
  pileQuestions: [],
  resolveFieldEncryptionAudience: () => 'default-audience',
  getQuestionEncryptionGates: () => [],
  resolveFieldEncryptionGateId: () => null,
  normalizeFieldAudienceMode: () => 'default',
  getSurveyMetadataForJson: () => ({ surveyTitle: null, sessionName: '' }),
  resolveSessionContext: () => ({ sessionName: '' }),
  getConvictionFromSlice: () => null,
  getImportanceFromSlice: () => null,
  sanitizeQuestionPromptForResponsePayload: (q) => String(q.prompt || ''),
  ...overrides,
});

describe('surveyToolResponsePayloadController', () => {
  it('keeps ordinary answers and separate AI attribution without sending old comparisons after research stops', () => {
    const entry = {
      includePredictionComparison: true,
      includeDraftText: true,
      includeAiProvenance: true,
      source: { platform: 'other', modelId: 'aid', researchCoverage: { historyChatsUsed: 5 } },
      researchTier: 'minimal',
      originalPrediction: { answer: 'Agree' },
      submissionValueSnapshot: { answer: 'Disagree' },
      interviewId: 'old',
      transcript: 'previous turn',
    };
    for (const saved of [true, false]) {
      const response = buildResponsePayload(
        defaultOpts({
          researchEnabled: false,
          questionPool: [{ id: 'q1', type: 'binary', prompt: 'Proceed?' }],
          surveyResponseState: {
            answers: { q1: { value: 'Disagree' } },
            additionalComments: {},
            importance: {},
            conviction: {},
            ...(!saved ? { interviewProvenance: { q1: entry } } : {}),
          },
          ...(saved ? { savedInterviewProvenance: { q1: entry } } : {}),
        }),
      ).responses![0];
      expect(response.answer).toMatchObject({ value: 'Disagree' });
      expect(response.interviewProvenance).toMatchObject({ source: { modelId: 'aid' } });
      for (const key of [
        'predictionComparison',
        'transcript',
        'originalPrediction',
        'draftTextConsent',
        'source.researchCoverage',
      ])
        expect(response.interviewProvenance).not.toHaveProperty(key);
    }
  });
  it.each([
    { importance: undefined, conviction: 70, expectedImportance: 70, expectedConviction: 70 },
    { importance: 40, conviction: undefined, expectedImportance: 40, expectedConviction: 40 },
    { importance: 0, conviction: 70, expectedImportance: 0, expectedConviction: 70 },
    { importance: 40, conviction: 70, expectedImportance: 40, expectedConviction: 70 },
    { importance: undefined, conviction: undefined, expectedImportance: null, expectedConviction: null },
  ])('research final ratings match ordinary submitted ratings: %j', (ratings) => {
    for (const encrypted of [false, true]) {
      const state = {
        answers: { q1: { value: encrypted ? '*' : 'Agree', encrypted } },
        additionalComments: {},
        importance: ratings.importance === undefined ? {} : { q1: ratings.importance },
        conviction: ratings.conviction === undefined ? {} : { q1: ratings.conviction },
        interviewProvenance: {
          q1: {
            includePredictionComparison: true,
            originalPrediction: { answer: 'Agree', conviction: ratings.conviction, importance: ratings.importance },
            submissionValueSnapshot: { answer: 'Agree' },
          },
        },
      };
      const response = buildResponsePayload(
        defaultOpts({
          questionPool: [{ id: 'q1', type: 'binary', prompt: 'Proceed?' }],
          surveyResponseState: state,
          getConvictionFromSlice,
          getImportanceFromSlice,
        }),
      ).responses![0];
      const finalRatings = { importance: ratings.expectedImportance, conviction: ratings.expectedConviction };
      expect(response).toMatchObject(finalRatings);
      const researchRatings = encrypted
        ? { importance: { redacted: true }, conviction: { redacted: true } }
        : finalRatings;
      expect(response.interviewProvenance).toMatchObject({
        finalSubmitted: researchRatings,
        predictionComparison: { submitted: researchRatings },
      });
      if (encrypted) {
        expect(response.interviewProvenance).toMatchObject({
          finalSubmitted: { answer: { redacted: true } },
        });
      }
      if (ratings.importance === undefined && ratings.conviction !== undefined) {
        expect(response.interviewProvenance).toMatchObject({ changedFields: ['importance'], userEditedFields: [] });
      }
    }
  });
  it('includes unselected research without adding an answer and honors withdrawal of research consent', () => {
    const slice = {
      answers: { q1: { value: 'Final selected answer' }, q2: { value: '', encrypted: true } },
      additionalComments: {},
      importance: {},
      conviction: {},
      interviewProvenance: {
        q1: {
          includeAiProvenance: false,
          includePredictionComparison: true,
          originalPrediction: { answer: 'Selected original' },
          unselectedDrafts: [
            {
              questionId: 'q2',
              answer: 'Rejected edit',
              original: { answer: 'Rejected original', evidence: 'Private basis' },
            },
          ],
        },
      },
    };
    const captured = captureInterviewPredictionComparisonSubmissions(slice, ['q1']);
    const opts = defaultOpts({
      isStandalone: true,
      surveyResponseState: captured,
      questionPool: [{ id: 'q1' }, { id: 'q2' }],
    });
    const result = buildResponsePayload(opts);
    expect(result.responses).toHaveLength(1);
    expect(result.responses![0].questionID).toBe('q1');
    expect(result.responses![0].interviewProvenance).toMatchObject({
      predictionComparison: {
        original: { answer: 'Selected original' },
        submitted: { answer: 'Final selected answer' },
        changedFields: ['answer'],
      },
      unselectedPredictions: [
        {
          questionId: 'q2',
          selection: 'not_selected',
          submitted: null,
          original: { answer: { redacted: true }, evidence: '' },
        },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/Rejected edit|Rejected original|Private basis/);
    const declined = {
      ...slice,
      interviewProvenance: { q1: { ...slice.interviewProvenance.q1, includePredictionComparison: false } },
    };
    expect(buildResponsePayload({ ...opts, surveyResponseState: declined }).responses![0]).not.toHaveProperty(
      'interviewProvenance',
    );
  });
  it('returns empty object when surveyResponseState is null', () => {
    expect(
      buildResponsePayload(
        defaultOpts({
          surveyResponseState: null,
        }),
      ),
    ).toEqual({});
  });

  it('builds survey-mode payload with responses array', () => {
    const result = buildResponsePayload(
      defaultOpts({
        questionPool: [{ id: 'q1', type: 'binary', prompt: 'Yes or no?' }],
        surveyResponseState: {
          answers: { q1: { value: 'Yes' } },
          additionalComments: {},
          importance: {},
          conviction: {},
        },
      }),
    );

    expect(result).toEqual(
      expect.objectContaining({
        surveyID: 'survey-1',
        responder: '0xUser',
        timeStamp: expect.any(Number),
      }),
    );
    expect(result.responses!).toHaveLength(1);
    expect(result.responses![0]).toEqual(
      expect.objectContaining({
        questionID: 'q1',
        answer: expect.objectContaining({ value: 'Yes' }),
      }),
    );
  });

  it('includes consented self-reported interview provenance beside the final editable answer', () => {
    const result = buildResponsePayload(
      defaultOpts({
        questionPool: [{ id: 'q1', type: 'freeform', prompt: 'What matters?' }],
        surveyResponseState: {
          answers: { q1: { value: 'Final edited answer' } },
          additionalComments: {},
          importance: {},
          conviction: {},
          interviewProvenance: {
            q1: {
              includeAiProvenance: true,
              includePredictionComparison: true,
              responderName: '  Ada   Example  ',
              source: {
                platform: 'claude',
                modelId: 'claude-example',
                verification: 'self_reported',
                researchCoverage: {
                  historyChatsSearched: null,
                  historyChatsUsed: 8.9,
                  memoryItemsSearched: 20,
                  memoryItemsUsed: 4,
                  connectedSourcesSearched: 3,
                  connectedSourcesUsed: 1,
                  userStatementsUsed: 15,
                  searchScopeNote: '  Search API did not expose total chats.  ',
                },
              },
              promptVersion: 'ce-interview-brief-v1',
              questionSetHash: 'hash',
              originalPrediction: { answer: 'Original agent prediction', confidence: 0.22 },
              submissionValueSnapshot: {
                answer: 'Final edited answer',
                additionalComments: '',
              },
              appliedAt: 123,
            },
          },
        } as never,
      }),
    );

    expect(result.responses![0]).toEqual(
      expect.objectContaining({
        answer: expect.objectContaining({ value: 'Final edited answer' }),
        responderName: 'Ada Example',
        interviewProvenance: expect.objectContaining({
          version: 1,
          source: {
            platform: 'claude',
            modelId: 'claude-example',
            verification: 'self_reported',
            researchCoverage: {
              historyChatsSearched: null,
              historyChatsUsed: 8,
              memoryItemsSearched: 20,
              memoryItemsUsed: 4,
              connectedSourcesSearched: 3,
              connectedSourcesUsed: 1,
              userStatementsUsed: 15,
              searchScopeNote: 'Search API did not expose total chats.',
            },
          },
          promptVersion: 'ce-interview-brief-v1',
          questionSetHash: 'hash',
          originalPrediction: {
            answer: 'Original agent prediction',
            additionalComments: '',
            importance: null,
            conviction: null,
            confidence: 0.22,
            evidence: '',
          },
          finalSubmitted: {
            answer: 'Final edited answer',
            additionalComments: '',
            importance: null,
            conviction: null,
          },
          changedFields: ['answer'],
          userEditedFields: [],
          redactedFields: [],
          predictionComparison: {
            version: 1,
            original: {
              answer: 'Original agent prediction',
              additionalComments: '',
              importance: null,
              conviction: null,
              confidence: 0.22,
              evidence: '',
            },
            submitted: {
              answer: 'Final edited answer',
              additionalComments: '',
              importance: null,
              conviction: null,
            },
            changedFields: ['answer'],
            userEditedFields: [],
            redactedFields: [],
          },
          appliedAt: 123,
        }),
      }),
    );
  });

  it('redacts encrypted comparison values while retaining edit and confidence measurements', () => {
    const result = buildResponsePayload(
      defaultOpts({
        questionPool: [{ id: 'q1', type: 'freeform', prompt: 'What matters?' }],
        surveyResponseState: {
          answers: { q1: { value: '*', encrypted: true, encryptedPortion: 'answer-envelope' } },
          additionalComments: {
            q1: { value: '*', encrypted: true, encryptedPortion: 'additional-envelope' },
          },
          importance: { q1: 80 },
          conviction: { q1: 70 },
          interviewProvenance: {
            q1: {
              includeAiProvenance: true,
              includePredictionComparison: true,
              source: { platform: 'claude', modelId: 'claude-example' },
              originalPrediction: {
                answer: 'Original private prediction',
                additionalComments: 'Original private note',
                importance: 60,
                conviction: 70,
                confidence: 0.3,
                evidence: 'Indirect support',
              },
              submissionValueSnapshot: {
                answer: 'Final private answer',
                additionalComments: 'Final private note',
              },
            },
          },
        } as never,
        getImportanceFromSlice: () => 80,
        getConvictionFromSlice: () => 70,
      }),
    );

    const provenance = result.responses![0].interviewProvenance as Record<string, any>;
    expect(provenance.originalPrediction).toEqual(
      expect.objectContaining({
        answer: { redacted: true, reason: 'encrypted_field' },
        additionalComments: { redacted: true, reason: 'encrypted_field' },
        confidence: 0.3,
      }),
    );
    expect(provenance.predictionComparison).toEqual(
      expect.objectContaining({
        submitted: expect.objectContaining({
          answer: { redacted: true, reason: 'encrypted_field' },
          additionalComments: { redacted: true, reason: 'encrypted_field' },
          importance: { redacted: true, reason: 'encrypted_field' },
          conviction: { redacted: true, reason: 'encrypted_field' },
        }),
        changedFields: ['answer', 'additionalComments', 'importance'],
        userEditedFields: [],
        redactedFields: ['answer', 'additionalComments', 'importance', 'conviction'],
      }),
    );
    expect(JSON.stringify(provenance)).not.toContain('private');
  });

  it('omits prediction values when comparison consent is disabled', () => {
    const result = buildResponsePayload(
      defaultOpts({
        questionPool: [{ id: 'q1', type: 'freeform', prompt: 'What matters?' }],
        surveyResponseState: {
          answers: { q1: { value: 'Final answer' } },
          additionalComments: {},
          importance: {},
          conviction: {},
          interviewProvenance: {
            q1: {
              includeAiProvenance: true,
              includePredictionComparison: false,
              source: { platform: 'claude', modelId: 'claude-example' },
              originalPrediction: { answer: 'Original prediction', confidence: 0.4 },
            },
          },
        } as never,
      }),
    );

    expect(result.responses![0].interviewProvenance).toEqual(
      expect.objectContaining({
        source: expect.objectContaining({ platform: 'claude', modelId: 'claude-example' }),
      }),
    );
    expect(result.responses![0].interviewProvenance).not.toHaveProperty('originalPrediction');
    expect(result.responses![0].interviewProvenance).not.toHaveProperty('predictionComparison');
    expect(result.responses![0].interviewProvenance).not.toHaveProperty('finalSubmitted');
    expect(result.responses![0].interviewProvenance).not.toHaveProperty('changedFields');
    expect(result.responses![0].interviewProvenance).not.toHaveProperty('userEditedFields');
  });

  it('captures final plaintext values before response encryption replaces them', () => {
    const slice = {
      answers: { q1: { value: 'Final private answer', encrypted: true } },
      additionalComments: { q1: { value: 'Final private note', encrypted: true } },
      importance: {},
      conviction: {},
      interviewProvenance: {
        q1: { includePredictionComparison: true, originalPrediction: { answer: 'Original' } },
        q2: { includePredictionComparison: false, originalPrediction: { answer: 'Ignored' } },
      },
    };

    const captured = captureInterviewPredictionComparisonSubmissions(slice, ['q1', 'q2']);

    expect((captured.interviewProvenance as Record<string, any>).q1.submissionValueSnapshot).toEqual({
      answer: 'Final private answer',
      additionalComments: 'Final private note',
    });
    expect((captured.interviewProvenance as Record<string, any>).q2).not.toHaveProperty('submissionValueSnapshot');
    expect(slice.interviewProvenance.q1).not.toHaveProperty('submissionValueSnapshot');
  });

  it('serializes reviewed values and user-touched fields only at the final payload boundary', () => {
    const result = buildResponsePayload(
      defaultOpts({
        questionPool: [{ id: 'q1', type: 'freeform', prompt: 'What matters?' }],
        surveyResponseState: {
          answers: { q1: { value: 'Original answer' } },
          additionalComments: { q1: { value: 'Reviewed note' } },
          importance: {},
          conviction: {},
          interviewProvenance: {
            q1: {
              includeAiProvenance: false,
              includePredictionComparison: true,
              originalPrediction: { answer: 'Original answer', additionalComments: 'Original note' },
              predictionRevisions: [
                {
                  revision: 1,
                  modelId: 'fixture-model',
                  answer: 'Original answer',
                  additionalComments: 'Original note',
                },
              ],
              userEditedFields: ['answer', 'additionalComments'],
              unselectedDrafts: [
                {
                  questionId: 'q2',
                  answer: 'Rejected reviewed',
                  additionalComments: 'Rejected note',
                  userEditedFields: ['answer'],
                  original: { answer: 'Rejected original', additionalComments: 'Rejected original note' },
                },
              ],
            },
          },
        } as never,
      }),
    );

    const provenance = result.responses![0].interviewProvenance as Record<string, any>;
    expect(provenance).toMatchObject({
      originalPrediction: { answer: 'Original answer', additionalComments: 'Original note' },
      predictionRevisions: [expect.objectContaining({ answer: 'Original answer' })],
      finalSubmitted: { answer: 'Original answer', additionalComments: 'Reviewed note' },
      changedFields: ['additionalComments'],
      userEditedFields: ['answer', 'additionalComments'],
    });
    expect(provenance.unselectedPredictions[0]).toMatchObject({
      reviewed: {
        answer: 'Rejected reviewed',
        additionalComments: 'Rejected note',
        importance: null,
        conviction: null,
      },
      changedFields: ['answer', 'additionalComments'],
      userEditedFields: ['answer'],
    });
    expect(provenance.predictionComparison).toMatchObject({
      changedFields: ['additionalComments'],
      userEditedFields: ['answer', 'additionalComments'],
    });
  });

  it('submits recruitment source with normal responses', () => {
    const result = buildResponsePayload(
      defaultOpts({
        recruitmentSource: '  partner outreach  ',
        questionPool: [{ id: 'q1', type: 'freeform', prompt: 'What matters?' }],
        surveyResponseState: {
          answers: { q1: { value: 'Reviewed answer' } },
          additionalComments: {},
          importance: {},
          conviction: {},
        },
      }),
    );

    expect(result.responses![0]).toMatchObject({
      answer: expect.objectContaining({ value: 'Reviewed answer' }),
      recruitment: { source: 'partner-outreach' },
    });
    expect(result.responses![0]).not.toHaveProperty('interviewProvenance');
  });

  it('submits recruitment source and opted-in responder name without leaking opted-out model provenance', () => {
    const result = buildResponsePayload(
      defaultOpts({
        recruitmentSource: 'partner-outreach',
        questionPool: [{ id: 'q1', type: 'freeform', prompt: 'What matters?' }],
        surveyResponseState: {
          answers: { q1: { value: 'Reviewed answer' } },
          additionalComments: {},
          importance: {},
          conviction: {},
          interviewProvenance: {
            q1: {
              includeAiProvenance: false,
              responderName: 'Ada Example',
              source: { platform: 'claude', modelId: 'claude-example', verification: 'self_reported' },
            },
          },
        } as never,
      }),
    );

    expect(result.responses![0]).toMatchObject({
      answer: expect.objectContaining({ value: 'Reviewed answer' }),
      recruitment: { source: 'partner-outreach' },
      responderName: 'Ada Example',
    });
    expect(result.responses![0]).not.toHaveProperty('interviewProvenance');
  });

  it('uploads an edited blank question explicitly and never with its old envelope', () => {
    const result = buildResponsePayload(
      defaultOpts({
        isStandalone: true,
        pileQuestions: [
          { id: 'q1', type: 'freeform', prompt: 'Cleared' },
          { id: 'q2', type: 'freeform', prompt: 'Untouched' },
        ],
        surveyResponseState: {
          answers: {
            q1: { value: '', encrypted: true, encryptedPortion: 'old-envelope' },
            q2: { value: '' },
          },
          additionalComments: {},
          importance: {},
          conviction: {},
        },
        includeQuestionIds: ['Q1'],
      }),
    );

    expect(result.responses!.map((response) => response.questionID)).toEqual(['q1']);
    expect(result.responses![0].answer).toMatchObject({ value: '', encryptedPortion: '' });
  });

  it('sends a cleared locked answer as cleared, as it does a cleared comment', () => {
    const result = buildResponsePayload(
      defaultOpts({
        isStandalone: true,
        pileQuestions: [{ id: 'q1', type: 'freeform', prompt: 'Cleared' }],
        surveyResponseState: {
          answers: { q1: { value: '', encrypted: true, encryptionAudience: 'self_admin' } },
          additionalComments: { q1: { value: '', encrypted: true, encryptionAudience: 'self' } },
          importance: {},
          conviction: {},
        },
        includeQuestionIds: ['q1'],
      }),
    );

    const [response] = result.responses!;
    expect(response.answer).toMatchObject({
      value: '',
      encrypted: false,
      encryptionGateId: null,
      encryptedPortion: '',
    });
    expect(response.additional).toMatchObject({ value: '', encrypted: false, encryptedPortion: '' });
  });

  it('importance falls back to conviction when null', () => {
    const result = buildResponsePayload(
      defaultOpts({
        questionPool: [{ id: 'q1', type: 'rating', prompt: 'Rate' }],
        surveyResponseState: {
          answers: { q1: { value: 7 } },
          additionalComments: {},
          importance: {},
          conviction: {},
        },
        getConvictionFromSlice: () => 8,
        getImportanceFromSlice: () => null,
      }),
    );

    expect(result.responses![0].importance).toBe(8);
    expect(result.responses![0].conviction).toBe(8);
  });

  it('single-question mode returns flat response', () => {
    const result = buildResponsePayload(
      defaultOpts({
        singleQuestionMode: true,
        questionPool: [{ id: 'q1', type: 'freeform', prompt: 'Tell me' }],
        surveyResponseState: {
          answers: { q1: { value: 'hello' } },
          additionalComments: {},
          importance: {},
          conviction: {},
        },
      }),
    );

    expect(result).toEqual(
      expect.objectContaining({
        questionID: 'q1',
        timeStamp: expect.any(Number),
        answer: expect.objectContaining({ value: 'hello' }),
      }),
    );
    expect(result).not.toHaveProperty('responses');
  });

  it('single-question mode returns empty entry when no responses', () => {
    const result = buildResponsePayload(
      defaultOpts({
        singleQuestionMode: true,
        questionPool: [{ id: 'q1', type: 'freeform', prompt: 'Tell me' }],
        surveyResponseState: {
          answers: {},
          additionalComments: {},
          importance: {},
          conviction: {},
        },
      }),
    );

    expect(result).toEqual(
      expect.objectContaining({
        questionID: 'q1',
        answer: expect.objectContaining({
          value: '',
          encrypted: false,
        }),
      }),
    );
  });

  it('sets encryptionGateId only when field is encrypted', () => {
    const result = buildResponsePayload(
      defaultOpts({
        questionPool: [{ id: 'q1', type: 'binary', prompt: 'Encrypted?' }],
        surveyResponseState: {
          answers: { q1: { value: 'Yes', encrypted: true, hash: 'abc' } },
          additionalComments: {},
          importance: {},
          conviction: {},
        },
        resolveFieldEncryptionGateId: () => 'gate-1',
      }),
    );

    expect(result.responses![0].answer.encryptionGateId).toBe('gate-1');
    expect(result.responses![0].answer.encrypted).toBe(true);
  });

  it('does not set encryptionGateId when field is not encrypted', () => {
    const result = buildResponsePayload(
      defaultOpts({
        questionPool: [{ id: 'q1', type: 'binary', prompt: 'Plain?' }],
        surveyResponseState: {
          answers: { q1: { value: 'No' } },
          additionalComments: {},
          importance: {},
          conviction: {},
        },
        resolveFieldEncryptionGateId: () => 'gate-1',
      }),
    );

    expect(result.responses![0].answer.encryptionGateId).toBeNull();
    expect(result.responses![0].answer.encrypted).toBe(false);
  });

  it('does not mark empty additional comments encrypted in submitted payload', () => {
    const result = buildResponsePayload(
      defaultOpts({
        questionPool: [{ id: 'q1', type: 'binary', prompt: 'Encrypted answer' }],
        surveyResponseState: {
          answers: {
            q1: { value: '*', encrypted: true, encryptedPortion: 'answer-envelope', hash: 'answer-hash' },
          },
          additionalComments: {
            q1: { value: '', encrypted: true, encryptionAudience: 'gate', encryptedPortion: '', hash: '' },
          },
          importance: {},
          conviction: {},
        },
        resolveFieldEncryptionAudience: (_field, _qid, fieldKey) => (fieldKey === 'additional' ? 'gate' : 'self'),
        resolveFieldEncryptionGateId: () => 'gate-1',
      }),
    );

    expect(result.responses![0].answer).toEqual(
      expect.objectContaining({
        encrypted: true,
        encryptedPortion: 'answer-envelope',
      }),
    );
    expect(result.responses![0].additional).toEqual(
      expect.objectContaining({
        value: '',
        encrypted: false,
        encryptionGateId: null,
        encryptedPortion: '',
      }),
    );
  });

  it('filters to answered questions when pool is empty (synthesized candidates)', () => {
    const result = buildResponsePayload(
      defaultOpts({
        questionPool: [],
        pileQuestions: [],
        surveyResponseState: {
          answers: { q1: { value: 'a' }, q2: { value: '' } },
          additionalComments: { q3: { value: 'note' } },
          importance: {},
          conviction: {},
        },
      }),
    );

    expect(result.responses!).toHaveLength(2);
    expect(result.responses!.map((response) => response.questionID)).toEqual(['q1', 'q3']);
  });

  it('includes surveyTitle from metadata when available', () => {
    const result = buildResponsePayload(
      defaultOpts({
        getSurveyMetadataForJson: () => ({ surveyTitle: 'My Survey', sessionName: 'session-a' }),
        questionPool: [{ id: 'q1', type: 'binary', prompt: 'Q' }],
        surveyResponseState: {
          answers: { q1: { value: 'Yes' } },
          additionalComments: {},
          importance: {},
          conviction: {},
        },
      }),
    );

    expect(result.surveyTitle).toBe('My Survey');
    expect(result.sessionName).toBe('session-a');
  });

  it('single-question mode resolves sessionName from question pool first', () => {
    const result = buildResponsePayload(
      defaultOpts({
        singleQuestionMode: true,
        questionPool: [{ id: 'q1', type: 'freeform', prompt: 'Q', sessionName: 'pool-session' }],
        surveyResponseState: {
          answers: { q1: { value: 'hi' } },
          additionalComments: {},
          importance: {},
          conviction: {},
        },
        resolveSessionContext: () => ({ sessionName: 'context-session' }),
      }),
    );

    expect(result.sessionName).toBe('pool-session');
  });
});

it.each([false, true])(
  'includes prediction revisions only with consent and redacts locked text (encrypted=%s)',
  (encrypted) => {
    const revisions = [
      {
        revision: 1,
        modelId: 'fixture-model',
        answer: 'private original',
        additionalComments: 'private note',
        evidence: 'private basis',
      },
      { revision: 2, modelId: 'fixture-model', answer: 'private revised' },
    ];
    const slice = {
      answers: { q1: { value: 'Final answer', encrypted } },
      additionalComments: { q1: { value: '', encrypted } },
      interviewProvenance: {
        q1: { includeAiProvenance: true, includePredictionComparison: true, predictionRevisions: revisions },
      },
    };
    const opts = defaultOpts({ questionPool: [{ id: 'q1' }], surveyResponseState: slice as never });
    const provenance = buildResponsePayload(opts).responses![0].interviewProvenance as any;
    expect(provenance.predictionRevisions).toHaveLength(2);
    expect(provenance.predictionComparison.revisions).toHaveLength(2);
    expect(provenance.predictionComparison.revisions[0].modelId).toBe('fixture-model');
    if (encrypted) expect(JSON.stringify(provenance)).not.toContain('private');
    else
      expect(provenance.predictionComparison.revisions.map((entry: any) => entry.answer)).toEqual([
        'private original',
        'private revised',
      ]);
    slice.interviewProvenance.q1.includePredictionComparison = false;
    expect(JSON.stringify(buildResponsePayload(opts).responses![0].interviewProvenance)).not.toMatch(
      /private|revisions|finalSubmitted|changedFields|userEditedFields/,
    );
  },
);

describe('ordinary saved-answer consent', () => {
  it.each(['', 'Participant'])('does not invent AI provenance for a saved manual answer with name %j', (name) => {
    const result = buildResponsePayload(
      defaultOpts({
        questionPool: [{ id: 'q1', type: 'binary' }],
        surveyResponseState: {
          answers: { q1: { value: 'Disagree' } },
          interviewProvenance: { q1: { responderName: name, consentSavedAt: 42 } },
        },
      }),
    );
    expect(result.responses![0]).not.toHaveProperty('interviewProvenance');
    if (name) expect(result.responses![0].responderName).toBe(name);
  });
});

describe('research detail tiers', () => {
  const provenance = (extra: Record<string, unknown> = {}) => ({
    includePredictionComparison: true,
    source: { platform: 'claude', modelId: 'claude-test' },
    originalPrediction: {
      answer: 'Disagree',
      additionalComments: 'As a nurse in Boston I worry',
      confidence: 0.6,
      evidence: 'From memory: works in a hospital',
    },
    predictionRevisions: [{ revision: 1, modelId: 'claude-test', answer: 'Disagree', evidence: 'Basis' }],
    unselectedDrafts: [{ questionId: 'q2', answer: 'Agree', original: { answer: 'Agree', evidence: 'Guess' } }],
    draftOrigin: 'external_prefill',
    ...extra,
  });
  const submit = (record: Record<string, unknown>, type: string | null = 'binary', answer = 'Agree') =>
    buildResponsePayload(
      defaultOpts({
        questionPool: [{ id: 'q1', ...(type ? { type } : {}), prompt: 'Proceed?' }],
        surveyResponseState: {
          answers: { q1: { value: answer } },
          additionalComments: { q1: { value: 'My own note' } },
          importance: {},
          conviction: {},
          interviewProvenance: { q1: record },
        },
      }),
    ).responses![0].interviewProvenance as Record<string, unknown>;

  describe('a shared interview transcript', () => {
    const voice = { researchTier: 'minimal', draftOrigin: 'voice_interview', interviewId: 'interview-1' };
    const upload = (
      encrypted: Record<string, boolean>,
      record: Record<string, unknown> = provenance(voice),
      transcripts: Record<string, unknown> = { 'interview-1': 'Responder: Robin said audits.' },
    ) =>
      buildResponsePayload(
        defaultOpts({
          questionPool: ['q1', 'q2', 'q3'].map((id) => ({ id, type: 'binary', prompt: id })),
          surveyResponseState: {
            answers: Object.fromEntries(
              ['q1', 'q2', 'q3'].map((id) => [id, { value: 'Agree', encrypted: !!encrypted[id] }]),
            ),
            additionalComments: {},
            importance: {},
            conviction: {},
            interviewProvenance: { q1: record, q2: record, q3: record },
            interviewTranscripts: transcripts,
          } as never,
        }),
      ).responses!.map((row) => row.interviewProvenance as Record<string, unknown>);

    it('rides on the first answer, and the others name the interview', () => {
      const records = upload({});
      expect(records.map((record) => Boolean(record.transcript))).toEqual([true, false, false]);
      expect(records[0].transcript).toBe('Responder: Robin said audits.');
      expect(records.map((record) => record.interviewId)).toEqual(['interview-1', 'interview-1', 'interview-1']);
    });

    it('rides on an answer this upload sends, not on one left as saved', () => {
      const records = buildResponsePayload(
        defaultOpts({
          questionPool: ['q1', 'q2', 'q3'].map((id) => ({ id, type: 'binary', prompt: id })),
          includeQuestionIds: new Set(['q3']),
          refuseWithheldConsent: true,
          surveyResponseState: {
            answers: Object.fromEntries(['q1', 'q2', 'q3'].map((id) => [id, { value: 'Agree' }])),
            interviewProvenance: { q1: provenance(voice), q2: provenance(voice), q3: provenance(voice) },
            interviewTranscripts: { 'interview-1': 'Responder: Robin said audits.' },
          } as never,
        }),
      ).responses!.map((row) => (row.interviewProvenance as Record<string, unknown>).transcript);
      expect(records).toEqual([undefined, undefined, 'Responder: Robin said audits.']);
    });

    it('keeps at most 64 KiB as stored, cut between characters', () => {
      expect(capInterviewTranscript('Robin: audits.')).toBe('Robin: audits.');
      for (const unit of ['a', 'ж', '"', '\n', '😀']) {
        const kept = capInterviewTranscript(unit.repeat(70_000));
        expect(new TextEncoder().encode(JSON.stringify(kept)).length - 2).toBeLessThanOrEqual(64 * 1024);
        expect(kept.length).toBeGreaterThan(0);
        expect(Array.from(kept).every((char) => char === unit)).toBe(true);
      }
    });

    // The conversation may repeat what an encrypted answer says.
    it('is kept nowhere while any answer is encrypted', () => {
      expect(upload({ q2: true }).some((record) => 'transcript' in record)).toBe(false);
    });

    it('stays with its answer when a reload has dropped the page’s copy', () => {
      const records = upload({}, provenance({ ...voice, transcript: 'Responder: Robin said audits.' }), {});
      expect(records.map((record) => record.transcript)).toEqual([
        'Responder: Robin said audits.',
        undefined,
        undefined,
      ]);
    });

    it('goes nowhere without research sharing, and also rides on a talked-through prefill', () => {
      const off = upload({}, provenance({ ...voice, includePredictionComparison: false }));
      expect(JSON.stringify(off)).not.toMatch(/Robin|interview-1/);
      const prefill = upload({}, provenance({ ...voice, draftOrigin: 'external_prefill' }));
      expect(prefill[0].transcript).toBe('Responder: Robin said audits.');
    });
  });

  it('saves a minimal record with no AI notes, drafted text or skipped-question drafts', () => {
    const record = submit(provenance({ researchTier: 'minimal' }));
    expect(record).toMatchObject({
      version: 2,
      researchTier: 'minimal',
      draftOrigin: 'external_prefill',
      originalPrediction: { answer: 'Disagree', confidence: 0.6 },
      changedFields: ['answer', 'additionalComments'],
      predictionComparison: { version: 2, researchTier: 'minimal' },
    });
    expect(record.unselectedPredictions).toBeUndefined();
    expect(JSON.stringify(record)).not.toMatch(/nurse|hospital|Basis|Guess|My own note/);
  });

  it('keeps the drafting prompt, voice model and interviewer revision of a voice draft', () => {
    const versions = {
      mappingPromptVersion: 'ce-interview-mapping-v4',
      voiceModel: 'gpt-live-1.1',
      voiceBriefRevision: 'ce-voice-brief-3',
    };
    const voice = { researchTier: 'minimal', draftOrigin: 'voice_interview', ...versions };
    expect(submit(provenance(voice))).toMatchObject(versions);
    // The copied prompt's wording stays with research even when AI attribution isn't shared.
    const prefill = submit(
      provenance({ researchTier: 'minimal', promptRevision: 'ce-prefill-prompt-2', includeAiProvenance: false }),
    );
    expect(prefill).toMatchObject({ promptRevision: 'ce-prefill-prompt-2' });
    expect(prefill).not.toHaveProperty('source');
    const off = submit(provenance({ ...voice, includePredictionComparison: false, includeAiProvenance: true }));
    expect(off).not.toHaveProperty('voiceBriefRevision');
  });

  it('keeps a known draft origin and drops an unknown one', () => {
    expect(submit(provenance({ researchTier: 'minimal', draftOrigin: 'group_recording' })).draftOrigin).toBe(
      'group_recording',
    );
    expect(submit(provenance({ researchTier: 'minimal', draftOrigin: 'elsewhere' }))).not.toHaveProperty('draftOrigin');
  });

  it('keeps the drafted answer out of minimal records on freeform questions', () => {
    const record = submit(
      provenance({ researchTier: 'minimal', originalPrediction: { answer: 'Draft text', confidence: 0.5 } }),
      'freeform',
      'Final text',
    );
    expect(record.originalPrediction).toEqual({ answer: null, importance: null, conviction: null, confidence: 0.5 });
    expect(JSON.stringify(record)).not.toMatch(/Draft text|Final text/);
  });

  it('keeps the full record at full detail, marked as version 2', () => {
    const record = submit(provenance({ researchTier: 'full' }));
    expect(record).toMatchObject({
      version: 2,
      researchTier: 'full',
      originalPrediction: { evidence: 'From memory: works in a hospital' },
    });
    expect(record.unselectedPredictions).toHaveLength(1);
    expect(record.predictionComparison).toMatchObject({ version: 1 });
  });

  it('says whether the draft was shown, and keeps a hidden draft answer from before the reveal', () => {
    const shown = submit(provenance({ researchTier: 'minimal', confidenceMeaning: 'keep' }));
    expect(shown.predictionCondition).toBe('shown');
    expect(shown.confidenceMeaning).toBe('keep');
    expect(shown).not.toHaveProperty('blindAnswer');
    const hidden = submit(
      provenance({ researchTier: 'minimal', predictionCondition: 'blind', blindAnswer: 'Unsure', revealedAt: 1234 }),
    );
    expect(hidden).toMatchObject({ predictionCondition: 'blind', blindAnswer: 'Unsure', revealedAt: 1234 });
    // Version 1 records keep their original shape.
    const legacy = submit(provenance({ predictionCondition: 'blind', blindAnswer: 'Unsure', revealedAt: 1234 }));
    expect(legacy).not.toHaveProperty('predictionCondition');
    expect(legacy).not.toHaveProperty('blindAnswer');
    expect(submit(provenance({ confidenceMeaning: 'keep' }))).not.toHaveProperty('confidenceMeaning');
  });

  it("redacts a hidden draft's earlier answer when the answer is encrypted", () => {
    const record = buildResponsePayload(
      defaultOpts({
        questionPool: [{ id: 'q1', type: 'binary', prompt: 'Proceed?' }],
        surveyResponseState: {
          answers: { q1: { value: '*', encrypted: true, encryptedPortion: 'answer-envelope' } },
          additionalComments: {},
          importance: {},
          conviction: {},
          interviewProvenance: {
            q1: provenance({
              researchTier: 'minimal',
              predictionCondition: 'blind',
              blindAnswer: 'Unsure',
              revealedAt: 1,
            }),
          },
        } as never,
      }),
    ).responses![0].interviewProvenance as Record<string, unknown>;
    expect(record.blindAnswer).toEqual({ redacted: true, reason: 'encrypted_field' });
    expect(JSON.stringify(record)).not.toContain('Unsure');
  });

  it('leaves records without a tier exactly as version 1', () => {
    const record = submit(provenance());
    expect(record.version).toBe(1);
    expect(record.researchTier).toBeUndefined();
    expect(record.draftOrigin).toBeUndefined();
    expect(record.unselectedPredictions).toHaveLength(1);
  });

  it.each([null, 'text', 'Freeform'])('treats a %s question as free text in minimal records', (type) => {
    const record = submit(
      provenance({ researchTier: 'minimal', originalPrediction: { answer: 'As a nurse I worry', confidence: 0.5 } }),
      type,
      'My words',
    );
    expect(record.originalPrediction).toMatchObject({ answer: null });
    expect(JSON.stringify(record)).not.toMatch(/nurse|My words/);
  });

  it('keeps the earlier text-field decision when resubmitting from a saved minimal record', () => {
    // A saved minimal record has no drafted text to compare with, and consent is read
    // from its predictionComparison, as for any stored response.
    const { includePredictionComparison: _flag, ...stored } = provenance({ researchTier: 'minimal' });
    const saved = {
      ...stored,
      predictionComparison: { version: 2, researchTier: 'minimal' },
      originalPrediction: { answer: 'Disagree', importance: null, conviction: null, confidence: 0.6 },
      changedFields: ['answer'],
    };
    expect(submit(saved).changedFields).toEqual(['answer']);
    const freeformSaved = { ...saved, originalPrediction: { answer: null, confidence: 0.5 }, changedFields: [] };
    expect(submit(freeformSaved, 'freeform', 'Edited later').changedFields).toEqual([]);
  });
});

describe('AI draft text kept for admins', () => {
  const keeping = { interviewMode: { keepDraftTextForAdmins: true } };
  const record = (extra: Record<string, unknown> = {}) => ({
    includePredictionComparison: true,
    includeDraftText: true,
    researchTier: 'minimal',
    draftOrigin: 'external_prefill',
    originalPrediction: { answer: 'Draft text', additionalComments: 'Drafted comment', confidence: 0.5 },
    ...extra,
  });
  const submit = (provenance: Record<string, unknown>, answer: Record<string, unknown> = { value: 'Final text' }) => {
    const state = {
      answers: { q1: answer },
      additionalComments: { q1: { value: 'My note' } },
      importance: {},
      conviction: {},
      interviewProvenance: { q1: provenance },
    };
    const response = buildResponsePayload(
      defaultOpts({ questionPool: [{ id: 'q1', type: 'freeform', prompt: 'Why?' }], surveyResponseState: state }),
    ).responses![0];
    return { response, state };
  };
  const plan = (
    { response, state }: ReturnType<typeof submit>,
    sessionConfig: unknown = keeping,
    earlier: Record<string, unknown> = {},
  ) => planDraftTextSync({ sessionConfig, uploaded: [response], drafts: state.interviewProvenance, earlier });

  it('stores the text apart and keeps only the consent in the public record', () => {
    const submitted = submit(record());
    const provenance = submitted.response.interviewProvenance as Record<string, unknown>;
    expect(provenance).toMatchObject({ draftTextConsent: true, predictionComparison: { researchTier: 'minimal' } });
    expect(JSON.stringify(provenance)).not.toMatch(/Draft text|Drafted comment/);
    expect(plan(submitted)).toEqual({
      put: [
        {
          questionId: 'q1',
          aiAnswer: 'Draft text',
          aiComment: 'Drafted comment',
          origin: 'external_prefill',
          condition: 'shown',
        },
      ],
      remove: [],
    });
  });

  it('opting out of only the text keeps the minimal record and removes the text', () => {
    const submitted = submit(record({ includeDraftText: false }));
    const provenance = submitted.response.interviewProvenance as Record<string, unknown>;
    expect(provenance.predictionComparison).toMatchObject({ researchTier: 'minimal' });
    expect(provenance).not.toHaveProperty('draftTextConsent');
    expect(plan(submitted)).toEqual({ put: [], remove: ['q1'] });
  });

  it('opting out of research drops both the record and the text', () => {
    const submitted = submit(record({ includePredictionComparison: false }));
    expect(submitted.response.interviewProvenance).toBeUndefined();
    expect(plan(submitted)).toEqual({ put: [], remove: ['q1'] });
  });

  it('keeps no text for an encrypted answer and removes what was stored', () => {
    const submitted = submit(record(), { value: 'ciphertext', encrypted: true });
    expect(plan(submitted)).toEqual({ put: [], remove: ['q1'] });
  });

  it('keeps no consent marker at full detail, where the text is already in the record', () => {
    const provenance = submit(record({ researchTier: 'full' })).response.interviewProvenance as Record<string, unknown>;
    expect(provenance).not.toHaveProperty('draftTextConsent');
  });

  it('with the setting off, stores nothing and removes only text earlier consent kept', () => {
    const declined = submit(record({ includeDraftText: false }));
    expect(plan(declined, {})).toEqual({ put: [], remove: [] });
    expect(plan(declined, {}, { q1: { draftTextConsent: true } })).toEqual({ put: [], remove: ['q1'] });
    expect(plan(submit(record()), {})).toEqual({ put: [], remove: [] });
  });
});

describe('re-saving an answer with research material', () => {
  // As the Worker stores it, and sends it whole only to the author and the admins.
  const stored = {
    questionID: 'q1',
    answer: { value: 'Agree' },
    interviewProvenance: {
      version: 2,
      researchTier: 'minimal',
      draftOrigin: 'external_prefill',
      source: { platform: 'claude', modelId: 'claude-test', verification: 'self_reported' },
      originalPrediction: { answer: 'Agree', confidence: 0.8 },
      predictionComparison: { version: 2, original: { answer: 'Agree' }, changedFields: [] },
    },
  };
  const resave = (record: Record<string, unknown>, refuseWithheldConsent = true) =>
    buildResponsePayload(
      defaultOpts({
        refuseWithheldConsent,
        questionPool: [{ id: 'q1', type: 'binary', prompt: 'Proceed?' }],
        // Edited by hand after the saved answer loaded.
        surveyResponseState: {
          answers: { q1: { value: 'Disagree' } },
          additionalComments: {},
          importance: {},
          conviction: {},
        },
        savedInterviewProvenance: { q1: buildSavedInterviewConsent(record) },
      }),
    );

  it.each([
    ['q1', 'Q1'],
    ['Q1', 'q1'],
  ])('keeps the edited answer and withdrawal when the pool changes %s to %s', (original, id) => {
    const questionPool = [{ id, type: 'binary', prompt: 'Proceed?' }];
    const [merged] = buildMergedSurveyResponseState({
      currentState: [
        {
          answers: { [original]: { value: 'Disagree' } },
          additionalComments: { [original]: { value: 'Changed' } },
          importance: { [original]: 0 },
          conviction: { [original]: 4 },
          interviewProvenance: { [original]: { interviewId: 'Call', includePredictionComparison: false } },
          interviewTranscripts: { Call: 'Keep', call: 'Drop' },
        },
      ],
      newQuestionPool: questionPool,
    });
    if (!isSurveyToolRecord(merged)) throw new Error('Expected a response after the refresh.');

    const response = buildResponsePayload(
      defaultOpts({
        questionPool,
        surveyResponseState: merged,
        savedInterviewProvenance: { [id]: buildSavedInterviewConsent(stored) },
      }),
    ).responses![0];
    expect(response).not.toHaveProperty('interviewProvenance.predictionComparison');
    expect(response).not.toHaveProperty('interviewProvenance.originalPrediction');
    expect(response.answer.value).toBe('Disagree');
    expect(merged).toMatchObject({
      additionalComments: { [id]: { value: 'Changed' } },
      importance: { [id]: 0 },
      conviction: { [id]: 4 },
    });
    expect(merged.interviewProvenance).toEqual({ q1: { interviewId: 'Call', includePredictionComparison: false } });
    expect(response.questionID).toBe(id);
    expect(merged.interviewTranscripts).toEqual({ Call: 'Keep' });
  });

  it('keeps the material when the saved answer was read whole', () => {
    const provenance = resave(stored).responses![0].interviewProvenance as Record<string, any>;
    expect(provenance.originalPrediction).toMatchObject({ answer: 'Agree' });
    expect(provenance.source).toMatchObject({ platform: 'claude' });
  });

  it('refuses to save from a copy read without it, which would drop the material', () => {
    const { interviewProvenance: _withheld, ...rest } = stored;
    expect(() => resave({ ...rest, interviewProvenanceWithheld: true })).toThrow(/need a sign-in to load/);
  });

  it('still shows a preview of it, without the material', () => {
    const { interviewProvenance: _withheld, ...rest } = stored;
    const response = resave({ ...rest, interviewProvenanceWithheld: true }, false).responses![0];
    expect(response.answer).toMatchObject({ value: 'Disagree' });
    expect(response).not.toHaveProperty('interviewProvenance');
  });
});

import {
  buildUsersFromCaches,
  encodeStancesForUser,
  fallbackBullets,
  getCompareSbtKey,
  getCompareSbtLabel,
  isValidAddress,
  normalizeRatingSignedValue,
  pcaLiteCompass,
  sanitizeCompass,
  shortenPlain,
} from './compareUsers';

const ADDRESS_A = '0x0000000000000000000000000000000000000001';
const ADDRESS_B = '0x0000000000000000000000000000000000000002';
const ADDRESS_C = '0x0000000000000000000000000000000000000003';

const opinionUsers = [
  {
    address: ADDRESS_A,
    sbts: [{ name: 'Alpha' }],
    questions: [
      { id: 'q1', type: 'binary', answer: 'yes', importance: 2, prompt: 'Adopt durable tests?', tags: ['testing'] },
      { id: 'q2', type: 'binary', answer: 'no', importance: 1, prompt: 'Ship quickly?', tags: ['ship'] },
      { id: 'q3', type: 'rating', answer: 5, importance: 4, prompt: 'Rate confidence', tags: ['confidence'] },
      { id: 'q4', type: 'multichoice', answer: ['CLI', 'UI'], prompt: 'Tooling choices', tags: ['tools'] },
    ],
  },
  {
    address: ADDRESS_B,
    sbts: [{ name: 'Beta' }],
    questions: [
      { id: 'q1', type: 'binary', answer: true, prompt: 'Adopt durable tests?', tags: ['testing'] },
      { id: 'q2', type: 'binary', answer: 'agree', prompt: 'Ship quickly?', tags: ['ship'] },
      { id: 'q3', type: 'rating', answer: 2, prompt: 'Rate confidence', tags: ['confidence'] },
      { id: 'q4', type: 'multichoice', answer: ['CLI'], prompt: 'Tooling choices', tags: ['tools'] },
    ],
  },
  {
    address: ADDRESS_C,
    sbts: [{ name: 'Gamma' }],
    questions: [
      { id: 'q1', type: 'binary', answer: 'disagree', prompt: 'Adopt durable tests?', tags: ['testing'] },
      { id: 'q2', type: 'binary', answer: 'yes', prompt: 'Ship quickly?', tags: ['ship'] },
      { id: 'q3', type: 'rating', answer: 1, prompt: 'Rate confidence', tags: ['confidence'] },
      { id: 'q4', type: 'multichoice', answer: ['API'], prompt: 'Tooling choices', tags: ['tools'] },
    ],
  },
];

describe('buildUsersFromCaches', () => {
  it('merges SBTs, questions, and surveys across caches', () => {
    const addresses = ['0xUser1', '0xUSER1', '0xUser2'];

    const sbtCaches = [
      {
        1: {
          sbtList: {
            '0xsbt1': {
              sbtAddress: '0xSbt1',
              sbtInfo: { name: 'Alpha' },
              mintedAddresses: ['0xUser1'],
              burnedAddresses: [],
            },
            '0xsbt2': {
              sbtAddress: '0xSbt2',
              sbtInfo: { name: 'Beta' },
              mintedAddresses: ['0xUSER1'],
              burnedAddresses: ['0xuser1'],
            },
          },
        },
      },
    ];

    const questionsCaches = [
      {
        1: {
          questions: {
            Q1: { type: 'binary', prompt: 'Should we test?' },
            Q2: { type: 'rating', prompt: 'Rate readiness' },
          },
          questionResponses: {
            Q1: {
              '0xUser1': JSON.stringify({
                type: 'binary',
                prompt: 'Should we test?',
                answer: { value: 'yes' },
                importance: 3,
                additionalComment: 'Because',
              }),
            },
          },
        },
      },
    ];

    const surveysCaches = [
      {
        1: {
          surveys: { S1: { title: 'Survey A' } },
          surveyResponses: {
            S1: {
              '0xUser1': JSON.stringify({
                responses: [
                  {
                    questionID: 'Q2',
                    type: 'rating',
                    prompt: 'Rate readiness',
                    answer: { value: 4 },
                  },
                ],
              }),
            },
          },
        },
      },
    ];

    const users = buildUsersFromCaches(addresses, sbtCaches, questionsCaches, surveysCaches);

    expect(users).toHaveLength(2);
    expect(users[0].address).toBe('0xUser1');
    expect(users[1].address).toBe('0xUser2');

    expect(users[0].sbts).toEqual([expect.objectContaining({ name: 'Alpha', address: '0xSbt1' })]);
    expect(users[1].sbts).toEqual([]);

    const q1 = users[0].questions.find((q) => q.id === 'q1');
    const q2 = users[0].questions.find((q) => q.id === 'q2');

    expect(q1).toMatchObject({
      id: 'q1',
      type: 'binary',
      prompt: 'Should we test?',
      answer: 'yes',
      importance: 3,
      additionalComment: 'Because',
    });
    expect(q2).toMatchObject({
      id: 'q2',
      type: 'rating',
      prompt: 'Rate readiness',
      answer: 4,
    });

    expect(users[0].surveys).toEqual([{ id: 's1', title: 'Survey A' }]);
    expect(users[1].questions).toEqual([]);
    expect(users[1].surveys).toEqual([]);
  });

  it('prefers the canonical public comment over aliases', () => {
    const [user] = buildUsersFromCaches(
      [ADDRESS_A],
      [],
      [
        {
          1: {
            questionResponses: {
              q1: {
                [ADDRESS_A]: {
                  answer: { value: 'Agree' },
                  additional: { value: 'Canonical explanation' },
                  additionalComment: 'Alias',
                },
              },
            },
          },
        },
      ],
    );
    expect(user.questions[0].additionalComment).toBe('Canonical explanation');
  });

  it('keeps locked-name SBTs visible with masked display labels', () => {
    const users = buildUsersFromCaches(
      ['0xUser1'],
      [
        {
          84532: {
            sbtList: {
              '0xsbt1': {
                sbtAddress: '0xSbt1',
                sbtInfo: {
                  name: '',
                  contractName: 'CE-SBT-12',
                  nameLocked: true,
                },
                mintedAddresses: ['0xUser1'],
                burnedAddresses: [],
              },
            },
          },
        },
      ],
      [],
      [],
    );

    expect(users).toHaveLength(1);
    expect(users[0].sbts).toEqual([
      expect.objectContaining({
        name: '[encrypted]',
        address: '0xSbt1',
        compareKey: 'sbt_onchain:general:84532:0xsbt1',
      }),
    ]);
  });

  it('does not collapse distinct locked-name SBTs into one shared compare key', () => {
    const users = buildUsersFromCaches(
      ['0xUser1', '0xUser2'],
      [
        {
          84532: {
            sbtList: {
              '0xsbt1': {
                sbtAddress: '0xSbt1',
                sbtInfo: {
                  name: '',
                  contractName: 'CE-SBT-12',
                  nameLocked: true,
                },
                mintedAddresses: ['0xUser1'],
                burnedAddresses: [],
              },
              '0xsbt2': {
                sbtAddress: '0xSbt2',
                sbtInfo: {
                  name: '',
                  contractName: 'CE-SBT-13',
                  nameLocked: true,
                },
                mintedAddresses: ['0xUser2'],
                burnedAddresses: [],
              },
            },
          },
        },
      ],
      [],
      [],
    );

    expect(users.map((user) => user.sbts.map((sbt) => getCompareSbtKey(sbt)))).toEqual([
      ['sbt_onchain:general:84532:0xsbt1'],
      ['sbt_onchain:general:84532:0xsbt2'],
    ]);
    expect(fallbackBullets(users).agreements).toEqual([]);
  });

  it('compares fallback answers by semantic value instead of wrapper shape', () => {
    const result = fallbackBullets([
      {
        sbts: [],
        questions: [
          {
            prompt: 'Should we test?',
            answer: { value: 'yes', encrypted: true },
          },
        ],
      },
      {
        sbts: [],
        questions: [
          {
            prompt: 'Should we test?',
            answer: 'yes',
          },
        ],
      },
    ]);

    expect(result.disagreements).toEqual([]);
  });

  it('keeps reminted holders when count maps show a positive net balance', () => {
    const users = buildUsersFromCaches(
      ['0xUser1'],
      [
        {
          84532: {
            sbtList: {
              '0xsbt1': {
                sbtAddress: '0xSbt1',
                sbtInfo: { name: 'Alpha' },
                mintedAddresses: ['0xUser1'],
                burnedAddresses: ['0xUser1'],
                mintedCountByAddress: { '0xuser1': 2 },
                burnedCountByAddress: { '0xuser1': 1 },
              },
            },
          },
        },
      ],
      [],
      [],
    );

    expect(users).toHaveLength(1);
    expect(users[0].sbts).toEqual([expect.objectContaining({ name: 'Alpha', address: '0xSbt1' })]);
  });

  it('uses checkpoint-backed partial counts only when the compared subject is present', () => {
    const users = buildUsersFromCaches(
      ['0xUser1'],
      [
        {
          84532: {
            sbtList: {
              '0xsbt1': {
                sbtAddress: '0xSbt1',
                sbtInfo: { name: 'Alpha' },
                mintedAddresses: ['0xUser1'],
                burnedAddresses: [],
                mintedCountByAddress: { '0xuser1': 1 },
                burnedCountByAddress: {},
                countsLoaded: false,
                countsScanCheckpoint: {
                  phase: 'activity',
                  blockNumber: 149,
                  mintedCountByAddress: { '0xuser1': 1 },
                  burnedCountByAddress: {},
                },
              },
            },
          },
        },
      ],
      [],
      [],
    );

    expect(users).toHaveLength(1);
    expect(users[0].sbts).toEqual([expect.objectContaining({ name: 'Alpha', address: '0xSbt1' })]);
  });

  it('lets completed empty count maps override older legacy ownership hints', () => {
    const users = buildUsersFromCaches(
      ['0xUser1'],
      [
        {
          84532: {
            sbtList: {
              '0xsbt1': {
                sbtAddress: '0xSbt1',
                sbtInfo: { name: 'Alpha' },
                mintedAddresses: ['0xUser1'],
              },
            },
          },
        },
        {
          84532: {
            sbtList: {
              '0xsbt1': {
                sbtAddress: '0xSbt1',
                sbtInfo: { name: 'Alpha' },
                countsLoaded: true,
                mintedCountByAddress: {},
                burnedCountByAddress: {},
              },
            },
          },
        },
      ],
      [],
      [],
    );

    expect(users[0].sbts).toEqual([]);
  });

  it('keeps same-address memberships on different chains distinct', () => {
    const users = buildUsersFromCaches(
      ['0xUser1', '0xUser2'],
      [
        {
          11155420: {
            sbtList: {
              '0xsbt1': {
                sbtAddress: '0xSbt1',
                sbtInfo: { name: 'Alpha' },
                mintedAddresses: ['0xUser1'],
              },
            },
          },
          84532: {
            sbtList: {
              '0xsbt1': {
                sbtAddress: '0xSbt1',
                sbtInfo: { name: 'Alpha' },
                mintedAddresses: ['0xUser2'],
              },
            },
          },
        },
      ],
      [],
      [],
      { sessionSlug: 'alpha' },
    );

    const keys = users.map((user) => user.sbts.map((sbt) => getCompareSbtKey(sbt)));
    expect(keys[0][0]).toContain(':11155420:');
    expect(keys[1][0]).toContain(':84532:');
    expect(fallbackBullets(users).agreements).toEqual([]);
  });

  it('reads importance before conviction for compared answers', () => {
    const users = buildUsersFromCaches(
      ['0xUser1'],
      [],
      [
        {
          1: {
            questions: { Q1: { type: 'rating', prompt: 'Rate readiness' } },
            questionResponses: {
              Q1: { '0xUser1': JSON.stringify({ answer: { value: 4 }, importance: 3, conviction: 8 }) },
            },
          },
        },
      ],
      [],
    );
    expect(users[0].questions.find((q) => q.id === 'q1')).toMatchObject({ importance: 3 });
  });
});

describe('compare user pure helpers', () => {
  it('normalizes SBT labels, keys, shortened addresses, and address validity', () => {
    expect(getCompareSbtLabel({ sbtInfo: { name: '  Alpha Ring  ' } })).toBe('Alpha Ring');
    expect(getCompareSbtKey({ sbtInfo: { name: 'Alpha Ring' } })).toBe('alpha ring');
    expect(getCompareSbtKey({ compareKey: 'Canonical:Membership', name: 'Alpha Ring' })).toBe('canonical:membership');
    expect(getCompareSbtKey({ name: '[encrypted]', address: ADDRESS_A })).toBe(ADDRESS_A);
    expect(shortenPlain('0x1234567890abcdef1234567890abcdef1234abcd')).toBe('0x1234\u2026abcd');
    expect(shortenPlain('not-an-address')).toBe('not-an-address');
    expect(isValidAddress(ADDRESS_A)).toBe(true);
    expect(isValidAddress('alice.eth')).toBe(true);
    expect(isValidAddress('0xshort')).toBe(false);
  });

  it('encodes binary, rating, and multichoice stances with signs and weights', () => {
    const { tokens } = encodeStancesForUser(opinionUsers[0]);

    expect(tokens.get('q1')).toEqual({ sign: 1, weight: 1.2 });
    expect(tokens.get('q2')).toEqual({ sign: -1, weight: 1.1 });
    expect(tokens.has('q3')).toBe(false);
    expect(tokens.get('q4::cli')).toEqual({ sign: 1, weight: 1 });
    expect(tokens.get('q4::ui')).toEqual({ sign: 1, weight: 1 });
  });

  it.each([
    [0, -1],
    [1, -0.8],
    [2, -0.6],
    [3, -0.4],
    [4, -0.2],
    [5, 0],
    [6, 0.2],
    [7, 0.4],
    [8, 0.6],
    [9, 0.8],
    [10, 1],
  ])('encodes rating answer %s on the canonical 0-10 scale', (answer, expectedValue) => {
    const { tokens } = encodeStancesForUser({
      questions: [{ id: 'rating', type: 'rating', answer }],
    });
    const stance = tokens.get('rating');

    if (expectedValue === 0) {
      expect(stance).toBeUndefined();
      return;
    }

    if (!stance) throw new Error('Expected a rating stance');
    expect(stance.sign).toBe(expectedValue > 0 ? 1 : -1);
    expect(stance.weight).toBeCloseTo(Math.abs(expectedValue));
  });

  it.each([
    [{ min: 0, max: 100 }, 90, 1, 0.8],
    [{ min: 0, max: 100 }, 50, 0, 0],
    [{ min: 1, max: 10 }, 10, 1, 1],
    [{ min: 1, max: 10 }, 1, -1, 1],
  ])('encodes rating answers on the question scale %j (answer %s)', (scale, answer, sign, weight) => {
    const { tokens } = encodeStancesForUser({
      questions: [{ id: 'rating', type: 'rating', answer, scale }],
    });
    const stance = tokens.get('rating');

    if (sign === 0) {
      expect(stance).toBeUndefined();
      return;
    }
    if (!stance) throw new Error('Expected a rating stance');
    expect(stance.sign).toBe(sign);
    expect(stance.weight).toBeCloseTo(weight);
  });

  it.each([null, {}, { min: 5, max: 5 }, { min: 10, max: 0 }, { min: '', max: 100 }])(
    'keeps the canonical 0-10 scale when the question scale %j is unusable',
    (scale) => {
      expect(normalizeRatingSignedValue(10, scale)).toBe(1);
      expect(normalizeRatingSignedValue(0, scale)).toBe(-1);
      expect(normalizeRatingSignedValue(90, scale)).toBe(0);
    },
  );

  it.each([' ', '\t', '\n', '*'])('drops blank or sentinel rating answer %j', (answer) => {
    const { tokens } = encodeStancesForUser({
      questions: [{ id: 'rating', type: 'rating', answer }],
    });

    expect(tokens.has('rating')).toBe(false);
  });

  it.each([-1, 11, Number.NaN, Number.POSITIVE_INFINITY, 'not-a-rating'])(
    'drops non-canonical rating answer %s',
    (answer) => {
      const { tokens } = encodeStancesForUser({
        questions: [{ id: 'rating', type: 'rating', answer }],
      });

      expect(tokens.has('rating')).toBe(false);
    },
  );

  it('creates and sanitizes deterministic compass points', () => {
    const compass = pcaLiteCompass(opinionUsers);
    const sanitized = sanitizeCompass(
      {
        axes: [{ id: 'x', label: 'Custom X', description: 'Provided x axis' }],
        points: [{ address: ADDRESS_B, x: 2, y: -2 }],
        evidence: { x: ['one', 'two', 'three', 'four', 'five', 'six'], y: ['north'] },
      },
      [ADDRESS_A, ADDRESS_B],
    );

    expect(compass.points).toHaveLength(3);
    expect(compass.points.every((point) => point.x >= -1 && point.x <= 1 && point.y >= -1 && point.y <= 1)).toBe(true);
    expect(sanitized).toEqual({
      axes: [
        { id: 'x', label: 'Custom X', description: 'Provided x axis' },
        { id: 'y', label: 'Axis 2', description: 'Second principal direction of encoded opinions.' },
      ],
      points: [
        { address: ADDRESS_A, x: 0, y: 0 },
        { address: ADDRESS_B, x: 1, y: -1 },
      ],
      evidence: { x: ['one', 'two', 'three', 'four', 'five'], y: ['north'] },
    });
    expect(sanitizeCompass(null)).toBeNull();
  });

  it('collapses a numerically empty second compass axis for opposite two-user stances', () => {
    const compass = pcaLiteCompass([
      {
        address: ADDRESS_A,
        questions: [{ id: 'q1', type: 'binary', answer: 'yes' }],
      },
      {
        address: ADDRESS_B,
        questions: [{ id: 'q1', type: 'binary', answer: 'no' }],
      },
    ]);

    expect(compass.points).toHaveLength(2);
    expect(compass.points.map((point) => point.y)).toEqual([0, 0]);
  });
});

it('compares quadratic positions as separate signed stances and ignores neutral votes', () => {
  const first = encodeStancesForUser({ questions: [{ id: 'q', type: 'quadratic', answer: [3, -4, 0] }] });
  const second = encodeStancesForUser({ questions: [{ id: 'q', type: 'quadratic', answer: [-4, 3, 0] }] });
  expect(first.tokens.size).toBe(2);
  expect([...first.tokens.values()].map((token) => token.sign)).toEqual([1, -1]);
  expect([...second.tokens.values()].map((token) => token.sign)).toEqual([-1, 1]);
  expect([...first.tokens.keys()]).toEqual([...second.tokens.keys()]);
});

it('retains quadratic option labels and budgets when preparing comparison analysis', () => {
  const question = {
    id: 'q1',
    type: 'quadratic',
    prompt: 'Priorities',
    options: ['Parks', 'Transit'],
    voiceCredits: 25,
  };
  const users = buildUsersFromCaches(
    [ADDRESS_A],
    [],
    [
      {
        11155420: {
          questions: { q1: question },
          questionResponses: { q1: { [ADDRESS_A]: { answer: { value: [3, -4] } } } },
        },
      },
    ],
    [],
  );
  expect(users[0].questions[0]).toMatchObject({ options: ['Parks', 'Transit'], voiceCredits: 25, answer: [3, -4] });
});

it('leaves cleared allocations out of the comparison and the surveys list', () => {
  const question = { id: 'q1', type: 'quadratic', prompt: 'Priorities', options: ['Parks', 'Transit'] };
  const cleared = (questionID: string, value: number[]) => ({ questionID, type: 'quadratic', answer: { value } });
  const users = buildUsersFromCaches(
    [ADDRESS_A, ADDRESS_B],
    [],
    [
      {
        11155420: {
          questions: { q1: question },
          questionResponses: { q1: { [ADDRESS_A]: { answer: { value: [0, 0] } } } },
        },
      },
    ],
    [
      {
        11155420: {
          surveys: { s1: { title: 'Survey A' } },
          surveyResponses: {
            s1: {
              // Clearing leaves every vote at 0, whether or not the question's details are at hand.
              [ADDRESS_A]: { responses: [cleared('q1', [0, 0]), cleared('q2', [0, 0, 0])] },
              [ADDRESS_B]: { responses: [cleared('q1', [2, -1])] },
            },
          },
        },
      },
    ],
  );
  expect(users[0]).toMatchObject({ questions: [], surveys: [] });
  expect(users[1].questions).toEqual([expect.objectContaining({ id: 'q1', answer: [2, -1] })]);
  expect(users[1].surveys).toEqual([{ id: 's1', title: 'Survey A' }]);
});

it('lists a survey only for an answer the comparison would show', () => {
  const question = {
    id: 'q1',
    type: 'quadratic',
    prompt: 'Priorities',
    options: ['Parks', 'Transit'],
    voiceCredits: 4,
  };
  const answer = (value: number[]) => ({ questionID: 'q1', type: 'quadratic', answer: { value } });
  const users = buildUsersFromCaches(
    [ADDRESS_A, ADDRESS_B],
    [],
    [{ 11155420: { questions: { q1: question }, questionResponses: {} } }],
    [
      {
        11155420: {
          surveys: { s1: { title: 'Survey A' } },
          surveyResponses: {
            // [3, 0] costs 9 of 4 credits, so the comparison leaves it out.
            s1: { [ADDRESS_A]: { responses: [answer([3, 0])] }, [ADDRESS_B]: { responses: [answer([2, 0])] } },
          },
        },
      },
    ],
  );
  expect(users[0]).toMatchObject({ questions: [], surveys: [] });
  expect(users[1]).toMatchObject({
    questions: [expect.objectContaining({ id: 'q1', answer: [2, 0] })],
    surveys: [{ id: 's1', title: 'Survey A' }],
  });
});

test('preserves generated axis endpoints without inventing missing labels', () => {
  const result = sanitizeCompass({
    axes: [
      { id: 'x', label: 'AI role', negativeLabel: ' Assist people ', positiveLabel: 'Delegate decisions' },
      { id: 'y', label: 'Participation' },
    ],
    points: [],
  });
  if (!result) throw new Error('Expected compass coordinates');
  expect(result.axes[0]).toEqual(
    expect.objectContaining({ negativeLabel: 'Assist people', positiveLabel: 'Delegate decisions' }),
  );
  expect(result.axes[1].negativeLabel).toBeUndefined();
});

describe('comparison across standalone and survey revisions', () => {
  const question = { id: 'q1', type: 'quadratic', prompt: 'Priorities', options: ['Parks', 'Transit'] };
  const cached = (value: number[], meta: object = {}) => ({
    11155420: {
      questions: { q1: question },
      questionResponses: { Q1: { [ADDRESS_A]: JSON.stringify({ answer: { value } }) } },
      questionResponsesMeta: { q1: { [ADDRESS_A]: meta } },
    },
  });
  const survey = (timestamp: number, key = 'questionID', value = [2, -1], meta: object = {}) => ({
    11155420: {
      surveys: { s1: { title: 'Survey A' } },
      surveyResponses: {
        s1: { [ADDRESS_A]: JSON.stringify({ timestamp, responses: [{ [key]: 'Q1', answer: { value } }] }) },
      },
      surveyResponsesMeta: { s1: { [ADDRESS_A]: meta } },
    },
  });

  it.each([9, 10])('keeps a standalone clear over an old or tied survey at %i', (timestamp) => {
    const direct = cached([0, 0], { ts: 10 });
    const [user] = buildUsersFromCaches([ADDRESS_A], [], [direct], [survey(timestamp)]);
    expect(user).toMatchObject({ questions: [], surveys: [] });
  });

  it.each(['questionID', 'questionId'])('accepts a survey alone with %s', (key) => {
    const [user] = buildUsersFromCaches([ADDRESS_A], [], [], [survey(1, key)]);
    expect(user.questions).toEqual([expect.objectContaining({ id: 'q1', answer: [2, -1] })]);
    expect(user.surveys).toEqual([{ id: 's1', title: 'Survey A' }]);
  });

  it('uses the later survey edit even with an older standalone answer and duplicate caches', () => {
    const [user] = buildUsersFromCaches(
      [ADDRESS_A],
      [],
      [cached([1, 0], { ts: 8 })],
      [survey(10, 'questionId'), survey(7, 'questionID', [1, 0])],
    );
    expect(user.questions).toEqual([expect.objectContaining({ id: 'q1', answer: [2, -1] })]);
  });

  it('orders legacy answer stamps against cache timestamps in seconds', () => {
    const direct = cached([0, 0], { ts: 1700000000 });
    const envelope = {
      responses: [{ questionId: 'q1', timeStamp: '2025-01-01T00:00:00Z', answer: { value: [2, -1] } }],
    };
    const later = { 11155420: { surveyResponses: { s1: { [ADDRESS_A]: envelope } } } };
    expect(buildUsersFromCaches([ADDRESS_A], [], [direct], [later])[0].questions).toEqual([
      expect.objectContaining({ id: 'q1', answer: [2, -1] }),
    ]);
  });

  it('orders same-block edits by transaction and log even when timestamps are tied', () => {
    const direct = cached([2, 0], { bn: 20, txi: 3, li: 1, ts: 10 });
    const cleared = survey(10, 'questionID', [0, 0], { blockNumber: 20, transactionIndex: 3, logIndex: 2 });
    expect(buildUsersFromCaches([ADDRESS_A], [], [direct], [cleared])[0]).toMatchObject({
      questions: [],
      surveys: [],
    });
  });

  it('keeps the latest worker revision by timestamp and storage ref regardless of cache order', () => {
    const cleared = cached([0, 0], { ts: 10, storageRefId: 'ref-b' });
    const old = cached([2, -1], { ts: 10, storageRefId: 'ref-a' });
    for (const caches of [
      [old, cleared],
      [cleared, old],
    ]) {
      expect(buildUsersFromCaches([ADDRESS_A], [], caches, [])[0].questions).toEqual([]);
    }
  });
});

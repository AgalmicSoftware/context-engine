import { resolveVoiceEndTime, voiceSetupClock, VOICE_END_TIME_TOOL } from './voiceSetupTime';

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const start = new Date(2026, 11, 15, 13, 0);
const end = new Date(2026, 11, 22, 13, 0);

describe('voice session end time', () => {
  it('gives the model the browser clock, zone, offset and tool routing', () => {
    const brief = voiceSetupClock(start);
    expect(brief).toContain('2026-12-15T13:00');
    expect(brief).toContain(zone);
    expect(brief).toMatch(/UTC[+-]\d{2}:\d{2}/);
    expect(brief).toContain('set_end_time');
    expect(brief).toContain('set_fields.sessionEndsAt');
    expect(VOICE_END_TIME_TOOL.name).toBe('set_end_time');
    expect(VOICE_END_TIME_TOOL.parameters.properties).toEqual({
      daysFromNow: expect.objectContaining({ type: 'integer', minimum: 1 }),
      localDateTime: expect.objectContaining({ type: 'string' }),
    });
  });

  it.each([{ daysFromNow: 7 }, { localDateTime: '2026-12-22T13:00' }])(
    'resolves a week or the requested local wall time using the browser zone',
    (input) => {
      const result = resolveVoiceEndTime(input, start);
      expect(result).toEqual({ ok: true, iso: end.toISOString(), local: expect.stringContaining('2026-12-22T13:00') });
      if (result.ok) expect(result.local).toContain(zone);
    },
  );

  it('reads the clock afresh for each relative tool call', () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(start);
      const first = resolveVoiceEndTime({ daysFromNow: 7 });
      jest.setSystemTime(new Date(2026, 11, 16, 13, 0));
      const second = resolveVoiceEndTime({ daysFromNow: 7 });
      expect(first).toMatchObject({ ok: true, iso: end.toISOString() });
      expect(second).toMatchObject({ ok: true, iso: new Date(2026, 11, 23, 13, 0).toISOString() });
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([
    {},
    { daysFromNow: 7, localDateTime: '2026-12-22T13:00' },
    { daysFromNow: 7, extra: true },
    { daysFromNow: 0 },
    { daysFromNow: -1 },
    { daysFromNow: 0.25 },
    { daysFromNow: '7' },
    { daysFromNow: Number.MAX_SAFE_INTEGER },
    { localDateTime: '' },
    { localDateTime: '2027-02-29T13:00' },
    { localDateTime: '2026-12-16T24:00' },
    { localDateTime: '2026-12-15T13:00' },
    { localDateTime: '2026-01-01T00:00' },
  ])('rejects an invalid or nonfuture request without proposing a time', (input) => {
    expect(resolveVoiceEndTime(input, start)).toEqual({ ok: false, error: expect.any(String) });
  });

  it.each(['2026-12-22T13:00-07:00', '2026-12-22T20:00Z'])(
    'routes offset-bearing input via the absolute field',
    (localDateTime) => {
      const got = resolveVoiceEndTime({ localDateTime }, start);
      expect(got).toEqual({ ok: false, error: expect.stringContaining('set_fields.sessionEndsAt') });
    },
  );

  if (zone === 'America/Edmonton') {
    it('keeps Mountain local time across both clock changes and changes UTC offsets', () => {
      const spring = resolveVoiceEndTime({ daysFromNow: 7 }, new Date('2026-03-01T13:00:00-07:00'));
      const fall = resolveVoiceEndTime({ daysFromNow: 7 }, new Date('2026-10-25T13:00:00-06:00'));
      expect(spring).toEqual({
        ok: true,
        iso: '2026-03-08T19:00:00.000Z',
        local: expect.stringContaining('UTC-06:00'),
      });
      expect(fall).toEqual({ ok: true, iso: '2026-11-01T20:00:00.000Z', local: expect.stringContaining('UTC-07:00') });
      expect(resolveVoiceEndTime({ localDateTime: '2026-12-22T13:00' }, start)).toMatchObject({
        iso: '2026-12-22T20:00:00.000Z',
      });
    });
    it('asks for another time in the spring gap or a specific offset in the autumn fold', () => {
      const before = new Date('2026-01-01T00:00:00Z');
      expect(resolveVoiceEndTime({ localDateTime: '2026-03-08T02:30' }, before)).toEqual({
        ok: false,
        error: expect.stringMatching(/does not exist|skipped/),
      });
      expect(resolveVoiceEndTime({ localDateTime: '2026-11-01T01:30' }, before)).toEqual({
        ok: false,
        error: expect.stringMatching(/twice|ambiguous/),
      });
      expect(resolveVoiceEndTime({ daysFromNow: 7 }, new Date('2026-03-01T02:30:00-07:00')).ok).toBe(false);
    });
  }
  if (zone === 'UTC') {
    it('accepts the same spring and autumn wall times in UTC', () => {
      for (const localDateTime of ['2026-03-08T02:30', '2026-11-01T01:30']) {
        expect(resolveVoiceEndTime({ localDateTime }, new Date('2026-01-01T00:00:00Z'))).toEqual({
          ok: true,
          iso: localDateTime + ':00.000Z',
          local: expect.stringContaining('UTC+00:00'),
        });
      }
    });
  }
});

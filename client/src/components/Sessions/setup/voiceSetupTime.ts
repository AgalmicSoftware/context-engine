// i18n-ignore-file: instructions and tool results for the voice model, which stay English
import type { DirectVoiceTool } from '../../../utilities/audio/openAiDirectVoice';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const pad = (n: number) => String(n).padStart(2, '0');
const wallTime = (d: Date) =>
  `${String(d.getFullYear()).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const localClock = (date: Date) => {
  const offset = -date.getTimezoneOffset();
  const minutes = Math.abs(offset);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return `${wallTime(date)} UTC${offset < 0 ? '-' : '+'}${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)} (${zone})`;
};

const RULE =
  'Use set_end_time for relative calendar days or a date and time in the browser’s zone. For a different stated zone ask for an explicit UTC offset before setting it. Use set_fields.sessionEndsAt for an explicit offset-bearing timestamp or an empty string to clear the end time.';

export const voiceSetupClock = (now = new Date()): string => `Current browser-local clock: ${localClock(now)}. ${RULE}`;

export const VOICE_END_TIME_TOOL: DirectVoiceTool = {
  name: 'set_end_time',
  description: `Set a future session end time. Give exactly one field. For one week from now use daysFromNow 7; the browser keeps the local time across clock changes. If a clock change skips or repeats that time, ask the person to clarify. ${RULE}`,
  parameters: {
    type: 'object',
    properties: {
      daysFromNow: {
        type: 'integer',
        minimum: 1,
        description: 'Positive whole calendar days from the current browser time.',
      },
      localDateTime: { type: 'string', description: 'Browser-local YYYY-MM-DDTHH:mm, without an offset.' },
    },
    additionalProperties: false,
  },
};

type EndTime = { ok: true; iso: string; local: string } | { ok: false; error: string };

export function resolveVoiceEndTime(input: Record<string, unknown>, now = new Date()): EndTime {
  const keys = Object.keys(input);
  if (keys.length !== 1 || !['daysFromNow', 'localDateTime'].includes(keys[0])) {
    return { ok: false, error: 'Give exactly one of daysFromNow and localDateTime.' };
  }
  let local = input.localDateTime;
  if (keys[0] === 'daysFromNow') {
    const days = input.daysFromNow;
    if (typeof days !== 'number' || !Number.isSafeInteger(days) || days <= 0) {
      return { ok: false, error: 'Give a positive whole number of calendar days.' };
    }
    // Advance the calendar separately from the zone so we can detect a missing or repeated target hour.
    const calendar = new Date(now.getTime() - now.getTimezoneOffset() * MINUTE);
    calendar.setUTCDate(calendar.getUTCDate() + days);
    if (!Number.isFinite(calendar.getTime()) || calendar.getUTCFullYear() > 9999) {
      return { ok: false, error: 'That number of days is beyond the supported calendar.' };
    }
    local = calendar.toISOString().slice(0, 16);
  }
  if (typeof local !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) {
    return {
      ok: false,
      error:
        'Give localDateTime as YYYY-MM-DDTHH:mm in the browser zone. For an explicit offset use set_fields.sessionEndsAt.',
    };
  }
  const first = new Date(local);
  if (!Number.isFinite(first.getTime()) || wallTime(first) !== local) {
    return { ok: false, error: 'That local date or time does not exist. Ask for a valid local time.' };
  }
  // Date chooses the earlier instant in a repeated hour. Try the zone's offset after the transition
  // and verify the wall time, including in zones that change by a fraction of an hour.
  const laterOffset = new Date(first.getTime() + 2 * DAY).getTimezoneOffset();
  const difference = laterOffset - first.getTimezoneOffset();
  if (difference > 0 && wallTime(new Date(first.getTime() + difference * MINUTE)) === local) {
    return {
      ok: false,
      error: 'This local time occurs twice. Ask which UTC offset the person means, then use set_fields.sessionEndsAt.',
    };
  }
  if (first.getTime() <= now.getTime()) return { ok: false, error: 'Ask for an end time in the future.' };
  return { ok: true, iso: first.toISOString(), local: localClock(first) };
}

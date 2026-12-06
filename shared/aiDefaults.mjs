// Shared defaults for text tasks; voice and transcription use their own model settings.
// The fast model is also the Worker's fallback for a session that stores no models.
export const DEFAULT_AI_MODEL = 'gpt-6.1-terra';
export const DEFAULT_AI_MODELS = Object.freeze({ fast: DEFAULT_AI_MODEL, thinking: 'gpt-6.1-sol' });
// The Claude model for an Anthropic request that names none.
export const DEFAULT_ANTHROPIC_MODEL = 'claude-opus-5-5';
// The transcription model new sessions store. A session that stores none has
// always asked for whisper-1, and Session Workers allow only that name for it.
export const DEFAULT_TRANSCRIPTION_MODEL = 'gpt-transcribe';
export const TRANSCRIPTION_FALLBACK_MODEL = 'whisper-1';
// OpenAI shuts these down on 2027-02-26 (the March 2025 snapshot on 2027-01-20)
// and names gpt-transcribe as their replacement. Sessions keep the name they
// store and browsers keep sending it, so Workers of every version allow the
// request; the Worker sends OpenAI the replacement.
const RETIRED_OPENAI_TRANSCRIPTION_MODELS = new Set([
  'whisper-1',
  'gpt-4o-transcribe',
  'gpt-4o-mini-transcribe',
  'gpt-4o-mini-transcribe-2025-03-20',
  'gpt-4o-mini-transcribe-2025-12-15',
]);
export const currentOpenAiTranscriptionModel = (model) =>
  RETIRED_OPENAI_TRANSCRIPTION_MODELS.has(String(model ?? '').trim().toLowerCase()) ? DEFAULT_TRANSCRIPTION_MODEL : model;
// The only OpenAI model that labels speakers, for group recordings. OpenAI shuts
// it down on 2027-02-26 and names no replacement that labels speakers, so it is
// not mapped: once it is refused, a group recording is transcribed without labels.
export const GROUP_TRANSCRIPTION_MODEL = 'gpt-4o-transcribe-diarize';

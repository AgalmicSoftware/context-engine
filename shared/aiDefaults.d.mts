export const DEFAULT_AI_MODEL: 'gpt-6.1-terra';
export const DEFAULT_AI_MODELS: Readonly<{ fast: typeof DEFAULT_AI_MODEL; thinking: 'gpt-6.1-sol' }>;
export const DEFAULT_ANTHROPIC_MODEL: 'claude-opus-5-5';
export const DEFAULT_TRANSCRIPTION_MODEL: 'gpt-transcribe';
export const TRANSCRIPTION_FALLBACK_MODEL: 'whisper-1';
export const GROUP_TRANSCRIPTION_MODEL: 'gpt-4o-transcribe-diarize';
export function currentOpenAiTranscriptionModel<T>(model: T): T | typeof DEFAULT_TRANSCRIPTION_MODEL;

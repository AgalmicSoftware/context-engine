export const MANUAL_INPUT_FEATURE: 'manual_input_v1';
export const MANUAL_INPUT_FIELD: 'manualInputEnabled';
export function manualInputOn(config: unknown): boolean;
export const MANUAL_INPUT_GRANT_PATH: '/manual-input/grant';
export const MANUAL_INPUT_GRANT_HEADER: 'X-CE-Manual-Input';
export const MANUAL_INPUT_GRANT_TTL_SECONDS: number;
export const MANUAL_INPUT_SOURCE_MAX: number;
export function readManualInputSource(value: unknown): string;
export function readManualInputMark(participant: unknown): { marked: boolean; source: string };

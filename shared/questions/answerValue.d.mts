import type { RatingScale } from './ratingScale.mjs';
export const QUESTION_TYPES: readonly string[];
export const BINARY_ANSWERS: readonly string[];
export function isClearedQuadraticAnswer(question: object, value: unknown): boolean;
export function ratingScaleFor(question?: object): RatingScale & { step: number };
export function optionsOf(question: { options?: unknown }): string[];
export function selectionLimit(question?: object): number | null;
export function isSingleSelect(question: object): boolean;
export function normalizeAnswerValue(question: object, value: unknown, options?: { maxFreeformLength?: number }):
  { ok: true; value: string | number | string[] | number[] } | { ok: false; error: string };

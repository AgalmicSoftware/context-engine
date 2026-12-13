type Payload = Record<string, unknown>;
export function mergeSurveySnapshot(
  stored: unknown,
  submitted: Payload,
  changed: Payload[],
  messages?: Record<'incomplete' | 'invalid' | 'duplicate' | 'missing', string>,
): Payload & { responses: Payload[] };
export function recoverTerminalSnapshot(
  stored: unknown,
  changed: Payload[],
  readers: { readSurvey(): Promise<unknown>; readAnswer(id: string): Promise<unknown> },
): Promise<unknown>;

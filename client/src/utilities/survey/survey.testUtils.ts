export type CacheFixtureStep = PropertyKey | readonly [key: PropertyKey, optional: true];

// Cached JSON is unknown. Preserve which original property reads short-circuit
// on nullish values so absence assertions still exercise the same cache paths.
export const readCacheFixture = (value: unknown, steps: readonly CacheFixtureStep[]): unknown => {
  let current = value;
  for (const step of steps) {
    const [key, optional] = typeof step === 'object' ? step : [step, false];
    if (current == null) {
      if (optional) return undefined;
      throw new TypeError('Expected a populated cache fixture path');
    }
    current = Reflect.get(Object(current), key);
  }
  return current;
};

export const cacheFixtureObject = (value: unknown): Record<PropertyKey, unknown> => {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) {
    throw new TypeError('Expected a cache fixture object');
  }
  return value as Record<PropertyKey, unknown>;
};

export const cacheFixtureArray = (value: unknown): unknown[] => {
  if (!Array.isArray(value)) throw new TypeError('Expected a cache fixture array');
  return value;
};

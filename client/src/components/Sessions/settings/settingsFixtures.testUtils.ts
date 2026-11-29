// Object spread boxes primitives and treats nullish values as empty sources.
export const spreadFixture = (value: unknown): Record<PropertyKey, unknown> => Object(value);

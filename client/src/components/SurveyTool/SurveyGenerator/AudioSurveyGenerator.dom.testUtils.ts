export const htmlFixture = (value: Element | null | undefined): HTMLElement => {
  if (!(value instanceof HTMLElement)) throw new TypeError('Expected an HTML element fixture');
  return value;
};

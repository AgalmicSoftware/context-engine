const PopperContent = require('reactstrap/lib/PopperContent').default;

type PopperContentDefaults = {
  defaultProps?: {
    transition?: {
      timeout?: number;
    };
  };
};

describe('reactstrap tooltip defaults', () => {
  it('keeps PopperContent transition timeout defined for default tooltips', () => {
    const transition = (PopperContent as PopperContentDefaults)?.defaultProps?.transition;

    expect(transition).toEqual(
      expect.objectContaining({
        timeout: expect.any(Number),
      }),
    );
    if (!transition) throw new Error('Expected tooltip transition defaults');
    expect(transition.timeout).toBeGreaterThan(0);
  });
});

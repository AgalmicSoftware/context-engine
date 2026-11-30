export const mockWithArgs =
  <Args extends unknown[]>() =>
  <Result>(implementation: (...args: Args) => Result): jest.MockedFunction<(...args: Args) => Result> =>
    jest.fn<Result, Args>(implementation);

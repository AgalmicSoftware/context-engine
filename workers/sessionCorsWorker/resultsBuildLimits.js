// Results views an admin builds with AI from the responses stored at that
// moment. Each kind reads every stored response, keeps its builds in the
// session's coordinator (resultsBuildStore.js), and is read under the rule AI
// Views follow.
export const RESULTS_BUILD_LIMITS = Object.freeze({
  buildMs: 4 * 60 * 1000,
  callMs: 2 * 60 * 1000,
  // A call is not started with less time than this left.
  minCallMs: 20 * 1000,
  contextChars: 6000,
});

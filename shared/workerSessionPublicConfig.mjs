export const PUBLIC_WORKER_CONFIG_FIELDS = Object.freeze([
  'slug',
  'authzEpoch',
  'sessionId',
  'sessionIdHex',
  'configRevision',
  'sessionName',
  'sessionInfo',
  'appearance',
  'sessionContext',
  'sessionHeaderImg',
  'sessionEndsAt',
  'interviewModeEnabled',
  'analysisCardEnabled',
  'pileAutoAdvanceEnabled',
  'feedbackEnabled',
  'namesEnabled',
  'namesPublic',
  'contextCardsEnabled',
  'agentParticipationEnabled',
  'agentSignInLinksEnabled',
  'manualInputEnabled',
  'googleSignInEnabled',
  'answersPull',
  'interviewMode',
  'defaultTags',
  'defaultGroupTags',
  'defaultSbtTags',
  'questionsGenPrompt',
  'agentInstructions',
  'sessionDirectory',
  'defaultFilterState',
  'defaultFeaturedSBTs',
  'autoFeatureSBTsBySessionSlug',
  'HIGHLIGHTED_QUESTION_IDS',
  'BLOCKED_QUESTION_IDS',
  'HIGHLIGHTED_SURVEY_IDS',
  'BLOCKED_SURVEY_IDS',
  'ignored_SBTs_LIST',
  'featured_SBTs_LIST',
  'adminAddress',
  'adminAddresses',
  'resultsAdminAddresses',
  'corsWorkerUrl',
  'allowOrigins',
  'sessionModeProfile',
  'responseFieldEncryption',
  'agentSessionWrapped',
  'agentHttp',
  'resultsExposure',
  'workerAuthority',
  'groupCreationPolicy',
  'groupMemberCeiling',
  'contextAdditionPolicy',
  'sessionAgent',
  'groupAgents',
  'linkedWorkerGroups',
  'storageProfile',
  'answerStore',
  'questionIds',
  'ai',
  'limits',
  'scopes',
  'blockLimits',
  'contracts',
  'registryChainId',
  'networkChainId',
  'embeddedDeployHelperEnabled',
  'resultsAnalysis',
]);

// The non-secret parts of `ai` the public config shows; the rest of `ai`
// (provider endpoints and custom functions, for example) stays hidden.
export const PUBLIC_WORKER_AI_FIELDS = Object.freeze(['models', 'reasoningEffort', 'taskReasoningEffort']);

// Set by the Worker on every public config read (never stored): its
// set-config merges `ai` one level deep, so an editor that sees only the
// public parts of `ai` can save them without dropping the rest.
export const SET_CONFIG_MERGES_AI_FIELD = 'setConfigMergesAi';

// Set the same way: this Worker builds debate atlases and accepts
// resultsAdminAddresses, which older Workers refuse.
export const DEBATE_ATLAS_FIELD = 'debateAtlas';

// Set the same way: this Worker builds risk matrices.
export const RISK_MATRIX_FIELD = 'riskMatrix';

// Set the same way: this Worker shows every answer to signed-in members under
// the session_member_full results visibility, which older Workers refuse.
export const MEMBER_RESULTS_FIELD = 'memberResults';

// Set the same way: this Worker answers the Session Agent and accepts its
// `sessionAgent` setting, which older Workers refuse.
export const SESSION_AGENT_READY_FIELD = 'sessionAgentReady';

// Set the same way: this Worker takes one-use codes and group passwords for
// group joins and honours groupMemberCeiling, which older Workers refuse.
export const GROUP_JOIN_CHOICES_FIELD = 'groupJoinChoices';

// Set the same way: this Worker's atlas builds may give each topic question
// an AI summary and categories (`analysis`). The site draws one wherever a
// build holds it; this only says new builds may.
export const DEBATE_ATLAS_QUESTION_ANALYSIS_FIELD = 'debateAtlasQuestionAnalysis';

// Set the same way: this Worker keeps several admins per group and lets each
// run that group, which older Workers refuse.
export const GROUP_ADMINS_FIELD = 'groupAdmins';

// Set the same way: this Worker applies no member ceiling to a session that
// sets none and takes 0 to clear one. Older Workers apply 1,000 and refuse 0.
export const GROUP_CEILING_OPTIONAL_FIELD = 'groupCeilingOptional';

// Set the same way: this Worker answers a group's own agent, keeps its setting
// in the group's record and accepts the session's `groupAgents` setting, which
// older Workers refuse.
export const GROUP_AGENTS_READY_FIELD = 'groupAgentsReady';

// Every "this Worker supports X" field above, in one list: the Worker sets
// each on every public config read, and Create's readback check skips them.
export const WORKER_SUPPORT_FIELDS = Object.freeze([
  SET_CONFIG_MERGES_AI_FIELD,
  DEBATE_ATLAS_FIELD,
  RISK_MATRIX_FIELD,
  MEMBER_RESULTS_FIELD,
  SESSION_AGENT_READY_FIELD,
  GROUP_JOIN_CHOICES_FIELD,
  DEBATE_ATLAS_QUESTION_ANALYSIS_FIELD,
  GROUP_ADMINS_FIELD,
  GROUP_CEILING_OPTIONAL_FIELD,
  GROUP_AGENTS_READY_FIELD,
]);

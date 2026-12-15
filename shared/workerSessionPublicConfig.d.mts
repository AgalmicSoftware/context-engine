export const PUBLIC_WORKER_CONFIG_FIELDS: readonly string[];
/** The parts of `ai` the public config shows. */
export const PUBLIC_WORKER_AI_FIELDS: readonly string[];
/** The public config field a Worker sets when its set-config merges `ai`. */
export const SET_CONFIG_MERGES_AI_FIELD: 'setConfigMergesAi';
/** The public config field a Worker sets when it builds debate atlases and accepts results admins. */
export const DEBATE_ATLAS_FIELD: 'debateAtlas';
/** The public config field a Worker sets when it builds risk matrices. */
export const RISK_MATRIX_FIELD: 'riskMatrix';
/** The public config field a Worker sets when it shows every answer to signed-in members. */
export const MEMBER_RESULTS_FIELD: 'memberResults';
/** The public config field a Worker sets when it answers the Session Agent and accepts its setting. */
export const SESSION_AGENT_READY_FIELD: 'sessionAgentReady';
/** The public config field a Worker sets when it takes group codes and passwords and honours groupMemberCeiling. */
export const GROUP_JOIN_CHOICES_FIELD: 'groupJoinChoices';
/** The public config field a Worker sets when its atlas builds may summarise each topic question. */
export const DEBATE_ATLAS_QUESTION_ANALYSIS_FIELD: 'debateAtlasQuestionAnalysis';
/** The public config field a Worker sets when it keeps several admins per group and lets each run that group. */
export const GROUP_ADMINS_FIELD: 'groupAdmins';
/** The public config field a Worker sets when a session without a member ceiling has none, and 0 clears one. */
export const GROUP_CEILING_OPTIONAL_FIELD: 'groupCeilingOptional';
/** The public config field a Worker sets when it answers a group's own agent and accepts the `groupAgents` setting. */
export const GROUP_AGENTS_READY_FIELD: 'groupAgentsReady';
/** Every "this Worker supports X" field: set on each public config read. */
export const WORKER_SUPPORT_FIELDS: readonly string[];

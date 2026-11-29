import type { Contract, Signer } from 'ethers';
import type { SurveyEventReadDeps, SurveyPayloadReadDeps, SurveyWriteDeps } from './contractScripts.types.js';
import type { createContractScriptsSurveyEventReadMethods } from './contractScripts.surveyEventReadMethods.js';
import type { createContractScriptsSurveyPayloadReadMethods } from './contractScripts.surveyPayloadReadMethods.js';
import type { createContractScriptsSurveyWriteMethods } from './contractScripts.surveyWriteMethods.js';

export type ContractScriptsRuntimeDeps = SurveyEventReadDeps &
  SurveyPayloadReadDeps &
  SurveyWriteDeps<Contract, Signer>;
export type ContractScriptsMethodMap = ReturnType<typeof createContractScriptsSurveyEventReadMethods> &
  ReturnType<typeof createContractScriptsSurveyPayloadReadMethods> &
  ReturnType<typeof createContractScriptsSurveyWriteMethods>;

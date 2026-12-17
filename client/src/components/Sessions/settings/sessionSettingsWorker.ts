/** @file sessionSettingsWorker.ts: what a session's Worker supports, read once for the Settings and About pages. */
import { useEffect, useState } from 'react';

import { workerOffersGroupJoinChoices } from '@ce-shared/workerGroupJoin.mjs';
import {
  readWorkerCountsAiLimit,
  readWorkerHasAgentSignIn,
  readWorkerHasAnalysisCard,
  readWorkerHasGoogleSignInSwitch,
  readWorkerKeepsContextCards,
  readWorkerKeepsDraftText,
  readWorkerReadsSessionLinks,
  readWorkerReleaseLabel,
  readWorkerKeepsOpenRouterZdr,
  readWorkerRunsWorkersAi,
  readWorkerSessionAgentOptions,
  readWorkerShowsPublicNames,
  readWorkerTakesDataNote,
  readWorkerTakesGroupAccess,
  readWorkerTakesFeedback,
  readWorkerTakesGptLive11,
  readWorkerTakesManualInput,
  readWorkerTakesQuestionOrder,
  readWorkerTakesResearchSwitch,
  readWorkerTakesVoiceContext,
} from '../../../domains/worker/workerRelease';
import { googleClientId } from '../../../utilities/session/googleSignIn';
import { sessionLinksReadChars } from '../setup/SetupContentSections';
import { readRegistryFacts } from './sessionSettingsChain';
import { workerAnswersSessionAgent, workerShowsMemberResults } from './sessionSettingsEdits';

/**
 * What the session's Worker takes. An older Worker refuses a setting it doesn't know, often with the whole save, so
 * a setting it doesn't take isn't offered. Each is unknown (false, or null where noted) until the Worker answers.
 */
export type SessionSettingsWorker = {
  /** Its release; Workers before 0.9.3 don't say. */
  release: string;
  /** Whether it keeps AI draft text for admins; null while unknown, which leaves the setting as it is. */
  keepsDraftText: boolean | null;
  takesGroupAccess: boolean;
  /** Whether it takes feedback about the app; an older one shows no Feedback section here or button on the session page. */
  takesFeedback: boolean;
  /** Whether it has the agent access switch. */
  hasAgentSwitch: boolean;
  /** Whether it takes answers admins enter from elsewhere. */
  takesManualInput: boolean;
  /** Whether it keeps the choice to leave out Google sign-in; an older one would refuse the setting. */
  hasGoogleSwitch: boolean;
  /** Whether it keeps context cards. */
  keepsCards: boolean;
  /** Whether it can show names to people signed out. */
  showsPublicNames: boolean;
  /** Whether it reads the session's context links for its AI by itself; an older one reads only what is added. */
  readsLinks: boolean;
  /** Whether it counts a separate AI daily limit; an older one would store the field and ignore it. */
  countsAiLimit: boolean;
  /** Whether it runs Workers AI. */
  runsWorkersAi: boolean;
  /** Whether it keeps OpenRouter to zero-data-retention providers; null while unknown. */
  keepsOpenRouterZdr: boolean | null;
  /** Whether it has the analysis card. */
  hasAnalysisCard: boolean;
  /** Whether it accepts the note on where research data goes. On-chain sessions save to the registry, which takes it. */
  takesDataNote: boolean;
  /** Whether it takes the voice interview's context setting; null while unknown. */
  takesVoiceContext: boolean | null;
  /** Whether it takes the interview's question order setting; null while unknown. */
  takesQuestionOrder: boolean | null;
  takesResearchSwitch: boolean | null;
  /** Whether it takes gpt-live-1.1 for interviews; null while unknown. */
  takesGptLive11: boolean | null;
  /** Which Session Agent options it accepts. */
  agentOptions: { recordChats: boolean; anyoneCanAsk: boolean; answeredOnly: boolean };
};

const UNKNOWN: SessionSettingsWorker = {
  release: '',
  takesGroupAccess: false,
  keepsDraftText: null,
  takesFeedback: false,
  hasAgentSwitch: false,
  takesManualInput: false,
  hasGoogleSwitch: false,
  keepsCards: false,
  showsPublicNames: false,
  readsLinks: false,
  countsAiLimit: false,
  runsWorkersAi: false,
  keepsOpenRouterZdr: null,
  hasAnalysisCard: false,
  takesDataNote: false,
  takesVoiceContext: null,
  takesQuestionOrder: null,
  takesResearchSwitch: null,
  takesGptLive11: null,
  agentOptions: { recordChats: false, anyoneCanAsk: false, answeredOnly: false },
};

type WorkerRead<Value> = (workerOrigin: string, sessionSlug: string, fetchImpl?: typeof fetch) => Promise<Value>;

/** Reads what the session's Worker takes; an answer that arrives after the page moved to another Worker is dropped. */
export const useSessionSettingsWorker = (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): SessionSettingsWorker => {
  const [worker, setWorker] = useState(UNKNOWN);
  useEffect(() => {
    let stale = false;
    setWorker(UNKNOWN);
    const read = <Key extends keyof SessionSettingsWorker>(key: Key, reader: WorkerRead<SessionSettingsWorker[Key]>) =>
      void reader(workerOrigin, sessionSlug, fetchImpl).then((value) => {
        if (!stale) setWorker((prev) => ({ ...prev, [key]: value }));
      });
    read('release', readWorkerReleaseLabel);
    read('takesGroupAccess', readWorkerTakesGroupAccess);
    read('keepsDraftText', readWorkerKeepsDraftText);
    read('takesFeedback', readWorkerTakesFeedback);
    read('keepsCards', readWorkerKeepsContextCards);
    read('showsPublicNames', readWorkerShowsPublicNames);
    read('readsLinks', readWorkerReadsSessionLinks);
    read('hasAgentSwitch', readWorkerHasAgentSignIn);
    read('takesManualInput', readWorkerTakesManualInput);
    read('hasGoogleSwitch', readWorkerHasGoogleSignInSwitch);
    read('countsAiLimit', readWorkerCountsAiLimit);
    read('runsWorkersAi', readWorkerRunsWorkersAi);
    read('keepsOpenRouterZdr', readWorkerKeepsOpenRouterZdr);
    read('hasAnalysisCard', readWorkerHasAnalysisCard);
    read('takesDataNote', readWorkerTakesDataNote);
    read('takesVoiceContext', readWorkerTakesVoiceContext);
    read('takesQuestionOrder', readWorkerTakesQuestionOrder);
    read('takesResearchSwitch', readWorkerTakesResearchSwitch);
    read('takesGptLive11', readWorkerTakesGptLive11);
    read('agentOptions', readWorkerSessionAgentOptions);
    return () => {
      stale = true;
    };
  }, [fetchImpl, sessionSlug, workerOrigin]);
  return worker;
};

/** What the settings sections are told of the session and its Worker: the same for the editor and the About page. */
export const settingsSectionSupport = ({
  saved,
  worker,
  onChain,
  workerOrigin,
}: {
  saved: Record<string, unknown> | null;
  worker: SessionSettingsWorker;
  onChain: boolean;
  workerOrigin: string;
}) => {
  const registryChainId = readRegistryFacts(saved).registryChainId || null;
  // An on-chain session also sends its settings to its Worker, if it has one, which must take the key.
  const registryOnly = onChain && !workerOrigin;
  return {
    context: {
      linksReadChars: worker.readsLinks && !onChain ? sessionLinksReadChars(saved) : 0,
      linkReadingSettingSeen: !!saved && Object.hasOwn(saved, 'sessionLinkReading'),
    },
    groups: { workerHosted: !onChain, groupCeilingSupported: workerOffersGroupJoinChoices(saved) },
    participation: {
      workerHosted: !onChain,
      draftTextSupported: worker.keepsDraftText !== false,
      dataNoteSupported: onChain || worker.takesDataNote,
      voiceContextSupported: registryOnly ? true : worker.takesVoiceContext,
      questionOrderSupported: registryOnly ? true : worker.takesQuestionOrder,
      researchSupported: registryOnly ? true : worker.takesResearchSwitch,
      gptLive11Supported: onChain ? null : worker.takesGptLive11,
    },
    access: { googleSignInSupported: !onChain && worker.hasGoogleSwitch && !!googleClientId() },
    results: { registryChainId, memberResultsSupported: workerShowsMemberResults(saved) },
    policy: { registryChainId },
    ai: {
      dailyLimit: !onChain && worker.countsAiLimit,
      workersAi: !onChain && worker.runsWorkersAi,
      // An on-chain session's requests go from the browser, so no Worker stands between it and OpenRouter.
      openRouter: onChain ? true : worker.keepsOpenRouterZdr,
    },
    agents: { agentSwitch: !onChain && worker.hasAgentSwitch, manualInput: !onChain && worker.takesManualInput },
    // The fields only a Worker-hosted session has, where its Worker takes them.
    namesPublic: !onChain && worker.showsPublicNames,
    analysisCard: !onChain && worker.hasAnalysisCard,
    sessionAgent: !onChain && workerAnswersSessionAgent(saved),
  };
};

import type React from 'react';
import type OnePageSession from './OnePageSession';
import type { SessionModeProfile } from '../../utilities/session/sessionModeProfile';
type Mutable<T> = { -readonly [Key in keyof T]: T[Key] };
export type OnePageFixture = Omit<OnePageSession, 'props' | 'state'> & {
  props: Mutable<OnePageSession['props']>;
  state: Mutable<OnePageSession['state']>;
};
export const onePageFixture = (value: OnePageSession): OnePageFixture => value;
export const sessionConfigFixture = <
  Config extends Record<string, unknown> & { sessionModeProfile?: SessionModeProfile },
>(
  config: Config,
): Config & { sessionModeProfile?: SessionModeProfile } => config;
export type MockChildProps = {
  mockSurveyPage: React.ComponentProps<typeof import('../SurveyTool/SurveyPage').default> & {
    onPileSubmitRailVisibilityChange?: OnePageSession['handlePileSubmitRailVisibilityChange'];
  };
  mockPolisReport: React.ComponentProps<typeof import('../PolisReport/PolisReport').default> & {
    onRetryLoad?: () => unknown;
    onAnswersRetryShown?: React.Dispatch<React.SetStateAction<boolean>>;
  };
  mockSBTsPage: React.ComponentProps<typeof import('../SBTs/SBTsPage').default>;
  mockDebateMap: React.ComponentProps<typeof import('../DebateMap/DebateMap').default>;
  mockWorkerSessionGroupsPanel: React.ComponentProps<typeof import('./WorkerSessionGroupsPanel').default>;
  mockTopicCircles: React.ComponentProps<typeof import('../DebateMap/DebateMap').AtlasView>;
  mockRiskMatrix: React.ComponentProps<typeof import('../MainContent/RiskMatrix').default>;
  mockDemoAnalysisWorkspace: React.ComponentProps<
    typeof import('../DemoViews/DemoAnalysis/DemoAnalysisWorkspace').default
  >;
  mockCorpusViewer: React.ComponentProps<typeof import('../DemoViews/CorpusViewer').default>;
};
export type MockRecord<Call extends (...args: never[]) => unknown> = jest.MockedFunction<
  (...args: Parameters<Call>) => ReturnType<Call>
>;
export type MockPartial<T> = T extends (...args: infer Args) => infer Result
  ? (...args: Args) => Result | void
  : T extends readonly (infer Entry)[]
    ? MockPartial<Entry>[]
    : T extends object
      ? { [Key in keyof T]?: MockPartial<T[Key]> }
      : T;
export type MockResultsBuild = MockPartial<
  ReturnType<typeof import('../ResultsBuilds/useSessionResultsBuild').useSessionResultsBuild>
>;

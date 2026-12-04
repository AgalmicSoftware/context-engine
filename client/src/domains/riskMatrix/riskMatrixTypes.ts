import type { ResultsBuildSummary } from '../resultsBuilds/resultsBuildWorkerClient';

// A build as the Session Worker stores it (workers/sessionCorsWorker/riskMatrixBuild.js).
export type RiskMatrixArea = { name: string; subareas: string[] };
// What one subarea means for another, in another area or the same one: `cell` is
// "From area.From subarea.To area.To subarea".
export type RiskMatrixNote = {
  cell: string;
  valence: 'opportunity' | 'risk';
  intensity: number;
  comment: string;
  participantCount: number;
  questionIds: string[];
};
export type RiskMatrixBuild = ResultsBuildSummary & { areas: RiskMatrixArea[]; notes: RiskMatrixNote[] };

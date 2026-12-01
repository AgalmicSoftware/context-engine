import React, { useMemo } from 'react';

import RiskMatrix from '../MainContent/RiskMatrix';
import ResultsBuildPanel from './ResultsBuildPanel';
import type { DebateAtlasBuild } from '../../domains/debateAtlas/debateAtlasTypes';
import type { ResultsBuildSummary } from '../../domains/resultsBuilds/resultsBuildWorkerClient';
import { listAtlasTopics } from '../../domains/riskMatrix/riskMatrixAtlasTopic';
import type { RiskMatrixBuild } from '../../domains/riskMatrix/riskMatrixTypes';
import { tr } from '../../utilities/i18n/translate';

type Props = {
  build: RiskMatrixBuild;
  builds: ResultsBuildSummary[];
  onSelectBuild: (id: string) => void;
  /** The session's built atlas, when it has one: a note links to the topic holding its questions. */
  atlas?: DebateAtlasBuild | null;
  onOpenAtlasTopic?: ((nodeId: string) => void) | null;
};

// A built risk matrix replaces the demo's: read-only, with the
// areas the AI named and its notes on where their sub-sections meet.
export default function SessionRiskMatrixView({
  build,
  builds,
  onSelectBuild,
  atlas = null,
  onOpenAtlasTopic = null,
}: Props) {
  const categories = useMemo(
    () => build.areas.map(({ name, subareas }) => ({ name, subcategories: subareas })),
    [build.areas],
  );
  const atlasTopics = useMemo(
    () => (atlas && onOpenAtlasTopic ? listAtlasTopics(atlas) : null),
    [atlas, onOpenAtlasTopic],
  );

  return (
    <ResultsBuildPanel
      kind="risk-matrix"
      label={tr('Risk matrix')}
      build={build}
      builds={builds}
      onSelectBuild={onSelectBuild}
      help={tr(
        "The session's AI built this from the responses at that moment. Each note is an opportunity or a risk that a sub-section of one area, the column, holds for a sub-section of another area or the same one, the row, at an intensity from 1 to 10; a cell adds its opportunities and subtracts its risks. Open a cell for its notes.",
      )}
    >
      <RiskMatrix
        key={build.id}
        categories={categories}
        initialComments={build.notes}
        commentEyebrow={tr('AI note')}
        atlasTopics={atlasTopics}
        onOpenAtlasNode={atlasTopics ? onOpenAtlasTopic : null}
        readOnly
        embedded
      />
    </ResultsBuildPanel>
  );
}

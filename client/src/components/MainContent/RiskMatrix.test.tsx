import fs from 'fs';
import path from 'path';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import RiskMatrix, { type RiskMatrixRestoreState } from './RiskMatrix';
import debateMapDemoData from '../../variables/demo/debate_map_demo_data.json';
import { riskMatrixAtlasScenarioSamples } from '../../variables/demo/riskMatrixAtlasScenarioData';

const mutableEnv = process.env as Record<string, string | undefined>;
const originalPublicUrl = process.env.PUBLIC_URL;

const collectAtlasNodeIds = (nodes: any[] = []): Set<string> => {
  const ids = new Set<string>();

  const visit = (node: any) => {
    const nodeId = String(node?.id || '').trim();
    if (nodeId) ids.add(nodeId);
    if (Array.isArray(node?.children)) {
      node.children.forEach(visit);
    }
  };

  nodes.forEach(visit);
  return ids;
};

describe('RiskMatrix', () => {
  afterEach(() => {
    if (originalPublicUrl === undefined) delete mutableEnv.PUBLIC_URL;
    else mutableEnv.PUBLIC_URL = originalPublicUrl;
  });

  it('adds the embedded wrapper modifier only when embedded mode is enabled', () => {
    const { container, rerender } = render(<RiskMatrix />);

    expect(container.firstChild).toHaveClass('container');
    expect(container.firstChild).not.toHaveClass('embedded');

    rerender(<RiskMatrix embedded={true} />);

    expect(container.firstChild).toHaveClass('container');
    expect(container.firstChild).toHaveClass('embedded');
  });

  it('keeps risk matrix headers readable in the dense grid', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'RiskMatrix.module.scss'), 'utf8');
    render(<RiskMatrix />);

    const infraHeader = screen.getByTestId('ce-risk-matrix-header-x-infra');

    expect(scss).toMatch(/\.headerCell\s*{[\s\S]*?min-height:\s*72px;[\s\S]*?font-size:\s*0\.88rem;/);
    expect(infraHeader.parentElement).toHaveStyle({
      gridTemplateColumns: '122px repeat(10, minmax(104px, 1fr))',
      gridTemplateRows: 'auto repeat(10, minmax(78px, auto))',
    });
  });

  it('renders populated seeded cells and opens aggregated top-level notes', () => {
    render(<RiskMatrix />);

    expect(screen.queryByRole('heading', { name: 'Risk Matrix' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('ce-risk-matrix-legend-opportunity')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ce-risk-matrix-legend-risk')).not.toBeInTheDocument();
    expect(screen.getByTestId('ce-risk-matrix-cell-capabilities-vs-labor')).toHaveTextContent('+2');

    fireEvent.click(screen.getByTestId('ce-risk-matrix-cell-capabilities-vs-labor'));

    expect(screen.getByTestId('ce-risk-matrix-modal')).toBeInTheDocument();
    expect(screen.getByText('Interaction: Capabilities vs Labor')).toBeInTheDocument();
    expect(
      screen.getByText(
        'AI-driven productivity gains could reshape knowledge work within 2 years. Early adopters may compress reporting, research, and drafting cycles.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('ce-risk-matrix-aggregate-note')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ce-risk-matrix-comment-input')).not.toBeInTheDocument();
  });

  it('renders generated read-only comments without falling back to seeded notes', () => {
    render(
      <RiskMatrix
        categories={[
          { name: 'Session Evidence', subcategories: ['Generated'] },
          { name: 'Rehearsal Readiness', subcategories: ['Generated'] },
        ]}
        commentEyebrow="Generated note"
        initialComments={[
          {
            cell: 'Session Evidence.Generated.Rehearsal Readiness.Generated',
            comment: 'Participants noted that late setup changes could reduce rehearsal quality.',
            intensity: 8,
            valence: 'risk',
          },
        ]}
        readOnly={true}
      />,
    );

    fireEvent.click(screen.getByTestId('ce-risk-matrix-cell-session-evidence-vs-rehearsal-readiness'));

    expect(
      screen.getByText('Participants noted that late setup changes could reduce rehearsal quality.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/AI-driven productivity gains/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('ce-risk-matrix-comment-input')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ce-risk-matrix-save-comment')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Close'));
    fireEvent.click(
      screen.getByTestId('ce-risk-matrix-subcell-session-evidence-generated-vs-rehearsal-readiness-generated'),
    );

    expect(screen.getByText('Generated note')).toBeInTheDocument();
  });

  it('opens generated likelihood and impact assessment details without seeded scenarios or measured counts', () => {
    render(
      <RiskMatrix
        generatedSeverityAssessments={[
          {
            id: 'risk_1',
            category: 'Rehearsal Readiness',
            likelihood: 'medium',
            impact: 'high',
            sourceRefs: ['question:setup-readiness'],
            summary: 'Late setup changes may reduce rehearsal quality.',
          },
        ]}
        readOnly={true}
      />,
    );

    expect(screen.getByTestId('ce-risk-matrix-generated-severity')).toBeInTheDocument();
    expect(screen.getByTestId('ce-risk-matrix-severity-cell-likelihood-medium-impact-high')).toHaveTextContent(
      'Rehearsal Readiness',
    );
    expect(screen.getByText(/not measured response counts/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Rehearsal Readiness/i }));

    expect(screen.getByText('Late setup changes may reduce rehearsal quality.')).toBeInTheDocument();
    expect(screen.getByText('question:setup-readiness')).toBeInTheDocument();
    expect(screen.queryByText(/0 votes|0 responses|0 participants/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/AI-driven productivity gains/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('ce-risk-matrix-comment-input')).not.toBeInTheDocument();
  });

  it('renders generated risk assessments on dynamic AI-selected axes', () => {
    render(
      <RiskMatrix
        generatedSeverityAxes={{
          x: {
            id: 'readiness_uncertainty',
            label: 'Readiness uncertainty',
            levels: [
              { id: 'settled', label: 'Settled' },
              { id: 'uncertain', label: 'Uncertain' },
            ],
          },
          y: {
            id: 'coordination_load',
            label: 'Coordination load',
            levels: [
              { id: 'light', label: 'Light' },
              { id: 'heavy', label: 'Heavy' },
            ],
          },
        }}
        generatedSeverityAssessments={[
          {
            id: 'risk_1',
            category: 'Setup Risk',
            xLevelId: 'uncertain',
            yLevelId: 'heavy',
            sourceRefs: ['q2'],
            summary: 'Late setup changes may reduce quality.',
          },
        ]}
        readOnly={true}
      />,
    );

    expect(screen.getByText('Coordination load / Readiness uncertainty')).toBeInTheDocument();
    expect(screen.getByTestId('ce-risk-matrix-axis-cell-x-uncertain-y-heavy')).toHaveTextContent('Setup Risk');
    expect(screen.getByText(/generated axes/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Setup Risk/i }));

    expect(screen.getByText('Late setup changes may reduce quality.')).toBeInTheDocument();
    expect(screen.getByText('q2')).toBeInTheDocument();
    expect(screen.queryByText(/0 votes|0 responses|0 participants/i)).not.toBeInTheDocument();
  });

  it('does not fall back to seeded categories when explicit categories are empty', () => {
    render(<RiskMatrix categories={[]} initialComments={[]} />);

    expect(screen.queryByTestId('ce-risk-matrix-header-x-safety')).not.toBeInTheDocument();
    expect(screen.queryByText(/AI-driven productivity gains/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('ce-risk-matrix')).toBeInTheDocument();
  });

  it('renders the crypto category and opens seeded crypto aggregate notes', () => {
    render(<RiskMatrix />);

    expect(screen.getByTestId('ce-risk-matrix-header-x-crypto')).toBeInTheDocument();
    expect(screen.getByTestId('ce-risk-matrix-header-y-crypto')).toBeInTheDocument();
    expect(screen.getByTestId('ce-risk-matrix-cell-crypto-vs-governance')).toHaveTextContent('+2');

    fireEvent.click(screen.getByTestId('ce-risk-matrix-cell-crypto-vs-governance'));

    expect(screen.getByText('Interaction: Crypto vs Governance')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Elinor Ostrom: Durable rules reduce friction when cooperation does not rely on a single referee. Trustless agreements reduce need for enforcement bureaucracy.',
      ),
    ).toBeInTheDocument();
  });

  it('keeps aggregate cells visually focused on the single score value', () => {
    render(<RiskMatrix />);

    expect(screen.getByTestId('ce-risk-matrix-cell-capabilities-vs-crypto')).not.toHaveTextContent(/atlas|notes/i);
    expect(screen.getByTestId('ce-risk-matrix-cell-security-vs-discourse')).not.toHaveTextContent(/atlas|notes/i);
  });

  it('shows linked scenario cards with local historical avatar imagery without an extra section heading', () => {
    render(<RiskMatrix />);

    fireEvent.click(screen.getByTestId('ce-risk-matrix-cell-safety-vs-capabilities'));

    expect(screen.queryByText('Atlas-linked scenarios')).not.toBeInTheDocument();
    expect(screen.getByText('Audit-aware agents learn the shape of oversight')).toBeInTheDocument();
    expect(screen.getAllByText('Deceptive Alignment').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Medium confidence, 1-3 years')).toBeInTheDocument();
    expect(screen.getByText('Medium confidence')).toBeInTheDocument();
    expect(screen.getByText('1-3 years')).toBeInTheDocument();
    expect(screen.getByAltText(/alan turing portrait anchoring the audit-aware agents overlap/i)).toHaveAttribute(
      'src',
      '/historical-avatars/alanturing.jpg',
    );
    expect(screen.getAllByText('Alan Turing').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Ada Lovelace').length).toBeGreaterThan(0);
  });

  it('renders specific AI discourse corpus citations instead of generic corpus bucket labels', () => {
    render(<RiskMatrix />);

    fireEvent.click(screen.getByTestId('ce-risk-matrix-cell-safety-vs-capabilities'));

    expect(screen.getAllByText(/Sources?:/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/@PalisadeAI — .*o3 model sabotaged a shutdown mechanism/i).length).toBeGreaterThan(0);
    const palisadeLinks = screen.getAllByRole('link', {
      name: /@PalisadeAI — .*o3 model sabotaged a shutdown mechanism/i,
    });
    expect(palisadeLinks.length).toBeGreaterThan(0);
    palisadeLinks.forEach((palisadeLink) => {
      expect(palisadeLink).toHaveAttribute('href', 'https://x.com/PalisadeAI/status/1926084635903025621');
      expect(palisadeLink).toHaveAttribute('target', '_blank');
      expect(palisadeLink).toHaveAttribute('rel', 'noopener noreferrer');
    });
    expect(screen.queryByText(/AI Discourse Tweets/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Cross-Corpus Debates/i)).not.toBeInTheDocument();
  });

  it('prepends PUBLIC_URL to atlas scenario imagery for subpath deploys', () => {
    mutableEnv.PUBLIC_URL = '/ce/';
    render(<RiskMatrix />);

    fireEvent.click(screen.getByTestId('ce-risk-matrix-cell-safety-vs-capabilities'));

    expect(screen.getByAltText(/alan turing portrait anchoring the audit-aware agents overlap/i)).toHaveAttribute(
      'src',
      '/ce/historical-avatars/alanturing.jpg',
    );
    expect(
      screen
        .getAllByAltText('Alan Turing')
        .some((image) => image.getAttribute('src') === '/ce/historical-avatars/alanturing.jpg'),
    ).toBe(true);
  });

  it('shows multiple linked crypto scenarios for capabilities x crypto overlaps', () => {
    render(<RiskMatrix />);

    fireEvent.click(screen.getByTestId('ce-risk-matrix-cell-capabilities-vs-crypto'));

    expect(screen.getByText('Interaction: Capabilities vs Crypto')).toBeInTheDocument();
    expect(screen.getByText('Agent key custody becomes the governance layer')).toBeInTheDocument();
    expect(screen.getByText('Reasoning agents can accelerate post-quantum migration')).toBeInTheDocument();
    expect(screen.getAllByTestId('ce-risk-matrix-atlas-scenario-card')).toHaveLength(2);
    expect(
      screen.getByTestId('ce-risk-matrix-atlas-link-capabilities-reasoning-crypto-post-quantum'),
    ).toHaveTextContent('Reasoning & Planning');
    expect(
      screen.getByTestId('ce-risk-matrix-atlas-link-capabilities-reasoning-crypto-post-quantum'),
    ).not.toHaveTextContent(/open .* in atlas/i);
  });

  it('uses the provided atlas opener callback when launched from an embedded session flow', () => {
    const onOpenAtlasNode = jest.fn();
    render(<RiskMatrix onOpenAtlasNode={onOpenAtlasNode} />);

    fireEvent.click(screen.getByTestId('ce-risk-matrix-cell-capabilities-vs-labor'));
    fireEvent.click(screen.getByTestId('ce-risk-matrix-atlas-link-labor-automation-capabilities-scaling'));

    expect(onOpenAtlasNode).toHaveBeenCalledTimes(1);
    expect(onOpenAtlasNode.mock.calls[0]?.[0]).toBe(
      '0x4110000000000000000000000000000000000000000000000000000000000000',
    );
    const restoreState = onOpenAtlasNode.mock.calls[0]?.[1] as RiskMatrixRestoreState;
    expect(restoreState).toMatchObject({
      modal: true,
      selectedCellId: 'Capabilities_vs_Labor',
      activeCategoryX: 'Capabilities',
      activeCategoryY: 'Labor',
    });
  });

  it('preserves the home route in atlas scenario links', () => {
    const priorUrl = window.location.href;

    try {
      window.history.replaceState({}, '', '/?panel=capabilities#scenario');
      render(<RiskMatrix />);

      fireEvent.click(screen.getByTestId('ce-risk-matrix-cell-capabilities-vs-labor'));

      expect(screen.getByTestId('ce-risk-matrix-atlas-link-labor-automation-capabilities-scaling')).toHaveAttribute(
        'href',
        '/atlas/0x4110000000000000000000000000000000000000000000000000000000000000?demo=1&returnTo=%2F%3Fpanel%3Dcapabilities%23scenario',
      );
    } finally {
      window.history.replaceState({}, '', priorUrl);
    }
  });

  it('shows linked crypto scenarios from the mirrored aggregate cell as well', () => {
    render(<RiskMatrix />);

    fireEvent.click(screen.getByTestId('ce-risk-matrix-cell-crypto-vs-capabilities'));

    expect(screen.getByText('Interaction: Crypto vs Capabilities')).toBeInTheDocument();
    expect(screen.getByText('Agent key custody becomes the governance layer')).toBeInTheDocument();
    expect(screen.getByText('Reasoning agents can accelerate post-quantum migration')).toBeInTheDocument();
    expect(screen.getAllByTestId('ce-risk-matrix-atlas-scenario-card')).toHaveLength(2);
  });

  it('groups aggregate notes into opportunity and risk sections', () => {
    render(<RiskMatrix />);

    fireEvent.click(screen.getByTestId('ce-risk-matrix-cell-capabilities-vs-labor'));

    expect(screen.getByRole('button', { name: /Opportunities/i })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: /Risks/i })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('ce-risk-matrix-comment-list-opportunity')).toBeInTheDocument();
    expect(screen.getByTestId('ce-risk-matrix-comment-list-risk')).toBeInTheDocument();
  });

  it('collapses individual aggregate note groups', () => {
    render(<RiskMatrix />);

    fireEvent.click(screen.getByTestId('ce-risk-matrix-cell-capabilities-vs-labor'));

    const opportunitiesToggle = screen.getByRole('button', { name: /Opportunities/i });
    expect(opportunitiesToggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('ce-risk-matrix-comment-list-opportunity')).toBeInTheDocument();

    fireEvent.click(opportunitiesToggle);

    expect(opportunitiesToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('ce-risk-matrix-comment-list-opportunity')).not.toBeInTheDocument();
    expect(screen.getByTestId('ce-risk-matrix-comment-list-risk')).toBeInTheDocument();
  });

  it('hides vague reference buckets when no specific corpus entry is resolved', () => {
    render(<RiskMatrix />);

    fireEvent.click(screen.getByTestId('ce-risk-matrix-cell-capabilities-vs-labor'));

    expect(screen.getAllByText('Franklin D. Roosevelt').length).toBeGreaterThan(0);
    expect(screen.queryByText('Historical figure')).not.toBeInTheDocument();
    expect(screen.queryByText('Corpus references')).not.toBeInTheDocument();
    expect(screen.queryByText(/References:/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Sources:/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/AI Discourse Tweets/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Cross-Corpus Debates/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/William Bryk on knowledge-work compression/i)).not.toBeInTheDocument();
  });

  it('keeps every seeded atlas scenario linked to a real atlas node id', () => {
    const atlasNodeIds = collectAtlasNodeIds(debateMapDemoData as any[]);
    const uniqueScenarioNodeIds = Array.from(
      new Set(
        riskMatrixAtlasScenarioSamples.map((scenario) => String(scenario.atlasNodeId || '').trim()).filter(Boolean),
      ),
    );

    expect(uniqueScenarioNodeIds.length).toBeGreaterThan(0);
    uniqueScenarioNodeIds.forEach((nodeId) => {
      expect(atlasNodeIds.has(nodeId)).toBe(true);
    });
  });

  it('restores an open modal snapshot on mount and notifies the parent once consumed', () => {
    const onRestoreApplied = jest.fn();

    render(
      <RiskMatrix
        restoreState={{
          modal: true,
          selectedCellId: 'Capabilities.Reasoning.Labor.Productivity',
          activeCategoryX: 'Capabilities',
          activeCategoryY: 'Labor',
          activeSubcategoryX: 'Reasoning',
          activeSubcategoryY: 'Productivity',
          comment: 'Carry draft context back from atlas.',
          valence: 'risk',
          intensity: 7,
        }}
        onRestoreApplied={onRestoreApplied}
      />,
    );

    expect(screen.getByTestId('ce-risk-matrix-modal')).toBeInTheDocument();
    expect(screen.getByText('Capabilities / Reasoning vs Labor / Productivity')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Carry draft context back from atlas.')).toBeInTheDocument();
    expect(onRestoreApplied).toHaveBeenCalledTimes(1);
  });

  it('reveals the subgrid and rebalances a subcell after saving a new comment', () => {
    render(<RiskMatrix />);

    fireEvent.click(screen.getByTestId('ce-risk-matrix-header-x-capabilities'));
    fireEvent.click(screen.getByTestId('ce-risk-matrix-header-y-labor'));

    expect(screen.getByTestId('ce-risk-matrix-subgrid')).toBeInTheDocument();

    const subcellTestId = 'ce-risk-matrix-subcell-capabilities-reasoning-vs-labor-productivity';
    expect(screen.getByTestId(subcellTestId)).toHaveTextContent('+2');

    fireEvent.click(screen.getByTestId(subcellTestId));
    fireEvent.change(screen.getByTestId('ce-risk-matrix-comment-input'), {
      target: {
        value: 'Deskilling pressure can surface before firms or governments fund credible retraining pathways.',
      },
    });
    fireEvent.click(screen.getByLabelText('Risk'));
    fireEvent.change(screen.getByTestId('ce-risk-matrix-intensity-input'), {
      target: { value: '3' },
    });
    fireEvent.click(screen.getByTestId('ce-risk-matrix-save-comment'));

    expect(
      screen.getByText(
        'Deskilling pressure can surface before firms or governments fund credible retraining pathways.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId(subcellTestId)).toHaveTextContent('-1');
  });

  // A built matrix may name its areas as the demo does; its notes are still its own.
  it("shows the notes it is given as they are, with none of the demo's figures, sources or scenarios", () => {
    render(
      <RiskMatrix
        categories={[
          { name: 'Safety', subcategories: ['Alignment', 'Evaluations'] },
          { name: 'Capabilities', subcategories: ['Scaling'] },
          { name: 'Labor', subcategories: ['Automation'] },
        ]}
        commentEyebrow="AI note"
        initialComments={[
          {
            cell: 'Safety.Alignment.Capabilities.Scaling',
            comment: 'Several worry that scaling outpaces alignment checks.',
            intensity: 7,
            valence: 'risk',
            participantCount: 3,
          },
          {
            cell: 'Safety.Evaluations.Capabilities.Scaling',
            comment: 'One sees evaluations steering what gets scaled.',
            intensity: 4,
            valence: 'opportunity',
            participantCount: 1,
          },
        ]}
        readOnly
      />,
    );

    const cell = screen.getByTestId('ce-risk-matrix-cell-safety-vs-capabilities');
    expect(cell).toHaveTextContent('-3');
    expect(cell).not.toHaveClass('gridCellLinked');
    expect(screen.getByTestId('ce-risk-matrix-cell-labor-vs-safety')).toHaveAccessibleName(
      'Labor versus Safety, no notes. Open aggregated notes.',
    );
    fireEvent.click(cell);
    expect(screen.getByText('Several worry that scaling outpaces alignment checks.')).toBeInTheDocument();
    expect(screen.getByText('From 3 participants')).toBeInTheDocument();
    expect(screen.getByText('From 1 participant')).toBeInTheDocument();
    expect(screen.queryByTestId('ce-risk-matrix-atlas-scenario-card')).not.toBeInTheDocument();
    expect(screen.queryByText(/Sources?:/)).not.toBeInTheDocument();
    expect(screen.queryByText('Alan Turing')).not.toBeInTheDocument();
    expect(screen.getByText('2 notes: 1 opportunity, 1 risk')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Close'));
    fireEvent.click(screen.getByTestId('ce-risk-matrix-subcell-safety-alignment-vs-capabilities-scaling'));
    expect(screen.getByText('AI note')).toBeInTheDocument();
    // The grid's help sits beside its title, with no line of its own above the key.
    const subgrid = screen.getByTestId('ce-risk-matrix-subgrid');
    expect(subgrid).not.toHaveTextContent('Open a square');
    const help = within(subgrid).getByRole('button', { name: 'How to read this grid' });
    expect(help.previousElementSibling).toHaveTextContent(/x/);
    expect(help.previousElementSibling?.tagName).toBe('H3');
  });

  it('labels the detail grid’s axes, key, empty squares and highlights', () => {
    render(
      <RiskMatrix
        categories={[
          { name: 'Safety', subcategories: ['Alignment', 'Evaluations'] },
          { name: 'Capabilities', subcategories: ['Scaling', 'Agents'] },
        ]}
        initialComments={[
          { cell: 'Safety.Alignment.Capabilities.Scaling', comment: 'Outpaces checks.', intensity: 7, valence: 'risk' },
          { cell: 'Safety.Alignment.Capabilities.Scaling', comment: 'Shared evals.', intensity: 3, valence: 'risk' },
          { cell: 'Safety.Evaluations.Capabilities.Agents', comment: 'Even.', intensity: 4, valence: 'risk' },
          { cell: 'Safety.Evaluations.Capabilities.Agents', comment: 'Even.', intensity: 4, valence: 'opportunity' },
        ]}
        readOnly
      />,
    );
    fireEvent.click(screen.getByTestId('ce-risk-matrix-cell-safety-vs-capabilities'));
    fireEvent.click(screen.getByLabelText('Close'));

    const grid = within(screen.getByTestId('ce-risk-matrix-subgrid'));
    expect(grid.getByText('Columns: Safety')).toBeInTheDocument();
    expect(grid.getByText('Rows: Capabilities')).toBeInTheDocument();
    expect(grid.getByRole('list', { name: 'Key' })).toHaveTextContent('More opportunity');
    expect(grid.getByRole('list', { name: 'Key' })).toHaveTextContent('More risk');

    // The number carries its direction, so colour is never the only cue.
    const filled = grid.getByTestId('ce-risk-matrix-subcell-safety-alignment-vs-capabilities-scaling');
    expect(filled).toHaveTextContent('▼ -10');
    expect(filled).toHaveTextContent('2 notes');
    // Notes that cancel out are not an empty square.
    const even = grid.getByTestId('ce-risk-matrix-subcell-safety-evaluations-vs-capabilities-agents');
    expect(even).toHaveTextContent('±0');
    expect(even).toHaveAccessibleName(
      'Safety Evaluations versus Capabilities Agents, even balance 0, 2 notes. Open detailed notes.',
    );
    const empty = grid.getByTestId('ce-risk-matrix-subcell-safety-evaluations-vs-capabilities-scaling');
    expect(empty).toHaveTextContent('No notes');
    expect(empty).toHaveAccessibleName(
      'Safety Evaluations versus Capabilities Scaling, no notes. Open detailed notes.',
    );

    expect(grid.queryByTestId('ce-risk-matrix-clear-highlight')).not.toBeInTheDocument();
    expect(grid.getByRole('status')).toBeEmptyDOMElement();
    const column = grid.getByTestId('ce-risk-matrix-subheader-x-alignment');
    const row = grid.getByTestId('ce-risk-matrix-subheader-y-agents');
    fireEvent.click(column);
    fireEvent.click(row);
    expect(column).toHaveAttribute('aria-pressed', 'true');
    expect(row).toHaveAttribute('aria-pressed', 'true');
    expect(grid.getByRole('status')).toHaveTextContent('Highlighted: Alignment, Agents');

    fireEvent.click(grid.getByTestId('ce-risk-matrix-clear-highlight'));
    expect(column).toHaveAttribute('aria-pressed', 'false');
    expect(row).toHaveAttribute('aria-pressed', 'false');
    expect(grid.getByRole('status')).toBeEmptyDOMElement();
    expect(grid.queryByTestId('ce-risk-matrix-clear-highlight')).not.toBeInTheDocument();
    // The keyboard stays in the grid rather than falling back to the page.
    expect(grid.getByTestId('ce-risk-matrix-subheader-x-alignment')).toHaveFocus();
  });

  it("gives a pair only the notes that join its two areas, though a subarea bears another area's name", () => {
    render(
      <RiskMatrix
        categories={[
          { name: 'Trust', subcategories: ['Labor'] },
          { name: 'Labor', subcategories: ['Jobs'] },
          { name: 'Energy', subcategories: ['Grid'] },
        ]}
        initialComments={[
          { cell: 'Trust.Labor.Energy.Grid', comment: 'Strain on the grid.', intensity: 4, valence: 'risk' },
          { cell: 'Trust.Labor.Labor.Jobs', comment: 'Trusted hiring.', intensity: 6, valence: 'opportunity' },
        ]}
        readOnly
      />,
    );

    const cell = screen.getByTestId('ce-risk-matrix-cell-trust-vs-labor');
    expect(cell).toHaveTextContent('+6');
    fireEvent.click(cell);
    expect(within(screen.getByTestId('ce-risk-matrix-comment-list')).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByText('Trusted hiring.')).toBeInTheDocument();
    expect(screen.queryByText('Strain on the grid.')).not.toBeInTheDocument();
  });

  it('opens an area against itself, its sub-sections meeting one another but not themselves', () => {
    render(
      <RiskMatrix
        readOnly
        categories={[
          { name: 'Safety', subcategories: ['Lighting', 'Patrols'] },
          { name: 'Transport', subcategories: ['Buses'] },
        ]}
        initialComments={[
          {
            cell: 'Safety.Lighting.Safety.Patrols',
            comment: 'Lit streets need fewer patrols.',
            valence: 'opportunity',
            intensity: 4,
          },
        ]}
      />,
    );
    const own = screen.getByTestId('ce-risk-matrix-cell-safety-vs-safety');
    expect(own.tagName).toBe('BUTTON');
    expect(own).toHaveTextContent('+4');
    fireEvent.click(own);
    const modal = within(screen.getByTestId('ce-risk-matrix-modal'));
    expect(modal.getByText('Lit streets need fewer patrols.')).toBeInTheDocument();
    const grid = within(screen.getByTestId('ce-risk-matrix-subgrid'));
    expect(grid.getByTestId('ce-risk-matrix-subcell-safety-lighting-vs-safety-patrols')).toHaveTextContent('1 note');
    expect(grid.getByTestId('ce-risk-matrix-subcell-safety-patrols-vs-safety-lighting')).toHaveTextContent('No notes');
    // A sub-section has no square against itself.
    expect(grid.queryByTestId('ce-risk-matrix-subcell-safety-lighting-vs-safety-lighting')).not.toBeInTheDocument();
    expect(grid.queryByTestId('ce-risk-matrix-subcell-safety-patrols-vs-safety-patrols')).not.toBeInTheDocument();
  });

  describe('the window over a cell', () => {
    const categories = [
      { name: 'Safety', subcategories: ['Lighting', 'Speed'] },
      { name: 'Transport', subcategories: ['Buses'] },
    ];
    const notes = [
      {
        cell: 'Safety.Lighting.Transport.Buses',
        comment: 'Lit stops make late buses usable.',
        intensity: 7,
        valence: 'opportunity' as const,
        participantCount: 2,
        questionIds: ['q1'],
      },
      {
        cell: 'Safety.Speed.Transport.Buses',
        comment: 'Calmer roads keep buses on time.',
        intensity: 4,
        valence: 'opportunity' as const,
        questionIds: ['q2', 'q3', 'q1'],
      },
      {
        cell: 'Safety.Speed.Transport.Buses',
        comment: 'Lower limits lengthen routes.',
        intensity: 6,
        valence: 'risk' as const,
        questionIds: ['q9'],
      },
    ];
    const topics = [
      { nodeId: 'atlas_k1_00000001:t1', label: 'Night buses', questionIds: ['q1'] },
      { nodeId: 'atlas_k1_00000001:t2', label: 'Bus speeds', questionIds: ['q2', 'q3'] },
    ];
    const open = (props: Partial<React.ComponentProps<typeof RiskMatrix>> = {}) => {
      render(<RiskMatrix categories={categories} initialComments={notes} readOnly {...props} />);
      fireEvent.click(screen.getByTestId('ce-risk-matrix-cell-safety-vs-transport'));
      return within(screen.getByTestId('ce-risk-matrix-modal'));
    };

    describe('closing it', () => {
      const scroll = jest.fn();
      const originalScroll = window.HTMLElement.prototype.scrollIntoView;
      beforeEach(() => {
        scroll.mockClear();
        window.HTMLElement.prototype.scrollIntoView = scroll;
      });
      afterEach(() => {
        window.HTMLElement.prototype.scrollIntoView = originalScroll;
      });

      it('scrolls to the sub-sections once a main square’s window is closed', async () => {
        const modal = open();
        expect(scroll).not.toHaveBeenCalled();
        fireEvent.click(modal.getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
        expect(scroll.mock.instances[0]).toBe(screen.getByTestId('ce-risk-matrix-subgrid'));
        expect(screen.queryByTestId('ce-risk-matrix-modal')).not.toBeInTheDocument();
      });

      it('leaves the page still when a sub-section’s window is closed', async () => {
        const modal = open();
        fireEvent.click(modal.getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
        fireEvent.click(screen.getByTestId('ce-risk-matrix-subcell-safety-lighting-vs-transport-buses'));
        fireEvent.click(within(screen.getByTestId('ce-risk-matrix-modal')).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByTestId('ce-risk-matrix-modal')).not.toBeInTheDocument());
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
        expect(scroll).toHaveBeenCalledTimes(1);
      });

      it('does not scroll when a note’s atlas link leaves the matrix', async () => {
        const onOpenAtlasNode = jest.fn();
        const modal = open({ atlasTopics: topics, onOpenAtlasNode });
        fireEvent.click(modal.getAllByTestId('ce-risk-matrix-note-atlas-link')[0]);
        expect(onOpenAtlasNode).toHaveBeenCalled();
        await waitFor(() => expect(screen.queryByTestId('ce-risk-matrix-modal')).not.toBeInTheDocument());
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
        expect(scroll).not.toHaveBeenCalled();
      });
    });

    it('has one close control, and a column per kind with its count', () => {
      const modal = open();
      expect(modal.getByRole('heading', { name: 'Interaction: Safety vs Transport' })).toBeInTheDocument();
      expect(modal.getByText('3 notes: 2 opportunities, 1 risk')).toBeInTheDocument();
      expect(modal.getAllByRole('button', { name: /close/i })).toHaveLength(1);
      expect(modal.getByRole('button', { name: 'Opportunities, 2 notes' })).toHaveTextContent(/^Opportunities2$/);
      expect(modal.getByRole('button', { name: 'Risks, 1 note' })).toHaveTextContent(/^Risks1$/);
      const opportunities = within(modal.getByTestId('ce-risk-matrix-comment-list-opportunity'));
      expect(opportunities.getAllByRole('listitem')).toHaveLength(2);
      expect(within(modal.getByTestId('ce-risk-matrix-comment-list-risk')).getAllByRole('listitem')).toHaveLength(1);
    });

    it('names each note’s kind and intensity in words, with what it rests on', () => {
      const modal = open();
      const cards = modal.getAllByTestId('ce-risk-matrix-note');
      expect(
        cards.map((card) =>
          within(card)
            .getByText(/^(Opportunity|Risk)$/)
            .textContent?.trim(),
        ),
      ).toEqual(['Opportunity', 'Opportunity', 'Risk']);
      expect(cards[0]).toHaveTextContent('Intensity 7');
      expect(cards[2]).toHaveTextContent('Intensity 6');
      expect(within(cards[0]).getByRole('heading', { name: 'Safety / Lighting -> Transport / Buses' })).toBeVisible();
      expect(cards[0]).toHaveTextContent('From 2 participants');
      expect(cards[1]).not.toHaveTextContent(/From \d/);
    });

    it('shows a plain line in a column with no notes', () => {
      open();
      fireEvent.click(screen.getByLabelText('Close'));
      fireEvent.click(screen.getByTestId('ce-risk-matrix-subcell-safety-lighting-vs-transport-buses'));
      const modal = within(screen.getByTestId('ce-risk-matrix-modal'));
      expect(modal.getByText('1 note: 1 opportunity, 0 risks')).toBeInTheDocument();
      expect(modal.getByText('No risks here.')).toBeInTheDocument();
      expect(modal.getByRole('button', { name: 'Risks, 0 notes' })).toBeInTheDocument();
    });

    it('links a note to the atlas topic holding most of its questions, and opens it there', async () => {
      const onOpenAtlasNode = jest.fn();
      const modal = open({ atlasTopics: topics, onOpenAtlasNode });
      const links = modal.getAllByTestId('ce-risk-matrix-note-atlas-link');
      // The risk rests on a question no topic holds, so it has no link.
      expect(links.map((link) => link.textContent)).toEqual([
        'Open in the atlas: Night buses',
        'Open in the atlas: Bus speeds',
      ]);

      fireEvent.click(links[1]);
      expect(onOpenAtlasNode).toHaveBeenCalledTimes(1);
      expect(onOpenAtlasNode).toHaveBeenCalledWith('atlas_k1_00000001:t2');
      await waitFor(() => expect(screen.queryByTestId('ce-risk-matrix-modal')).not.toBeInTheDocument());
    });

    it('draws no atlas link without an atlas, or without a way to open one', () => {
      open({ onOpenAtlasNode: jest.fn() });
      expect(screen.queryByTestId('ce-risk-matrix-note-atlas-link')).not.toBeInTheDocument();
      cleanup();
      open({ atlasTopics: topics });
      expect(screen.queryByTestId('ce-risk-matrix-note-atlas-link')).not.toBeInTheDocument();
    });
  });

  it('says who holds a note only where the caller counted them', () => {
    render(<RiskMatrix />);
    fireEvent.click(screen.getByTestId('ce-risk-matrix-cell-capabilities-vs-labor'));
    expect(screen.queryByText(/^From \d+ participants?$/)).not.toBeInTheDocument();
    expect(screen.getByTestId('ce-risk-matrix-cell-safety-vs-capabilities')).toHaveClass('gridCellLinked');
  });
});

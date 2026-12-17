import React from 'react';
import { render, screen, within } from '@testing-library/react';

import { SESSION_MODE_PRESET_IDS, cloneSessionModePreset } from '../../../utilities/session/sessionModeProfile';
import SessionAboutView from './SessionAboutView';
import type { SessionSettingsWorker } from './sessionSettingsWorker';

const ADMIN = '0x00000000000000000000000000000000000000aa';
const WORKER_ORIGIN = 'https://town-hall.example.workers.dev';

const saved = {
  slug: 'town-hall',
  sessionId: `0x${'3d'.repeat(16)}`,
  adminAddress: ADMIN,
  corsWorkerUrl: WORKER_ORIGIN,
  sessionName: 'Town hall',
  agentParticipationEnabled: true,
  manualInputEnabled: true,
  sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
};

const worker = (over: Partial<SessionSettingsWorker> = {}): SessionSettingsWorker => ({
  release: '0.9.62',
  keepsDraftText: null,
  takesFeedback: false,
  hasAgentSwitch: false,
  takesManualInput: false,
  hasGoogleSwitch: false,
  takesGroupAccess: false,
  keepsCards: false,
  showsPublicNames: false,
  readsLinks: false,
  countsAiLimit: false,
  runsWorkersAi: false,
  keepsOpenRouterZdr: true,
  hasAnalysisCard: false,
  takesDataNote: false,
  takesVoiceContext: null,
  takesQuestionOrder: null,
  takesResearchSwitch: null,
  takesGptLive11: null,
  agentOptions: { recordChats: false, anyoneCanAsk: false, answeredOnly: false },
  ...over,
});

const renderAbout = (support: SessionSettingsWorker) =>
  render(
    <SessionAboutView
      saved={saved}
      sessionSlug="town-hall"
      sessionUrl="/session/town-hall"
      workerOrigin={WORKER_ORIGIN}
      account=""
      loginComplete={false}
      groups={[]}
      worker={support}
    />,
  );

describe('SessionAboutView', () => {
  it('reads the AI agents settings where the Worker has them, with none taking edits', () => {
    renderAbout(worker({ hasAgentSwitch: true, takesManualInput: true }));
    expect(within(screen.getByTestId('ce-session-facts')).getByText(/0\.9\.62/)).toBeInTheDocument();
    const agents = screen.getByTestId('ce-settings-agents');
    const fields = within(agents)
      .getAllByRole('group')
      .find((group) => group.tagName === 'FIELDSET');
    expect(fields).toBeDisabled();
    const switches = within(agents).getAllByRole('checkbox');
    expect(switches.length).toBeGreaterThan(0);
    switches.forEach((box) => expect(box).toBeDisabled());
  });

  it('leaves the AI agents section out where the Worker has neither switch', () => {
    renderAbout(worker());
    expect(screen.queryByTestId('ce-settings-agents')).not.toBeInTheDocument();
  });
});

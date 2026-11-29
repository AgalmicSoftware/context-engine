import React from 'react';
import { render, screen } from '@testing-library/react';

import LoginPreLoginSettingsDisplay from './LoginPreLoginSettingsDisplay';

const mockOffered: string[] = [];
jest.mock('../../utilities/i18n/language', () => ({
  ...jest.requireActual<typeof import('../../utilities/i18n/language')>('../../utilities/i18n/language'),
  get OFFERED_LANGUAGES() {
    return mockOffered;
  },
}));

const renderDisplay = () =>
  render(
    <LoginPreLoginSettingsDisplay
      overview={{
        activeSession: {},
        capabilities: { showNetworkControls: false },
        cryptoTerminology: false,
        showWalletNetwork: false,
        targetNetworkName: '',
        walletNetworkName: '',
      }}
      preLoginConfigOpen={false}
      preLoginSettingsOpen={false}
      sessionControl={<span>General</span>}
      renderInlineNetworkSummary={() => null}
      renderPreLoginConfigPanel={() => null}
      renderSettingsControlRow={() => null}
      renderSettingsOverviewPanel={() => null}
      renderStaticSettingsSection={() => null}
      togglePreLoginConfigPanel={jest.fn()}
      togglePreLoginSettingsPanel={jest.fn()}
    />,
  );

describe('LoginPreLoginSettingsDisplay', () => {
  afterEach(() => {
    mockOffered.length = 0;
  });

  it('shows no language switcher while no language is offered', () => {
    renderDisplay();
    expect(screen.queryByRole('combobox', { name: 'Language' })).not.toBeInTheDocument();
    // The top row is as it was: the session summary, then the gear.
    const gear = screen.getByRole('button', { name: 'Toggle pre-login settings' });
    expect(Array.from(gear.parentElement?.children ?? [])).toEqual([screen.getByText('General').parentElement, gear]);
  });

  it('puts the language switcher beside the gear once a language is offered', () => {
    mockOffered.push('es');
    renderDisplay();
    const select = screen.getByRole('combobox', { name: 'Language' });
    const gear = screen.getByRole('button', { name: 'Toggle pre-login settings' });
    // The switcher and the gear are one item of the row, so a wrapping row keeps them together.
    const pair = gear.parentElement;
    expect(Array.from(pair?.children ?? [])).toEqual([select.closest('label'), gear]);
    expect(Array.from(pair?.parentElement?.children ?? [])).toEqual([screen.getByText('General').parentElement, pair]);
  });
});

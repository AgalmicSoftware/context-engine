import React, { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';

import { listSessionModeConflicts } from '../../../utilities/session/sessionModeRuleMessages';
import type { SessionModeProfile } from '../../../utilities/session/sessionModeProfile';
import { defaultSessionSetupProfile, editSessionSetupProfile, setHosting } from './sessionSetupProfile';
import { SetupAccessSection, SetupHostingSection, SetupResultsSection } from './SetupPolicySections';

// Access and Hosting on /new, or Results visibility, editing one profile as the page does.
const Harness = ({
  initial,
  results = false,
  googleSignInSupported = false,
  googleSignInSiteConfigured = true,
  googleSignInEnabled,
  onChange = jest.fn(),
}: {
  initial: SessionModeProfile;
  results?: boolean;
  googleSignInSupported?: boolean;
  googleSignInSiteConfigured?: boolean;
  googleSignInEnabled?: boolean;
  onChange?: (path: string[], value: unknown) => void;
}) => {
  const [profile, setProfile] = useState(initial);
  const props = {
    draft: { sessionModeProfile: profile, googleSignInEnabled },
    onChange,
    mode: 'create' as const,
    open: true,
    onToggle: jest.fn(),
    conflicts: listSessionModeConflicts(profile),
    editProfile: (edit: (next: SessionModeProfile) => void) =>
      setProfile((prev) => editSessionSetupProfile(prev, edit).profile),
    registryChainId: null,
  };
  return results ? (
    <SetupResultsSection {...props} />
  ) : (
    <>
      <SetupAccessSection
        {...props}
        googleSignInSupported={googleSignInSupported}
        googleSignInSiteConfigured={googleSignInSiteConfigured}
      />
      <SetupHostingSection {...props} />
    </>
  );
};

const decentralized = () => {
  const profile = defaultSessionSetupProfile();
  setHosting(profile, 'evm_registry_canonical', null);
  return profile;
};

const workerEncryption = () =>
  within(screen.getByTestId('ce-setup-encryption')).getByRole('option', { name: 'Session Worker' });

describe('settings Runs on decides', () => {
  it('show as text with a "?", leaving SBT permissions the one choice on Centralized', () => {
    const { unmount } = render(<Harness initial={defaultSessionSetupProfile()} />);
    expect(screen.getByTestId('ce-setup-sign-in')).toHaveTextContent('Passkey');
    expect(screen.getByTestId('ce-setup-permissions')).toHaveTextContent('Session roles');
    expect(screen.getByTestId('ce-setup-storage')).toHaveTextContent('Cloudflare');
    for (const label of ['Sign-in', 'Permissions', 'Storage', 'SBTs grant permissions']) {
      expect(screen.getByRole('button', { name: `About ${label}` })).toBeInTheDocument();
    }
    expect(screen.queryByRole('combobox', { name: 'Sign-in' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Storage' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('SBTs grant permissions')).toHaveAccessibleDescription(/needs an SBT holders rule/);
    expect(workerEncryption()).toBeEnabled();
    unmount();

    render(<Harness initial={decentralized()} />);
    expect(screen.getByTestId('ce-setup-sign-in')).toHaveTextContent('Wallet or passkey');
    expect(screen.getByTestId('ce-setup-permissions')).toHaveTextContent('SBT holders');
    expect(screen.getByTestId('ce-setup-storage')).toHaveTextContent('Arweave');
    expect(screen.queryByLabelText('SBTs grant permissions')).not.toBeInTheDocument();
    // Encryption by the Session Worker needs Cloudflare storage.
    expect(workerEncryption()).toBeDisabled();
  });

  it('come back to what Runs on needs when a template brought others', () => {
    const imported = defaultSessionSetupProfile();
    imported.identity = { default: 'wallet', enabled: ['wallet', 'passkey'] };
    imported.storage = { backend: 'arweave' };
    render(<Harness initial={imported} />);
    expect(screen.getByTestId('ce-setup-sign-in')).toHaveTextContent('Wallet or passkey');
    expect(screen.getByTestId('ce-setup-conflict-worker_identity_mismatch')).toBeInTheDocument();
    expect(screen.getByTestId('ce-setup-conflict-worker_authority_requires_cloudflare')).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: 'Match Runs on' })[0]);
    expect(screen.getByTestId('ce-setup-sign-in')).toHaveTextContent('Passkey');
    expect(screen.getByTestId('ce-setup-storage')).toHaveTextContent('Cloudflare');
    expect(screen.queryByTestId('ce-setup-conflict-worker_identity_mismatch')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ce-setup-conflict-worker_authority_requires_cloudflare')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Match Runs on' })).not.toBeInTheDocument();
  });

  it('explains Google sign-in and only records an explicit toggle', () => {
    const onChange = jest.fn();
    render(<Harness initial={defaultSessionSetupProfile()} googleSignInSupported onChange={onChange} />);
    const checkbox = screen.getByRole('checkbox', { name: 'Offer Google sign-in' });
    expect(checkbox).toBeChecked();
    expect(checkbox).toHaveAccessibleDescription(
      'Shows “Continue with Google” in this session’s log-in window. Unticked, the button is left out there; accounts already made with Google keep working. Changing it signs nobody out.',
    );
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(checkbox);
    expect(onChange).toHaveBeenCalledWith(['googleSignInEnabled'], false);
  });

  it('shows the draft default and explains a site without Google sign-in', () => {
    render(<Harness initial={defaultSessionSetupProfile()} googleSignInSiteConfigured={false} />);
    const checkbox = screen.getByRole('checkbox', { name: 'Offer Google sign-in' });
    expect(checkbox).toBeChecked();
    expect(checkbox).toBeDisabled();
    expect(screen.getByText('This site has no Google sign-in configured.')).toBeVisible();
    expect(checkbox).toHaveAccessibleDescription(/This site has no Google sign-in configured/);
  });

  it('keeps an earlier opt-out reversible on a Session Worker when support is unavailable', () => {
    const onChange = jest.fn();
    const initial = defaultSessionSetupProfile();
    const { rerender } = render(<Harness initial={initial} onChange={onChange} />);
    const initialChoice = screen.getByRole('checkbox', { name: 'Offer Google sign-in' });
    expect(initialChoice).toBeChecked();
    expect(initialChoice).toBeDisabled();
    expect(
      screen.getByText('The Session Worker must support this setting before participants can use Google sign-in.'),
    ).toBeVisible();

    rerender(<Harness initial={initial} googleSignInEnabled={false} onChange={onChange} />);
    const checkbox = screen.getByRole('checkbox', { name: 'Offer Google sign-in' });
    expect(checkbox).not.toBeChecked();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(checkbox);
    expect(onChange).toHaveBeenCalledWith(['googleSignInEnabled'], true);
  });

  it('omits the Google sign-in setting for an on-chain session', () => {
    render(<Harness initial={decentralized()} googleSignInSupported googleSignInEnabled={false} />);
    expect(screen.queryByRole('checkbox', { name: 'Offer Google sign-in' })).not.toBeInTheDocument();
  });

  it('leave an SBT permission without a rule to its own box', () => {
    render(<Harness initial={defaultSessionSetupProfile()} />);
    fireEvent.click(screen.getByLabelText('SBTs grant permissions'));
    expect(screen.getByTestId('ce-setup-conflict-sbt_authorization_requires_condition')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Match Runs on' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('SBTs grant permissions'));
    expect(screen.queryByTestId('ce-setup-conflict-sbt_authorization_requires_condition')).not.toBeInTheDocument();
  });
});

describe('Hide small groups in summaries', () => {
  // The size field shows only while the box is ticked, so no "?" may point at it unticked.
  it('explains itself with no size field on screen, and shows the size once ticked', () => {
    render(<Harness initial={defaultSessionSetupProfile()} results />);
    const box = screen.getByLabelText('Hide small groups in summaries');
    expect(box).not.toBeChecked();
    expect(screen.queryByLabelText('Smallest group shown')).not.toBeInTheDocument();
    expect(box).toHaveAccessibleDescription(
      'Leaves a group out of group summaries when it has fewer members than a size you set.',
    );
    expect(screen.getByLabelText('Who sees results')).toHaveAccessibleDescription(
      /a group of at least 2 people, or of the size set with Hide small groups in summaries\./,
    );
    fireEvent.click(box);
    expect(screen.getByLabelText('Smallest group shown')).toHaveValue(2);
  });
});

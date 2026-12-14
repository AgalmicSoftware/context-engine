import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { AccountDisplayTorus } from './AccountDisplay';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';

describe('AccountDisplayTorus', () => {
  it('renders the shortened wallet address and opens account settings', () => {
    const launchAccountSettings = jest.fn();

    render(
      <AccountDisplayTorus
        account="0x1111111111111111111111111111111111111111"
        launchAccountSettings={launchAccountSettings}
        avatarUrl="data:image/png;base64,blockie"
      />,
    );

    const button = screen.getByTestId(E2E_TESTIDS.WALLET_DISPLAY);
    expect(button).toHaveTextContent('0x11...1111');
    expect(button).toHaveAttribute('data-ce-wallet-address', '0x1111111111111111111111111111111111111111');

    fireEvent.click(button);

    expect(launchAccountSettings).toHaveBeenCalledTimes(1);
  });

  it('shows the Google account’s email in place of the address, for the account kept with Google only', () => {
    const account = '0x3333333333333333333333333333333333333333';
    window.localStorage.setItem(
      'ce:googleLoginFile:v1',
      JSON.stringify({ address: account, email: '[redacted-email]' }),
    );
    try {
      const { unmount } = render(<AccountDisplayTorus account={account} launchAccountSettings={() => {}} />);
      const button = screen.getByTestId(E2E_TESTIDS.WALLET_DISPLAY);
      expect(button).toHaveTextContent('[redacted-email]');
      expect(button).not.toHaveTextContent('0x33...3333');
      // The whole email on hover, where a long one is cut short.
      expect(screen.getByTestId('ce-account-google-email')).toHaveAttribute('title', '[redacted-email]');
      unmount();

      render(
        <AccountDisplayTorus account="0x4444444444444444444444444444444444444444" launchAccountSettings={() => {}} />,
      );
      expect(screen.getByTestId(E2E_TESTIDS.WALLET_DISPLAY)).toHaveTextContent('0x44...4444');
    } finally {
      window.localStorage.removeItem('ce:googleLoginFile:v1');
    }
  });

  it('prefers the user profile image while keeping the blockie fallback visible', () => {
    const { container } = render(
      <AccountDisplayTorus
        account="0x2222222222222222222222222222222222222222"
        launchAccountSettings={() => {}}
        userImageURL="https://example.invalid/avatar.png"
        avatarUrl="data:image/png;base64,blockie"
      />,
    );

    const images = Array.from(container.querySelectorAll('img'));

    expect(images).toHaveLength(2);
    expect(images[0]).toHaveAttribute('src', 'https://example.invalid/avatar.png');
    expect(images[1]).toHaveAttribute('src', 'data:image/png;base64,blockie');
  });
});

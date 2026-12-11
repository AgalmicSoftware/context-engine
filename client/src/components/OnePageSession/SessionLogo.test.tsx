import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import SessionLogo from './SessionLogo';

describe('SessionLogo', () => {
  it('draws the logo with alt text naming the session', () => {
    render(<SessionLogo src="https://example.org/logo.png" name="Library hours" />);
    expect(screen.getByRole('img', { name: 'Library hours logo' })).toHaveAttribute(
      'src',
      'https://example.org/logo.png',
    );
  });

  it('draws a picture kept with the session, and names it without a title', () => {
    render(<SessionLogo src="data:image/png;base64,AAAA" name="" />);
    expect(screen.getByRole('img', { name: 'Session logo' })).toHaveAttribute('src', 'data:image/png;base64,AAAA');
  });

  it.each([undefined, '', '  ', 'Agent Session', 'javascript:alert(1)', '//other.example/logo.png'])(
    'draws nothing for %p',
    (src) => {
      render(<SessionLogo src={src} name="Library hours" />);
      expect(screen.queryByTestId('ce-session-logo')).not.toBeInTheDocument();
    },
  );

  it('takes itself away when the image fails to load, and returns for a new one', () => {
    const { rerender } = render(<SessionLogo src="https://example.org/gone.png" name="Library hours" />);
    fireEvent.error(screen.getByTestId('ce-session-logo'));
    expect(screen.queryByTestId('ce-session-logo')).not.toBeInTheDocument();
    rerender(<SessionLogo src="https://example.org/new.png" name="Library hours" />);
    expect(screen.getByTestId('ce-session-logo')).toHaveAttribute('src', 'https://example.org/new.png');
  });
});

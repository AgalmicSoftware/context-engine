import React from 'react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';
import { fireEvent, render, screen } from '@testing-library/react';

import SiteLoadOptions from './SiteLoadOptions';

jest.mock('utilities/logging.js', () => ({
  createLogger: () => ({
    log: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

const buildStore = () =>
  createStore(
    (
      state = {
        profile: {
          account: null,
          provider: null,
        },
      },
    ) => state,
  );

const noop = () => {};

const renderSiteLoadOptions = (arrowIndex: number, props: Record<string, unknown> = {}) =>
  render(
    <Provider store={buildStore()}>
      <SiteLoadOptions arrowIndex={arrowIndex} clickRightArrow={noop} clickLeftArrow={noop} {...props} />
    </Provider>,
  );

describe('SiteLoadOptions', () => {
  it('keeps the intro slide bound to the greeting-image layout hooks', () => {
    renderSiteLoadOptions(0);

    const greetingImage = screen.getByAltText('A person made of dots wondering: What is Context Engine?');
    const greetingButton = screen.getByTestId('ce-welcome-slide-media');
    const greetingFooter = greetingButton.closest('.welcomeSlideFooter');

    expect(greetingImage).toBeInTheDocument();
    expect(greetingFooter).toBeInTheDocument();
    expect(greetingImage).toHaveClass('welcomeSlideImageIntro');
    expect(greetingButton).toHaveClass('welcomeSlideMediaButton');
    expect(greetingButton).not.toHaveClass('welcomeSlideMediaButtonCentered');
    expect(greetingButton).toHaveAttribute('data-ce-control-appearance', 'frameless');
    expect(greetingButton).toHaveAttribute('data-slide-layout', 'flushBottom');
    expect(greetingImage).toHaveAttribute('data-slide-layout', 'flushBottom');
  });

  it('centers bullet content for titleless slides and dims only the trailing copy', () => {
    renderSiteLoadOptions(1);

    const toolkitImage = screen.getByAltText('Three people made of dots whose thoughts join one shared thought bubble');
    const robotButton = screen.getByTestId('ce-welcome-slide-media');
    const bulletListContainer = screen.getByTestId('ce-welcome-slide-bullet-list');
    const bulletList = screen.getByTestId('ce-welcome-slide-bullet-items');
    const firstBoldText = screen.getByText('A toolkit', { selector: 'strong' });
    const firstTrailingText = screen.getByText('for large-group discourse and coordination', { selector: 'span' });

    expect(toolkitImage).toBeInTheDocument();
    expect(toolkitImage).toHaveClass('welcomeSlideImageToolkit');
    expect(robotButton).toHaveClass('welcomeSlideMediaButtonCentered');
    expect(robotButton).toHaveAttribute('data-ce-control-appearance', 'frameless');
    expect(robotButton).toHaveAttribute('data-slide-layout', 'centered');
    expect(toolkitImage).toHaveAttribute('data-slide-layout', 'centered');
    expect(bulletListContainer).toHaveClass('isTitlelessBulletList');
    expect(firstBoldText).toBeInTheDocument();
    expect(firstTrailingText).toHaveClass('welcomeSlideBulletTrailingText');
    expect(firstBoldText.parentElement?.innerHTML).toBe(
      '<strong>A toolkit</strong> <span class="welcomeSlideBulletTrailingText">for large-group discourse and coordination</span>',
    );
    expect(bulletList).not.toHaveClass('isTitlelessBulletList');
  });

  it('leaves titled slides on the existing bullet alignment', () => {
    renderSiteLoadOptions(2);

    const bulletListContainer = screen.getByTestId('ce-welcome-slide-bullet-list');
    const bulletList = screen.getByTestId('ce-welcome-slide-bullet-items');

    expect(screen.getByText(/Open-source templates/i)).toBeInTheDocument();
    expect(bulletListContainer).not.toHaveClass('isTitlelessBulletList');
    expect(bulletList).toHaveClass('welcomeSlideBulletItems');
  });

  it('advances from the intro image without a sidebar or metrics panel', () => {
    const clickRightArrow = jest.fn();
    renderSiteLoadOptions(0, { clickRightArrow });
    expect(screen.queryByTestId('ce-site-load-sidebar')).not.toBeInTheDocument();
    expect(screen.queryByText(/Metrics:/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ce-welcome-slide-media'));
    expect(clickRightArrow).toHaveBeenCalledTimes(1);
  });
});

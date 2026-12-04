// SPDX-License-Identifier: MPL-2.0

import { createElement } from 'react';
import { act, render, screen } from '@testing-library/react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';

import { listenForAppLinks, openInApp } from './appLinks';
import { guardLeaving } from './leaveGuards';

describe('app links', () => {
  let stop: () => void;
  let popstates: number;
  const countPopstate = () => {
    popstates += 1;
  };

  beforeEach(() => {
    window.history.replaceState({}, '', '/session/edge');
    popstates = 0;
    window.addEventListener('popstate', countPopstate);
    jest.spyOn(window, 'scrollTo').mockImplementation(() => {});
    stop = listenForAppLinks();
  });

  afterEach(() => {
    stop();
    window.removeEventListener('popstate', countPopstate);
    document.body.innerHTML = '';
    jest.restoreAllMocks();
  });

  const link = (href: string, attributes: Record<string, string> = { 'data-app-link': '' }) => {
    const anchor = document.createElement('a');
    anchor.href = href;
    Object.entries(attributes).forEach(([name, value]) => anchor.setAttribute(name, value));
    anchor.innerHTML = '<span>words</span>';
    document.body.appendChild(anchor);
    return anchor;
  };

  // Returns whether the browser would follow the link itself.
  const click = (target: Element, init: MouseEventInit = {}) =>
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }));

  it('opens a marked link in the app, at the top of the page', () => {
    const anchor = link('/about');

    expect(click(anchor.querySelector('span')!)).toBe(false);
    expect(window.location.pathname).toBe('/about');
    expect(popstates).toBe(1);
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('keeps the place an address names', () => {
    click(link('/session/edge#report'));

    expect(window.location.hash).toBe('#report');
    expect(window.scrollTo).not.toHaveBeenCalled();
  });

  it.each([
    ['a modified click', { metaKey: true }],
    ['a ctrl click', { ctrlKey: true }],
    ['a shift click', { shiftKey: true }],
    ['an alt click', { altKey: true }],
    ['a middle click', { button: 1 }],
  ])('leaves %s to the browser', (_, init) => {
    expect(click(link('/about'), init)).toBe(true);
    expect(window.location.pathname).toBe('/session/edge');
    expect(popstates).toBe(0);
  });

  it('leaves unmarked, targeted, other-site and already handled links alone', () => {
    const handled = link('/posts');
    handled.addEventListener('click', (event) => event.preventDefault());

    expect(click(link('/skill.md', {}))).toBe(true);
    expect(click(link('/about', { 'data-app-link': '', target: '_blank' }))).toBe(true);
    expect(click(link('https://elsewhere.example/about'))).toBe(true);
    expect(click(link('//elsewhere.example/about'))).toBe(true);
    expect(click(link('\\\\elsewhere.example\\about'))).toBe(true);
    expect(click(link('mailto:[redacted-email]'))).toBe(true);
    expect(click(handled)).toBe(false);
    expect(window.location.pathname).toBe('/session/edge');
    expect(popstates).toBe(0);
  });

  it('leaves a held page for real, so the browser asks first', () => {
    const release = guardLeaving(() => true);
    try {
      expect(click(link('/about'))).toBe(true);
      expect(window.location.pathname).toBe('/session/edge');
      expect(popstates).toBe(0);
    } finally {
      release();
    }
  });

  it('loads a page from code for real while the page is held', () => {
    const release = guardLeaving(() => true);
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // jsdom can't load a page; what matters is that the app didn't move within it.
      openInApp('/about');
      expect(window.location.pathname).toBe('/session/edge');
      expect(popstates).toBe(0);
    } finally {
      release();
      errors.mockRestore();
    }
  });

  it('stops when asked', () => {
    stop();
    expect(click(link('/about'))).toBe(true);
    stop = () => {};
  });

  it('moves the router to the page it opens', () => {
    const page = (text: string) => createElement('p', null, text);
    render(
      createElement(
        BrowserRouter,
        { useTransitions: false },
        createElement(
          Routes,
          null,
          createElement(Route, { path: '/about', element: page('About page') }),
          createElement(Route, { path: '*', element: page('Other page') }),
        ),
      ),
    );
    expect(screen.getByText('Other page')).toBeTruthy();

    act(() => openInApp('/about'));
    expect(screen.getByText('About page')).toBeTruthy();
  });

  it('opens a page from code as a link does', () => {
    openInApp('/session/other?worker=https%3A%2F%2Fw.example');

    expect(window.location.pathname).toBe('/session/other');
    expect(window.location.search).toBe('?worker=https%3A%2F%2Fw.example');
    expect(popstates).toBe(1);
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
  });
});

// SPDX-License-Identifier: MPL-2.0

import { pageHeld } from './leaveGuards';

// Opening a page inside the app keeps this page, and so the account key it unlocked, alive; a page load
// locks the key again. Only links marked `data-app-link` open this way: some same-site paths are not
// app pages (`public/_redirects`), and a page that must load afresh keeps a plain link. A page that would
// lose something if left (leaveGuards) is left for real, so the browser asks first.

/** Opens an app page from code: a new history entry, which the router follows, at the page's top. */
export const openInApp = (href: string): void => {
  if (pageHeld()) {
    window.location.assign(href);
    return;
  }
  window.history.pushState({}, '', href);
  window.dispatchEvent(new PopStateEvent('popstate'));
  if (!href.includes('#')) window.scrollTo(0, 0);
};

// After the page's own handlers: one that prevents the default keeps the click. A modified or middle
// click, a link with a target, and "Open in new tab" work as on any link.
const followAppLink = (event: MouseEvent): void => {
  if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  const link = event.target instanceof Element ? event.target.closest('a[data-app-link]') : null;
  if (!(link instanceof HTMLAnchorElement) || link.target || link.origin !== window.location.origin) return;
  if (pageHeld()) return;
  event.preventDefault();
  openInApp(link.href);
};

/** Follows marked links in the app until the returned function is called. */
export const listenForAppLinks = (): (() => void) => {
  document.addEventListener('click', followAppLink);
  return () => document.removeEventListener('click', followAppLink);
};

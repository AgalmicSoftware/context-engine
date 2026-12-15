/** @file App.tsx */
import React, { Suspense } from 'react';
import { directorySlug, sessionDirectoryEnabled } from '../utilities/session/sessionDirectory';
import { Routes, Route } from 'react-router-dom';
import { Provider } from 'react-redux';
import store from '../store.js';
import { createLogger } from '../utilities/logging';
import { syncPublicPageHead } from '../utilities/ui/publicPageHead.js';
import CEToaster from './Shared/CEToaster';
import AnswersHandoffArrival from './Shared/AnswersHandoffArrival';

import 'assets/css/contextEngine.scss';

import withRouter from './HooksHOC/withRouterBridge';
import AppErrorBoundary from './ErrorBoundary/AppErrorBoundary';
import { readColdLoadOnboardingState } from './Onboarding/onboardingConfig.js';
import { toastTheme } from '../utilities/ui/toastTheme.js';
import { showToast } from '../utilities/ui/toastBus.js';
import { readBlockedStorage } from '../storageFallback';
import { tr } from '../utilities/i18n/translate';
import { listenForAppLinks } from '../utilities/ui/appLinks';

import { WagmiConfig } from 'wagmi';
import { chains, wagmiClient } from '../app/runtime/appWagmiRuntime';
import { appQueryFoundation } from '../app/runtime/appQueryClient';
import { WalletUiProvider } from '../app/runtime/walletUiRuntime.js';

const AppShell = React.lazy(() => import('./MainSite/AppShell'));
const SessionDirectoryRoute = React.lazy(() => import('./MainSite/SessionDirectoryRoute'));
const AppQueryClientProvider = appQueryFoundation.Provider;

const log = createLogger('general');

type RouterLocationLike = {
  pathname?: string;
  search?: string;
};

type AppProps = {
  location?: RouterLocationLike;
  navigate?: unknown;
  params?: Record<string, string | undefined>;
};

type ColdLoadSnapshot = {
  firstVisit: boolean;
  shouldStartOnboarding: boolean;
};

let firstVisit = false;
let _coldLoadSnapshot: ColdLoadSnapshot | null = null;
const APP_HISTORY_SYNC_EVENT = 'ce:app-history-sync';
let historySyncListenerCount = 0;
let restoreHistorySyncBridge: (() => void) | null = null;
let patchedPushState: History['pushState'] | null = null;
let patchedReplaceState: History['replaceState'] | null = null;

const dispatchAppHistorySync = () => {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  window.dispatchEvent(new window.Event(APP_HISTORY_SYNC_EVENT));
};

const ensureHistorySyncBridge = () => {
  if (typeof window === 'undefined' || !window.history || restoreHistorySyncBridge) return;

  const originalPushState = window.history.pushState;
  const originalReplaceState = window.history.replaceState;

  patchedPushState = function patchedPushStateWrapper(this: History, ...args: Parameters<History['pushState']>) {
    const result = originalPushState.apply(this, args);
    dispatchAppHistorySync();
    return result;
  };

  patchedReplaceState = function patchedReplaceStateWrapper(
    this: History,
    ...args: Parameters<History['replaceState']>
  ) {
    const result = originalReplaceState.apply(this, args);
    dispatchAppHistorySync();
    return result;
  };

  window.history.pushState = patchedPushState;
  window.history.replaceState = patchedReplaceState;
  restoreHistorySyncBridge = () => {
    if (window.history.pushState === patchedPushState) {
      window.history.pushState = originalPushState;
    }
    if (window.history.replaceState === patchedReplaceState) {
      window.history.replaceState = originalReplaceState;
    }
    patchedPushState = null;
    patchedReplaceState = null;
    restoreHistorySyncBridge = null;
  };
};

const subscribeToHistorySync = (onChange: () => void) => {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }

  ensureHistorySyncBridge();

  const listener = () => {
    try {
      onChange();
    } catch (e) {
      log.warn('App: fallback', e);
    }
  };

  historySyncListenerCount += 1;
  window.addEventListener(APP_HISTORY_SYNC_EVENT, listener);
  window.addEventListener('popstate', listener);

  return () => {
    window.removeEventListener(APP_HISTORY_SYNC_EVENT, listener);
    window.removeEventListener('popstate', listener);
    historySyncListenerCount = Math.max(0, historySyncListenerCount - 1);
    if (historySyncListenerCount === 0) {
      try {
        restoreHistorySyncBridge?.();
      } catch (e) {
        log.warn('App: cleanup', e);
      }
    }
  };
};

const getColdLoadOnboardingPathname = () => {
  try {
    return window.location?.pathname || '';
  } catch (_) {
    return '';
  }
};

try {
  _coldLoadSnapshot = readColdLoadOnboardingState(window.localStorage, getColdLoadOnboardingPathname());
  firstVisit = _coldLoadSnapshot.firstVisit;
} catch (_) {
  try {
    _coldLoadSnapshot = readColdLoadOnboardingState(window.sessionStorage, getColdLoadOnboardingPathname());
    firstVisit = _coldLoadSnapshot.firstVisit;
  } catch (__) {
    firstVisit = false;
    _coldLoadSnapshot = { firstVisit: false, shouldStartOnboarding: false };
  }
}

class App extends React.Component<AppProps> {
  _lastSyncedRouteHeadKey: string | null = null;
  unsubscribeHistorySync: (() => void) | null = null;
  stopAppLinks: (() => void) | null = null;

  readRouteHeadKey = () => {
    if (typeof window !== 'undefined' && window.location) {
      return `${window.location.pathname || ''}${window.location.search || ''}`;
    }
    return `${this.props.location?.pathname || ''}${this.props.location?.search || ''}`;
  };

  syncRouteHead = () => {
    try {
      const nextKey = this.readRouteHeadKey();
      if (nextKey === this._lastSyncedRouteHeadKey) return;
      syncPublicPageHead();
      this._lastSyncedRouteHeadKey = nextKey;
    } catch (e) {
      log.warn('App: fallback', e);
    }
  };

  didBrowserRouteChangeSinceRender = () => {
    if (typeof window === 'undefined' || !window.location) return false;
    const browserKey = `${window.location.pathname || ''}${window.location.search || ''}`;
    const propsKey = `${this.props.location?.pathname || ''}${this.props.location?.search || ''}`;
    return browserKey !== propsKey;
  };

  componentDidMount() {
    document.body.classList.add('index-page');

    if (_coldLoadSnapshot?.shouldStartOnboarding) {
      store.dispatch({ type: 'SET_ONBOARDING_STEP', payload: 1 });
    }

    // The page is running on a stand-in for blocked storage (storageFallback.ts): say what that costs. After the
    // toast host has subscribed.
    if (readBlockedStorage().length) {
      window.setTimeout(() => {
        showToast(
          tr(
            'This browser is blocking site data for Context Engine. You can sign in and answer, but you will be signed out, and answers you have not submitted will be lost, when this tab closes or reloads. Allow cookies for this site to stay signed in.',
          ),
          { kind: 'info', duration: 15000 },
        );
      }, 0);
    }

    // Dev/E2E-only agent interface (gated; no-op unless enabled). Vite folds
    // NODE_ENV, so production builds drop this import and the agent code.
    if (process.env.NODE_ENV !== 'production') {
      import('../utilities/ceAgent.js')
        .then(({ installCeAgent }) => installCeAgent())
        .catch((e) => log.warn('App: fallback', e));
    }
    this.stopAppLinks = listenForAppLinks();
    // React Router updates do not cover direct history.replaceState/pushState calls,
    // so bridge the History API back into the same head-sync path.
    this.unsubscribeHistorySync = subscribeToHistorySync(() => {
      this.forceUpdate();
      this.syncRouteHead();
    });
    if (this.didBrowserRouteChangeSinceRender()) {
      this.forceUpdate();
    }
    this.syncRouteHead();
  }

  componentDidUpdate(prevProps: AppProps) {
    if (
      prevProps.location?.pathname !== this.props.location?.pathname ||
      prevProps.location?.search !== this.props.location?.search
    ) {
      this.syncRouteHead();
    }
  }

  componentWillUnmount() {
    try {
      this.unsubscribeHistorySync?.();
      this.stopAppLinks?.();
    } catch (e) {
      log.warn('App: cleanup', e);
    }
    document.body.classList.remove('index-page');
  }

  render() {
    const location =
      typeof window !== 'undefined' && window.location
        ? {
            pathname: window.location.pathname || this.props.location?.pathname || '',
            search: window.location.search,
          }
        : this.props.location || { pathname: '', search: '' };

    const urlPath = (location.pathname || '').toString();
    const siteProps = {
      urlPath,
      search: location.search,
      firstVisit,
    };
    const shell = <AppShell path={urlPath} {...siteProps} />;
    const lookUp = sessionDirectoryEnabled() && directorySlug(urlPath, location.search || '');

    return (
      <WagmiConfig client={wagmiClient}>
        <AppQueryClientProvider>
          <WalletUiProvider chains={chains}>
            <Provider store={store}>
              <AppErrorBoundary>
                <CEToaster position="bottom-right" toastOptions={{ style: toastTheme }} />
                <AnswersHandoffArrival />
                <Routes>
                  <Route
                    path="*"
                    element={
                      <Suspense fallback={null}>
                        {lookUp ? (
                          <SessionDirectoryRoute path={urlPath} search={location.search}>
                            {shell}
                          </SessionDirectoryRoute>
                        ) : (
                          shell
                        )}
                      </Suspense>
                    }
                  />
                </Routes>
              </AppErrorBoundary>
            </Provider>
          </WalletUiProvider>
        </AppQueryClientProvider>
      </WagmiConfig>
    );
  }
}

export default withRouter(App);

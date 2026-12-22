/** @file Navbar.tsx */
import React, { Component } from 'react';

import styles from './Navbar.module.scss';
import Logo from 'assets/img/context_engine_logo.svg';

import AccountSectionRaw from './AccountSection';
import withRouter from '../HooksHOC/withRouterBridge';
import { createLogger } from 'utilities/logging.js';
import { buildPublicRoute, readPublicUrlBasePath, stripPublicUrlBasePath } from '../../utilities/ui/publicUrl.js';
import { tr } from '../../utilities/i18n/translate';

const uiLog = createLogger('ui');
const AccountSection = AccountSectionRaw as React.ComponentType<any>;

const getConfiguredBaseUrl = () => readPublicUrlBasePath() || '/';
// An image link, a picture kept with the session, or a path on this site; older configs may hold other text.
const IMAGE_SOURCE_RE = /^(?:https?:\/\/|data:image\/|blob:|\/(?!\/))/i;

const getInternalNavigationTarget = (target: string) => {
  if (!target) return null;

  if (typeof window === 'undefined') {
    return target.startsWith('/') ? target : null;
  }

  try {
    const resolvedTarget = new URL(target, window.location.origin);
    if (resolvedTarget.origin !== window.location.origin) return null;
    return `${resolvedTarget.pathname}${resolvedTarget.search}${resolvedTarget.hash}` || '/';
  } catch (_) {
    return target.startsWith('/') ? target : null;
  }
};

type NavbarProps = {
  location?: { pathname: string };
  loginComplete?: boolean;
  loginInProgress?: boolean;
  provider?: string | null;
  account?: string;
  sessionConfig?: unknown;
  /** The session's Logo, on the session's own pages, already resolved for display. */
  sessionLogo?: string;
  sendTestETH?: (amountToSend: unknown) => void;
  navigate?: (target: string) => void;
  history?: {
    push?: (target: string) => void;
  };
};

export class Navbar extends Component<NavbarProps, { failedLogo: string }> {
  // A session Logo that failed to load: the Context Engine logo shows instead, until the Logo changes.
  state = { failedLogo: '' };

  // A Logo that failed is tried again once the page shows another, or none.
  componentDidUpdate(prev: NavbarProps) {
    if (prev.sessionLogo !== this.props.sessionLogo && this.state.failedLogo) this.setState({ failedLogo: '' });
  }

  navigateWithWindow = (target: string) => {
    if (typeof window !== 'undefined' && window.location) {
      window.location.assign(target);
    }
  };

  logoClicked = () => {
    uiLog.log('logo clicked');
    const baseUrl = getConfiguredBaseUrl();
    const internalTarget = getInternalNavigationTarget(baseUrl);

    if (internalTarget) {
      if (typeof this.props.navigate === 'function') {
        this.props.navigate(internalTarget);
        return;
      }
      if (this.props.history && typeof this.props.history.push === 'function') {
        this.props.history.push(internalTarget);
        return;
      }
    }

    this.navigateWithWindow(baseUrl);
  };

  handleLogoLinkClick: React.MouseEventHandler<HTMLAnchorElement> = (event) => {
    event.preventDefault();
    this.logoClicked();
  };

  render() {
    // The session's Logo as AppShell resolved it, trimmed.
    const { loginComplete: loggedIn, sessionLogo: logo = '' } = this.props;
    const path = stripPublicUrlBasePath(this.props.location?.pathname);
    const showPrivacy = !loggedIn && (path === '/' || path === '/about' || path === '/about/');
    const showSessionLogo = IMAGE_SOURCE_RE.test(logo) && logo !== this.state.failedLogo;

    // One layout for both sign-in states; the ids give each its own sizes.
    return (
      <div id={loggedIn ? styles.navbarContainerLoggedIn : styles.navbarContainer}>
        <div id={loggedIn ? styles.navbarLogoColLoggedIn : styles.navbarLogoCol}>
          <a
            href={getConfiguredBaseUrl()}
            className={styles.logoHomeLink}
            aria-label={tr('Context Engine home')}
            onClick={this.handleLogoLinkClick}
          >
            {showSessionLogo ? (
              <img
                className={styles.sessionLogo}
                src={logo}
                alt=""
                data-testid="ce-session-logo"
                onError={() => this.setState({ failedLogo: logo })}
              />
            ) : (
              <img id={loggedIn ? styles.mainLogoLoggedIn : styles.mainLogo} src={Logo} alt="" aria-hidden="true" />
            )}
          </a>
        </div>
        <div id={loggedIn ? styles.accountSectionLoggedIn : styles.accountSection}>
          {showPrivacy && (
            <a
              className={styles.privacyLink}
              href={buildPublicRoute('/privacy/')}
              target="_blank"
              rel="noopener noreferrer"
            >
              {tr('Privacy')}
            </a>
          )}
          <AccountSection
            account={loggedIn ? this.props.account : undefined}
            provider={this.props.provider}
            loginComplete={loggedIn}
            loginInProgress={this.props.loginInProgress}
            sendTestETH={loggedIn ? this.props.sendTestETH : undefined}
            sessionConfig={this.props.sessionConfig}
          />
        </div>
      </div>
    );
  }
}

export default withRouter(Navbar);

// SPDX-License-Identifier: MPL-2.0

import React from 'react';
import { connect } from 'react-redux';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faGithub } from '@fortawesome/free-brands-svg-icons';
import { toggleLoginModal } from '../../actions/sessionStateActions.js';
import { PUBLIC_REPO_URL } from '../../variables/publicRepoMetadata.js';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { buildPublicRoute } from '../../utilities/ui/publicUrl.js';
import { getResolvedTheme, subscribeThemeChanges } from '../../utilities/ui/themeRuntime';
import { getThemeMetadata } from '../../utilities/ui/themeRegistry';

// CSS
import styles from './Footer.module.scss';

// reactstrap components
import { NavLink } from 'reactstrap';
import { tr } from '../../utilities/i18n/translate';

type FooterProps = {
  toggleLoginModal: (isOpen: boolean) => void;
  flowAtDocumentEnd?: boolean;
};

type FooterState = {
  isDesktopWindowTheme: boolean;
  startMenuOpen: boolean;
};

// A session page puts its own footer controls in both places, such as Feedback where the session takes it:
// the next item after the links, or, in a desktop-window theme, the taskbar, since its menu stays closed.
// Each stays mounted, so what a page put there survives a change of theme.
export const FOOTER_SESSION_ACTIONS_IDS = ['ce-footer-session-actions', 'ce-footer-session-taskbar'] as const;

const isDesktopWindowTheme = (themeId: string): boolean => getThemeMetadata(themeId).layoutProfile === 'desktop-window';

class Footer extends React.Component<FooterProps, FooterState> {
  private footerRef = React.createRef<HTMLElement>();

  private startButtonRef = React.createRef<HTMLButtonElement>();

  private unsubscribeThemeChanges: (() => void) | null = null;

  state: FooterState = {
    isDesktopWindowTheme: isDesktopWindowTheme(getResolvedTheme().id),
    startMenuOpen: false,
  };

  componentDidMount() {
    this.unsubscribeThemeChanges = subscribeThemeChanges((selection) => {
      this.setState({
        isDesktopWindowTheme: isDesktopWindowTheme(selection.id),
        startMenuOpen: false,
      });
    });
    document.addEventListener('pointerdown', this.handleDocumentPointerDown);
    document.addEventListener('keydown', this.handleDocumentKeyDown);
  }

  componentWillUnmount() {
    this.unsubscribeThemeChanges?.();
    document.removeEventListener('pointerdown', this.handleDocumentPointerDown);
    document.removeEventListener('keydown', this.handleDocumentKeyDown);
  }

  closeStartMenu = (restoreFocus = false) => {
    if (!this.state.startMenuOpen) return;
    this.setState({ startMenuOpen: false }, () => {
      if (restoreFocus) this.startButtonRef.current?.focus();
    });
  };

  handleDocumentPointerDown = (event: PointerEvent) => {
    if (!this.state.startMenuOpen || this.footerRef.current?.contains(event.target as Node)) return;
    this.closeStartMenu();
  };

  handleDocumentKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !this.state.startMenuOpen) return;
    event.preventDefault();
    this.closeStartMenu(true);
  };

  toggleStartMenu = () => {
    this.setState(
      ({ startMenuOpen }) => ({ startMenuOpen: !startMenuOpen }),
      () => {
        if (!this.state.startMenuOpen) return;
        this.footerRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
      },
    );
  };

  clickedSettingsLink = (e: React.MouseEvent<HTMLElement>) => {
    e.preventDefault();
    this.closeStartMenu();
    this.props.toggleLoginModal(true);
  };

  clickedAboutLink = () => this.closeStartMenu();

  clickedDocsLink = () => this.closeStartMenu();

  render() {
    const footerPlacement = this.props.flowAtDocumentEnd ? 'document-end' : 'theme-default';
    const { isDesktopWindowTheme, startMenuOpen } = this.state;
    const menuRole = isDesktopWindowTheme ? 'menu' : undefined;
    const menuItemRole = isDesktopWindowTheme ? 'menuitem' : undefined;
    const policyLinks = [
      { href: '/privacy/', label: tr('Privacy') },
      { href: '/terms/', label: tr('Terms') },
    ].map(({ href, label }) => {
      const link = (
        <a
          key={href}
          href={buildPublicRoute(href)}
          target="_blank"
          rel="noopener noreferrer"
          role={menuItemRole}
          className={isDesktopWindowTheme ? styles.footerLink : styles.policyLink}
          onClick={() => this.closeStartMenu()}
        >
          {label}
        </a>
      );
      return isDesktopWindowTheme ? <li key={href}>{link}</li> : link;
    });

    return (
      <>
        <footer
          ref={this.footerRef}
          className={`footer footer-simple ${styles.footer} ${
            this.props.flowAtDocumentEnd ? styles.footerDocumentEnd : ''
          }`}
          data-ce-footer-placement={footerPlacement}
        >
          <button
            ref={this.startButtonRef}
            type="button"
            className={styles.startButton}
            onClick={this.toggleStartMenu}
            aria-expanded={startMenuOpen}
            aria-controls="ce-footer-start-menu"
            aria-haspopup="menu"
            aria-label={tr('Open Start menu')}
            data-testid={E2E_TESTIDS.FOOTER_START_BUTTON}
            hidden={!isDesktopWindowTheme}
          >
            <span className={styles.startIcon} aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
            </span>
          </button>
          <nav
            id="ce-footer-start-menu"
            className={`${styles.startMenu} ${startMenuOpen ? styles.startMenuOpen : ''}`}
            aria-label={isDesktopWindowTheme ? tr('Start menu') : tr('Footer navigation')}
            role={menuRole}
            data-testid={E2E_TESTIDS.FOOTER_START_MENU}
            hidden={isDesktopWindowTheme && !startMenuOpen}
          >
            <ul>
              <li>
                <NavLink
                  data-app-link
                  href={buildPublicRoute('/new')}
                  className={styles.footerLink}
                  role={menuItemRole}
                  onClick={() => this.closeStartMenu()}
                >
                  {tr('NEW')}
                </NavLink>
              </li>
              <li>
                <NavLink
                  // href="https://docsend.com/view/28x54q8ez7pccsqq"
                  // target="_blank"
                  data-app-link
                  href={buildPublicRoute('/about')}
                  onClick={this.clickedAboutLink}
                  className={styles.footerLink}
                  role={menuItemRole}
                >
                  {tr('ABOUT')}
                </NavLink>
              </li>
              <li>
                <NavLink
                  data-app-link
                  href={buildPublicRoute('/posts')}
                  className={styles.footerLink}
                  role={menuItemRole}
                  onClick={() => this.closeStartMenu()}
                >
                  {tr('POSTS')}
                </NavLink>
              </li>
              <li>
                <NavLink
                  href=""
                  target=""
                  onClick={this.clickedSettingsLink}
                  className={styles.footerLink}
                  role={menuItemRole}
                >
                  {tr('SETTINGS')}
                </NavLink>
              </li>
              {/* <li>
                  <NavLink
                    href=""
                    target="_blank"
                    className={`ml-1 ${styles.footerLink}`}
                  >
                    CONTACT
                    </NavLink>
                </li> */}
              <li>
                <NavLink
                  data-app-link
                  href={buildPublicRoute('/docs')}
                  onClick={this.clickedDocsLink}
                  className={`ml-1 ${styles.footerLink}`}
                  role={menuItemRole}
                >
                  {tr('DOCS')}
                </NavLink>
              </li>
              {isDesktopWindowTheme && policyLinks}
              <li id={FOOTER_SESSION_ACTIONS_IDS[0]} className={styles.sessionActions} hidden={isDesktopWindowTheme} />
            </ul>
          </nav>
          <div id={FOOTER_SESSION_ACTIONS_IDS[1]} className={styles.sessionActions} hidden={!isDesktopWindowTheme} />
          <div className={styles.copyright}>
            {!isDesktopWindowTheme && <span className={styles.policyLinks}>{policyLinks}</span>}
            <span className="copyright-link" data-testid="ce-footer-brand-attribution">
              <span className={styles.copyrightContent}>
                {/* One link, its words and icon together, to Context Engine's repository; Classic 95's taskbar shows
                    only the icon. Its name starts with the words it shows. */}
                <a
                  href={PUBLIC_REPO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.githubLink}
                  data-testid="ce-footer-link-github"
                  aria-label={tr('Agalmic Software: view Context Engine on GitHub')}
                  title={tr('Agalmic Software: view Context Engine on GitHub')}
                >
                  {/* i18n-ignore: company name */}
                  <span className={styles.copyrightText}>Agalmic Software</span>
                  <FontAwesomeIcon icon={faGithub} className={styles.githubIcon} />
                </a>
              </span>
            </span>
          </div>
        </footer>
      </>
    );
  }
}

export default connect(null, { toggleLoginModal })(Footer);

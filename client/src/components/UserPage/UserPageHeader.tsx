import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faBookmark,
  faCheck,
  faChevronDown,
  faChevronUp,
  faCopy,
  faExclamationTriangle,
  faExternalLinkAlt,
  faPen,
  faSpinner,
  faUser,
} from '@fortawesome/free-solid-svg-icons';

import { AccountMenu, AccountMenuRow } from '../Account/AccountMenu';
import CETooltip from '../Shared/CETooltip';
import { AnalyzeLinkArrival, AnalyzeMeButton } from './UserPageAnalyzeLinkControls';
import styles from './UserPage.module.scss';
import { tr } from '../../utilities/i18n/translate';

type UserPageAnalyzeButtonDisplayState = {
  ariaBusy?: React.AriaAttributes['aria-busy'];
  disabled?: boolean;
  label?: React.ReactNode;
  shouldRenderAnalyzing?: boolean;
  title?: string;
};

type UserPageBookmarkButtonDisplayState = {
  ariaLabel?: string;
  iconStyle?: React.CSSProperties;
  title?: string;
};

type UserPageCompareButtonDisplayState = {
  disabled?: boolean;
  shouldRenderCollapseClosedIcon?: boolean;
  shouldRenderCollapseOpenIcon?: boolean;
  title?: string;
};

type UserPageCopyIconDisplayState = {
  copiedIconStyle?: React.CSSProperties;
  defaultIconStyle?: React.CSSProperties;
};

type UserPageHeaderActionVisibility = {
  showBookmarkButton?: boolean;
  showBookmarksLink?: boolean;
  showCopyAddressButton?: boolean;
  showExplorerLink?: boolean;
  showNicknameEditor?: boolean;
  showSimulatedBadge?: boolean;
};

type UserPageInlineEnteredIndicatorDisplayState = {
  shouldRenderEnteredIndicator?: boolean;
};

type UserPageUsernameErrorDisplayState = {
  shouldRenderUsernameError?: boolean;
  usernameErrorText?: React.ReactNode;
};

type UserPageAvatarDisplayState = {
  avatarStyle?: React.CSSProperties;
};

type UserPageHeaderProps = {
  addressDisplay: React.ReactNode;
  /** The account dialog's own rows (Bookmarks, Your AI agent, Disconnect), after this page's two. */
  accountMenuRows?: React.ReactNode;
  /** The account dialog's own line beneath the address: how this account signs in. */
  accountNote?: React.ReactNode;
  /** Your private label for someone else's account, shown beside their name: 'your label' when it stands in for it. */
  privateLabelTag?: string;
  /** Where your own username is saved: the session's store, or only this device. */
  usernameSavedTo?: 'session' | 'device';
  analyzeButtonDisplayState: UserPageAnalyzeButtonDisplayState;
  /** Whether my answers have finished loading, for an Analyze that "Analyze me" starts on arrival. */
  analyzeLinkReady?: boolean;
  analyzeLinkArriving?: boolean;
  onAnalyzeLinkOpened?: () => void;
  avatarDisplayState: UserPageAvatarDisplayState;
  bookmarkButtonDisplayState: UserPageBookmarkButtonDisplayState;
  bookmarksHref: string;
  compareButtonDisplayState: UserPageCompareButtonDisplayState;
  copyIconDisplayState: UserPageCopyIconDisplayState;
  /** The link the account dialog's "Analyze me" opens; '' where the button is not offered. */
  analyzeLinkHref?: string;
  explorerUrl?: string | null;
  headerActionVisibility: UserPageHeaderActionVisibility;
  headerBookmarkClassName: string;
  isEditingUsername?: boolean;
  isOwner?: boolean;
  minimized?: boolean;
  nicknameEnteredIndicatorDisplayState: UserPageInlineEnteredIndicatorDisplayState;
  nicknameInput?: string;
  onAnalyzeUser: (event?: React.MouseEvent<HTMLButtonElement>) => void;
  onBookmark: React.MouseEventHandler<HTMLButtonElement>;
  onCollapseToggle: React.MouseEventHandler<HTMLButtonElement>;
  onCopyAddress: React.MouseEventHandler<HTMLButtonElement>;
  onNicknameBlur: React.FocusEventHandler<HTMLInputElement>;
  onNicknameChange: React.ChangeEventHandler<HTMLInputElement>;
  onNicknameEdit: React.MouseEventHandler<HTMLButtonElement>;
  onNicknameKeyDown: React.KeyboardEventHandler<HTMLInputElement>;
  onUsernameBlur: React.FocusEventHandler<HTMLInputElement>;
  onUsernameChange: React.ChangeEventHandler<HTMLInputElement>;
  onUsernameEdit: React.MouseEventHandler<HTMLButtonElement>;
  onUsernameKeyDown: React.KeyboardEventHandler<HTMLInputElement>;
  showPen?: boolean;
  showUsernameButton?: boolean;
  username?: string;
  usernameEnteredIndicatorDisplayState: UserPageInlineEnteredIndicatorDisplayState;
  usernameErrorDisplayState: UserPageUsernameErrorDisplayState;
};

// A label set on someone else's account is only this browser's note, never their name.
const PRIVATE_LABEL_NOTE = tr(
  "Your private label for this account. Only you see it, on this device; it isn't their name.",
);

const UserPageHeader = ({
  addressDisplay,
  accountMenuRows = null,
  accountNote = null,
  privateLabelTag = '',
  usernameSavedTo = 'device',
  analyzeButtonDisplayState,
  analyzeLinkReady = false,
  analyzeLinkArriving = false,
  onAnalyzeLinkOpened,
  avatarDisplayState,
  bookmarkButtonDisplayState,
  bookmarksHref,
  compareButtonDisplayState,
  copyIconDisplayState,
  analyzeLinkHref = '',
  explorerUrl,
  headerActionVisibility,
  headerBookmarkClassName,
  isEditingUsername = false,
  isOwner = false,
  minimized = false,
  nicknameEnteredIndicatorDisplayState,
  nicknameInput = '',
  onAnalyzeUser,
  onBookmark,
  onCollapseToggle,
  onCopyAddress,
  onNicknameBlur,
  onNicknameChange,
  onNicknameEdit,
  onNicknameKeyDown,
  onUsernameBlur,
  onUsernameChange,
  onUsernameEdit,
  onUsernameKeyDown,
  showPen = false,
  showUsernameButton = false,
  username = '',
  usernameEnteredIndicatorDisplayState,
  usernameErrorDisplayState,
}: UserPageHeaderProps): React.ReactElement => (
  <div className={styles.header}>
    <div className={styles.addressAndActionsContainer}>
      <div className={styles.userInfo}>
        <div className={styles.avatarContainer}>
          <div
            className={styles.avatar}
            style={avatarDisplayState.avatarStyle}
            aria-label={tr('User avatar')}
            role="img"
          ></div>
        </div>
        <div className={minimized ? styles.addressColumn : `${styles.addressColumn} ${styles.addressRow}`}>
          <h1 id={styles.userPageAddress}>
            {addressDisplay}
            {privateLabelTag && (
              <span className={styles.privateLabelTag} title={PRIVATE_LABEL_NOTE}>
                <span className={styles.visuallyHidden}>, </span>
                {privateLabelTag}
              </span>
            )}
            {showPen && (
              <button
                onClick={onNicknameEdit}
                className={styles.copyButton}
                data-ce-control-appearance="frameless"
                aria-label={tr('Edit private label')}
                title={PRIVATE_LABEL_NOTE}
              >
                <FontAwesomeIcon icon={faPen} />
              </button>
            )}
            {headerActionVisibility.showSimulatedBadge && (
              <span className={styles.simulatedBadge} id="simulatedUserTooltip">
                <FontAwesomeIcon icon={faExclamationTriangle} />
              </span>
            )}
            {headerActionVisibility.showSimulatedBadge && (
              <CETooltip placement="right" target="simulatedUserTooltip">
                {tr('This is a simulated user whose answers are generated based on documents.')}
              </CETooltip>
            )}
            {headerActionVisibility.showCopyAddressButton && (
              <button
                onClick={onCopyAddress}
                className={styles.copyButton}
                data-ce-control-appearance="frameless"
                aria-label={tr('Copy address')}
              >
                <FontAwesomeIcon icon={faCheck} style={copyIconDisplayState.copiedIconStyle} />
                <FontAwesomeIcon icon={faCopy} style={copyIconDisplayState.defaultIconStyle} />
              </button>
            )}
            {headerActionVisibility.showExplorerLink && (
              <a
                href={explorerUrl || undefined}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.expandButton}
                data-ce-control-appearance="frameless"
                aria-label={tr('View address on explorer')}
                title={tr('View address on explorer')}
              >
                <FontAwesomeIcon icon={faExternalLinkAlt} />
              </a>
            )}
            {headerActionVisibility.showBookmarkButton && (
              <button
                onClick={onBookmark}
                className={headerBookmarkClassName}
                data-ce-control-appearance="frameless"
                style={bookmarkButtonDisplayState.iconStyle}
                aria-label={bookmarkButtonDisplayState.ariaLabel}
                title={bookmarkButtonDisplayState.title}
              >
                <FontAwesomeIcon icon={faBookmark} />
              </button>
            )}
          </h1>
          {accountNote}
          {/* On the full profile, "Set username" and "Bookmarks" stand right beside the address, one over the other. */}
          {!minimized && (showUsernameButton || headerActionVisibility.showBookmarksLink) && (
            <div className={styles.identityActions}>
              {showUsernameButton && (
                <button
                  type="button"
                  onClick={onUsernameEdit}
                  className={styles.identityActionButton}
                  title={
                    usernameSavedTo === 'session'
                      ? tr('Your name in this session')
                      : tr('Your username, saved on this device only')
                  }
                >
                  {username.trim() ? tr('Change username') : tr('Set username')}
                </button>
              )}
              {headerActionVisibility.showBookmarksLink && (
                <a href={bookmarksHref} className={styles.identityActionButton} data-ce-control-appearance="raised">
                  {tr('My Bookmarks')}
                </a>
              )}
            </div>
          )}
        </div>

        {headerActionVisibility.showNicknameEditor && (
          <div className={styles.usernameInline}>
            <input
              type="text"
              value={nicknameInput || ''}
              onChange={onNicknameChange}
              onBlur={onNicknameBlur}
              onKeyDown={onNicknameKeyDown}
              placeholder={tr('private label')}
              aria-label={tr('Private label')}
              aria-describedby="ce-private-label-note"
              autoFocus
            />
            {nicknameEnteredIndicatorDisplayState.shouldRenderEnteredIndicator && (
              <button
                type="button"
                className={styles.usernameCheck}
                tabIndex={-1}
                aria-hidden="true"
                title={tr('Label entered')}
                disabled
              >
                <FontAwesomeIcon icon={faCheck} />
              </button>
            )}
          </div>
        )}
        {headerActionVisibility.showNicknameEditor && (
          <span id="ce-private-label-note" className={styles.usernameHint}>
            {tr('Only you see this, on this device')}
          </span>
        )}

        {isOwner && isEditingUsername && (
          <div className={styles.usernameInline}>
            <input
              type="text"
              value={username}
              onChange={onUsernameChange}
              onBlur={onUsernameBlur}
              onKeyDown={onUsernameKeyDown}
              placeholder={tr('set username')}
              aria-label={tr('Set username')}
              aria-describedby="ce-username-note"
              autoFocus
            />
            {usernameEnteredIndicatorDisplayState.shouldRenderEnteredIndicator && (
              <button
                type="button"
                className={styles.usernameCheck}
                tabIndex={-1}
                aria-hidden="true"
                title={tr('Username entered')}
                disabled
              >
                <FontAwesomeIcon icon={faCheck} />
              </button>
            )}
          </div>
        )}
        {isOwner && isEditingUsername && (
          <span id="ce-username-note" className={styles.usernameHint}>
            {usernameSavedTo === 'session' ? tr('Shown to people in this session') : tr('Saved on this device only')}
          </span>
        )}
      </div>

      {!minimized && (
        <div className={styles.headerActionsRight}>
          {usernameErrorDisplayState.shouldRenderUsernameError && (
            <span className={styles.error}>{usernameErrorDisplayState.usernameErrorText}</span>
          )}

          <button
            onClick={onCollapseToggle}
            className={styles.collapseButton}
            disabled={compareButtonDisplayState.disabled}
            title={compareButtonDisplayState.title}
          >
            {tr('Compare')}{' '}
            {compareButtonDisplayState.shouldRenderCollapseOpenIcon && <FontAwesomeIcon icon={faChevronUp} />}
            {compareButtonDisplayState.shouldRenderCollapseClosedIcon && <FontAwesomeIcon icon={faChevronDown} />}
          </button>

          <AnalyzeLinkArrival
            ready={!!isOwner && analyzeLinkReady && !analyzeButtonDisplayState.disabled}
            arriving={analyzeLinkArriving}
            stuck={!!isOwner && analyzeLinkReady && analyzeButtonDisplayState.disabled}
            onStart={() => onAnalyzeUser()}
          >
            {(starting, startedByHand) => {
              // After "Analyze me" the button says Analyze is on its way, so the wait for answers reads as one.
              const waiting = starting && !analyzeButtonDisplayState.shouldRenderAnalyzing;
              return (
                <button
                  onClick={(event) => {
                    startedByHand();
                    onAnalyzeUser(event);
                  }}
                  className={styles.analyzeButton}
                  disabled={analyzeButtonDisplayState.disabled}
                  aria-busy={waiting ? 'true' : analyzeButtonDisplayState.ariaBusy}
                  title={waiting ? tr('Starts when your answers have loaded') : analyzeButtonDisplayState.title}
                >
                  {waiting || analyzeButtonDisplayState.shouldRenderAnalyzing ? (
                    <>
                      <FontAwesomeIcon icon={faSpinner} spin />
                      {/* i18n-ignore: spacing only */}
                      &nbsp;{waiting ? tr('Starting') : analyzeButtonDisplayState.label}
                    </>
                  ) : (
                    analyzeButtonDisplayState.label
                  )}
                </button>
              );
            }}
          </AnalyzeLinkArrival>
        </div>
      )}

      {minimized && (
        <div className={styles.headerActionsRight}>
          {usernameErrorDisplayState.shouldRenderUsernameError && (
            <span className={styles.error}>{usernameErrorDisplayState.usernameErrorText}</span>
          )}
        </div>
      )}

      {/* The account dialog's list: this page's two actions, then the dialog's own rows. */}
      {minimized && (
        <AccountMenu>
          {analyzeLinkHref ? <AnalyzeMeButton href={analyzeLinkHref} onOpened={onAnalyzeLinkOpened} /> : null}
          {showUsernameButton && (
            <AccountMenuRow
              icon={faUser}
              onClick={onUsernameEdit}
              title={
                usernameSavedTo === 'session'
                  ? tr('Your name in this session')
                  : tr('Your username, saved on this device only')
              }
            >
              {username.trim() ? tr('Change username') : tr('Set username')}
            </AccountMenuRow>
          )}
          {accountMenuRows}
        </AccountMenu>
      )}
    </div>
  </div>
);

export default UserPageHeader;

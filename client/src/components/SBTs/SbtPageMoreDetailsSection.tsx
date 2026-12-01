import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronDown, faChevronUp } from '@fortawesome/free-solid-svg-icons';

import styles from './SBTPage.module.scss';
import { tr } from '../../utilities/i18n/translate';

type SbtPageSectionToggleState = {
  isOpen?: boolean;
  shouldRenderClosedIcon?: boolean;
  shouldRenderOpenIcon?: boolean;
};

type SbtPageMoreDetailsSectionProps = {
  onToggle?: React.MouseEventHandler<HTMLHeadingElement>;
  relevantInfo?: React.ReactNode;
  sectionHeaderClassName?: string;
  toggleState?: SbtPageSectionToggleState;
};

const SbtPageMoreDetailsSection = ({
  onToggle,
  relevantInfo = null,
  sectionHeaderClassName,
  toggleState = {},
}: SbtPageMoreDetailsSectionProps): React.ReactElement => (
  <div className={styles.moreDetailsSection}>
    <h2 className={sectionHeaderClassName} onClick={onToggle}>
      {tr('MORE')} {toggleState.shouldRenderOpenIcon && <FontAwesomeIcon icon={faChevronUp} />}
      {toggleState.shouldRenderClosedIcon && <FontAwesomeIcon icon={faChevronDown} />}
    </h2>
    {toggleState.isOpen && relevantInfo}
  </div>
);

export default SbtPageMoreDetailsSection;

import React from 'react';
import { FormGroup, Input, Label } from 'reactstrap';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import {
  SESSION_COLOR_SCHEME_REGISTRY,
  getSessionColorScheme,
  normalizeSessionColorSchemeId,
} from '../../utilities/ui/sessionColorSchemes';
import CollapsibleFieldGroup from './CollapsibleFieldGroup';
import styles from './SessionWizard.module.scss';
import { tr } from '../../utilities/i18n/translate';

export interface SessionColorSchemeFieldProps {
  isCollapsed: boolean;
  value?: { colorSchemeId?: string } | null;
  onChange: (value: { colorSchemeId: string }) => void;
  onToggleCollapsed: () => void;
}

const SessionColorSchemeField = ({
  isCollapsed,
  value,
  onChange,
  onToggleCollapsed,
}: SessionColorSchemeFieldProps): React.ReactElement => {
  const colorSchemeId = normalizeSessionColorSchemeId(value?.colorSchemeId);
  const scheme = getSessionColorScheme(colorSchemeId);

  return (
    <CollapsibleFieldGroup
      title={tr('Session colors')}
      isCollapsed={isCollapsed}
      onToggleCollapsed={onToggleCollapsed}
      toggleAriaLabel={
        isCollapsed
          ? tr('{label} expand', { label: tr('Session colors') })
          : tr('{label} collapse', { label: tr('Session colors') })
      }
    >
      <FormGroup>
        <Label for="ce-session-color-scheme">{tr('Color scheme')}</Label>
        <Input
          id="ce-session-color-scheme"
          type="select"
          value={colorSchemeId}
          data-testid={E2E_TESTIDS.WIZARD_SESSION_COLOR_SCHEME}
          onChange={(event) => onChange({ colorSchemeId: normalizeSessionColorSchemeId(event.target.value) })}
        >
          {SESSION_COLOR_SCHEME_REGISTRY.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </Input>
        <div className={styles.helperText}>
          {tr('Choose the accent colors used for this session. This does not change your app theme.')}
        </div>
      </FormGroup>

      <div
        className={styles.sessionColorPreview}
        data-testid={E2E_TESTIDS.WIZARD_SESSION_COLOR_PREVIEW}
        data-ce-session-color-scheme={colorSchemeId}
        data-ce-color-scheme-id={colorSchemeId}
        role="img"
        aria-label={tr('Color scheme preview: {scheme}', { scheme: scheme.label })}
      >
        <div className={styles.sessionColorPreviewCaption}>{tr('Color scheme preview')}</div>
        <div className={styles.sessionColorPreviewTitle}>{tr('Sample session')}</div>
        <div className={styles.sessionColorPreviewBody}>
          <span className={styles.sessionColorPreviewChip}>{tr('Session chip')}</span>
          <span className={styles.sessionColorPreviewText}>{tr('Readable session text')}</span>
          <span className={styles.sessionColorPreviewAction}>{tr('Accent action')}</span>
        </div>
      </div>
    </CollapsibleFieldGroup>
  );
};

export default SessionColorSchemeField;

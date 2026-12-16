import { validInterviewSettings } from '../../../../shared/interviewSettings.mjs';
import { tr } from '../../utilities/i18n/translate';

// A missing sharing preference means "on" in saved sessions. Only Create supplies
// the new default, leaving invalid inputs intact for the existing validation.
export const withNewSessionInterviewDefaults = (value: unknown) => {
  if (value !== undefined && (!value || typeof value !== 'object' || Array.isArray(value))) return value;
  const next = { researchEnabled: false, shareDraftChangesByDefault: false, ...value };
  if (!next.researchEnabled && next.shareDraftChangesByDefault === true) next.shareDraftChangesByDefault = false;
  return next;
};

export const getSessionWizardInterviewValidationError = (value: unknown): string => {
  if (value === undefined) return '';
  if (!value || typeof value !== 'object' || Array.isArray(value)) return tr('Check the interview settings.');
  const settings = value as Record<string, unknown>;
  if (settings.openingMode === 'owner' && !String(settings.openingPrompt || '').trim()) {
    return tr('Enter an owner opening question, or choose an automatically generated opening.');
  }
  return validInterviewSettings(settings) ? '' : tr('Check the interview settings and prompt lengths.');
};

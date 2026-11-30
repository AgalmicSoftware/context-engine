import { validInterviewSettings } from '../../../../shared/interviewSettings.mjs';
import { tr } from '../../utilities/i18n/translate';

export const getSessionWizardInterviewValidationError = (value: unknown): string => {
  if (value === undefined) return '';
  if (!value || typeof value !== 'object' || Array.isArray(value)) return tr('Check the interview settings.');
  const settings = value as Record<string, unknown>;
  if (settings.openingMode === 'owner' && !String(settings.openingPrompt || '').trim()) {
    return tr('Enter an owner opening question, or choose an automatically generated opening.');
  }
  return validInterviewSettings(settings) ? '' : tr('Check the interview settings and prompt lengths.');
};

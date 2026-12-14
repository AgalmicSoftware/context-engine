import { mergeSurveySnapshot } from '../../../../shared/questions/surveySnapshot.mjs';
import { tr } from '../i18n/translate';

type Payload = Record<string, unknown>;

export function mergeSurveyResponseSnapshot(stored: unknown, submitted: Payload, changedRows: Payload[]): Payload {
  return mergeSurveySnapshot(stored, submitted, changedRows, {
    incomplete: tr('The stored survey response is not a complete response container.'),
    invalid: tr('The stored survey response has an invalid answer row.'),
    duplicate: tr('The stored survey response has duplicate answer rows.'),
    missing: tr('A submitted answer is missing its question ID.'),
  });
}

import { tr } from '../i18n/translate';

export const QUESTION_TYPE_CHOICES = Object.freeze([
  { value: 'binary', label: tr('Agree or disagree') },
  { value: 'freeform', label: tr('Open answer') },
  { value: 'rating', label: tr('Rating') },
  { value: 'multichoice', label: tr('Multiple choice') },
  { value: 'quadratic', label: tr('Quadratic vote') },
]);

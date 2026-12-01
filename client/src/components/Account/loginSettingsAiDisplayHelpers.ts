import { toStr } from '../../utilities/shared/primitives.js';
import { tr } from '../../utilities/i18n/translate';

export type LoginSettingsAiTaskReasoningRow = {
  key: string;
  label: string;
  hint: string;
};

const LOGIN_SETTINGS_AI_PROVIDER_LABELS: Record<string, string> = Object.freeze({
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  openrouter: 'OpenRouter',
  custom: tr('Custom RPC'),
  local: tr('Local'),
});

export const LOGIN_SETTINGS_AI_REASONING_LEVELS = Object.freeze(['low', 'medium', 'high']);

export const LOGIN_SETTINGS_AI_TASK_REASONING_ROWS: readonly LoginSettingsAiTaskReasoningRow[] = Object.freeze([
  { key: 'generate', label: tr('Question Generation'), hint: tr('Default: low for speed.') },
  { key: 'rewrite', label: tr('AI Rewrite'), hint: tr('Uses the global setting unless overridden.') },
  { key: 'summarize', label: tr('Analysis / Summarize'), hint: tr('Uses the global setting unless overridden.') },
  { key: 'rank', label: tr('Filter Ranking'), hint: tr('Uses the global setting unless overridden.') },
]);

export const formatLoginSettingsAiProviderLabel = (provider: unknown = ''): string => {
  const key = toStr(provider).toLowerCase();
  return LOGIN_SETTINGS_AI_PROVIDER_LABELS[key] || key;
};

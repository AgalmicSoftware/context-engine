import { SESSION_AGENT_LIMITS } from '@ce-shared/sessionAgent.mjs';

// The docs text is built once, when its module loads, in the language the page opened in.
const docsTextIn = (language: string): string => {
  let text = '';
  jest.isolateModules(() => {
    const { activateCatalogue } = require('../../utilities/i18n/translate');
    activateCatalogue(language, {});
    text = JSON.stringify(require('./docsContent').SESSION_AGENT_TOPICS);
  });
  return text;
};

describe('docs content', () => {
  it("writes the Session Agent's word limit the way the page's language writes numbers", () => {
    const { answerWords } = SESSION_AGENT_LIMITS;
    expect(docsTextIn('en')).toContain(`at most ${answerWords.toLocaleString('en')} words`);
    // An empty catalogue keeps the English sentence, so only the number's form changes.
    expect(docsTextIn('ru')).toContain(`at most ${answerWords.toLocaleString('ru')} words`);
  });
});

import { encodeSessionTemplateLink } from '@ce-shared/sessionTemplateLink.mjs';
import { SESSION_TEMPLATE_FORMAT } from '@ce-shared/sessionTemplate.mjs';

import { buildSessionSetupKickoff } from './sessionSetupKickoff';
import { readSetupAddressChoices, setupPageUrl } from './setupAddressChoices';

const open = (address: string) => window.history.pushState({}, '', address);

describe('setupAddressChoices', () => {
  afterEach(() => open('/'));

  it('reads the choices an address asks for, and no other value of theirs', () => {
    expect(readSetupAddressChoices('?answerStore=coordinator-v1&answersPull=off')).toEqual({
      answerStore: 'coordinator-v1',
      answersPull: 'off',
    });
    expect(readSetupAddressChoices('?answerStore=other&answersPull=maybe')).toEqual({});
    expect(readSetupAddressChoices('')).toEqual({});
  });

  it('gives the plain set-up address when nothing is asked', () => {
    open('/new?utm=mail');
    expect(setupPageUrl()).toBe(`${window.location.origin}/new`);
  });

  it('keeps the coordinator store through a share link', async () => {
    open('/new?answerStore=coordinator-v1&answersPull=on&utm=mail');
    const made = await encodeSessionTemplateLink({ format: SESSION_TEMPLATE_FORMAT, sessionName: 'Team day' });
    expect(made.ok).toBe(true);
    // Copy share link joins the page's address and the template's fragment.
    const link = `${setupPageUrl()}${made.ok ? made.fragment : ''}`;
    expect(link).toMatch(/\/new\?answerStore=coordinator-v1&answersPull=on#template=/);

    open('/');
    open(link);
    expect(readSetupAddressChoices()).toEqual({ answerStore: 'coordinator-v1', answersPull: 'on' });
  });

  it('keeps the coordinator store through the link Set up with AI asks for', () => {
    open('/new?answerStore=coordinator-v1');
    const prompt = buildSessionSetupKickoff({ setupUrl: setupPageUrl() });
    const link = prompt.match(/target (\S+#setup=)ENCODED/)?.[1] || '';
    expect(link).toBe(`${window.location.origin}/new?answerStore=coordinator-v1#setup=`);

    open('/');
    open(`${link}abc`);
    expect(readSetupAddressChoices()).toEqual({ answerStore: 'coordinator-v1' });
  });
});

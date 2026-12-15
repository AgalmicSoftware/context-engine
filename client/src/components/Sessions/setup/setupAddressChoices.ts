// Two choices have no control on the set-up page yet and are asked for in its
// address: `/new?answerStore=coordinator-v1` and `/new?answersPull=on|off`.
// A link back to the page has to carry them, or the session it makes loses them.
export const ANSWER_STORE_COORDINATOR = 'coordinator-v1';

export type SetupAddressChoices = { answerStore?: typeof ANSWER_STORE_COORDINATOR; answersPull?: 'on' | 'off' };

const currentSearch = (): string => (typeof window === 'undefined' ? '' : window.location.search);

/** The choices an address asks for; any other value of theirs asks for nothing. */
export const readSetupAddressChoices = (search: string = currentSearch()): SetupAddressChoices => {
  const asked = new URLSearchParams(search);
  const answersPull = asked.get('answersPull');
  return {
    ...(asked.get('answerStore') === ANSWER_STORE_COORDINATOR ? { answerStore: ANSWER_STORE_COORDINATOR } : {}),
    ...(answersPull === 'on' || answersPull === 'off' ? { answersPull } : {}),
  };
};

/** The choices this address asks for, as the query of an address that leads back to the set-up page. */
export const setupAddressQuery = (): string => {
  const query = new URLSearchParams(readSetupAddressChoices()).toString();
  return query ? `?${query}` : '';
};

/** The set-up page's own address with the choices this one asks for, for links that come back to it. */
export const setupPageUrl = (): string =>
  typeof window === 'undefined' ? '/new' : `${window.location.origin}/new${setupAddressQuery()}`;

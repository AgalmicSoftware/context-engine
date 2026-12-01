import { useId } from 'react';
import { UncontrolledTooltip } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faQuestionCircle } from '@fortawesome/free-solid-svg-icons';

import type { ContextCard } from '@ce-shared/contextCards.mjs';
import css from './ContextCard.module.scss';
import { tr } from '../../utilities/i18n/translate';

const WRITERS: Record<ContextCard['by'], string> = {
  ai: tr('Written by the session’s AI.'),
  admin: tr('Written by an admin.'),
  adder: tr('Written by whoever added it.'),
};

/** What a card says beyond its tags, for the "?": its summary, the names it gives, and who wrote it. */
export const describeContextCard = (card: ContextCard): string =>
  [card.summary, card.names.length ? tr('Names: {names}.', { names: card.names.join(', ') }) : '', WRITERS[card.by]]
    .filter(Boolean)
    .join(' ');

type Props = { card?: ContextCard | null; title: string };

// A source's topic tags as chips, with its summary behind a "?". A source
// without a card shows nothing, as before cards.
const ContextCardChips = ({ card, title }: Props) => {
  const id = `ce-context-card-${useId().replace(/:/g, '')}`;
  if (!card) return null;
  const about = describeContextCard(card);
  return (
    <ul className={css.card} aria-label={tr('Topics of {name}', { name: title })} data-testid="ce-context-card">
      {card.tags.map((tag) => (
        <li key={tag} className={css.chip}>
          {tag}
        </li>
      ))}
      <li>
        <button
          type="button"
          id={id}
          className={css.about}
          aria-label={tr('About {name}', { name: title })}
          aria-describedby={`${id}-about`}
        >
          <FontAwesomeIcon icon={faQuestionCircle} />
        </button>
        <span id={`${id}-about`} hidden>
          {about}
        </span>
        <UncontrolledTooltip target={id} trigger="hover focus" autohide={false}>
          {about}
        </UncontrolledTooltip>
      </li>
    </ul>
  );
};

export default ContextCardChips;

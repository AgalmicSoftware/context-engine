/** @file SessionAgentHelp.tsx: a "?" by a Session Agent choice, its words shown on hover, focus, click or tap. */
import { useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faQuestionCircle } from '@fortawesome/free-solid-svg-icons';
import { Tooltip } from 'reactstrap';

import styles from './SessionAgentHelp.module.scss';

type HelpLink = { href: string; text: string };
/** `text` is one paragraph or several; `links` follow them, each opening in a new tab. */
type Props = { id: string; label: string; text: string | string[]; links?: HelpLink[]; className?: string };

// A screen reader hears the words as the "?"'s description, kept hidden so a heading the "?" sits in doesn't read
// them. While it or a link in the words has focus, a mouse leaving doesn't close them: on phones a tap's mouseout
// closed them at once. Nor does the window losing focus, as when a link opens a new tab, so focus comes back to
// the link. They show with the app's tooltips turned off too, since a "?" is there only for its words. Words with
// links sit right after the "?", so Tab reaches the links, and are placed against the screen, so a dialog's edge
// doesn't cut them off. A press on the words doesn't move focus, which in Safari closed them before a link's click.
// The app's tooltips let the mouse through them; words with links take it, or a link could not be clicked, and
// stay a moment after the mouse leaves the "?" or the words, so it can cross from one to the other.
const LINKS_HIDE_DELAY_MS = 400;
const SessionAgentHelp = ({ id, label, text, links = [], className }: Props) => {
  const [open, setOpen] = useState(false);
  const words = useRef<HTMLSpanElement>(null);
  const paragraphs = Array.isArray(text) ? text : [text];
  const long = paragraphs.length > 1 || links.length > 0;
  const within = (node: unknown) =>
    node instanceof Node && (node === document.getElementById(id) || !!words.current?.contains(node));
  return (
    <>
      <button
        type="button"
        id={id}
        className={className}
        data-ce-control-appearance="frameless"
        aria-label={label}
        aria-describedby={`${id}-text`}
        // Safari doesn't focus a button it clicks.
        onClick={(event) => event.currentTarget.focus()}
      >
        <FontAwesomeIcon icon={faQuestionCircle} aria-hidden="true" />
      </button>
      <span id={`${id}-text`} hidden>
        {paragraphs.join(' ')}
      </span>
      <Tooltip
        target={id}
        placement="bottom"
        trigger="hover focus"
        autohide={false}
        isOpen={open}
        {...(long ? { innerClassName: styles.wide } : {})}
        {...(links.length
          ? {
              container: 'inline',
              strategy: 'fixed',
              popperClassName: styles.clickable,
              delay: { show: 0, hide: LINKS_HIDE_DELAY_MS },
            }
          : {})}
        toggle={(event?: { type?: string; relatedTarget?: EventTarget | null }) => {
          const type = event?.type;
          const keep =
            ((type === 'mouseout' || type === 'mouseleave') && within(document.activeElement)) ||
            (type === 'focusout' && (within(event?.relatedTarget) || !document.hasFocus()));
          setOpen((was) => !was || keep);
        }}
      >
        <span
          ref={words}
          className={long ? styles.words : undefined}
          onBlur={(event) => {
            if (!within(event.relatedTarget) && document.hasFocus()) setOpen(false);
          }}
          onMouseDown={(event) => event.preventDefault()}
        >
          {long
            ? paragraphs.map((paragraph) => (
                <span key={paragraph} className={styles.paragraph}>
                  {paragraph}
                </span>
              ))
            : text}
          {links.length ? (
            <span className={styles.paragraph}>
              {links.map((link, index) => (
                <span key={link.href}>
                  {index ? ' · ' : ''}
                  <a href={link.href} target="_blank" rel="noopener noreferrer" className={styles.link}>
                    {link.text}
                  </a>
                </span>
              ))}
            </span>
          ) : null}
        </span>
      </Tooltip>
    </>
  );
};

export default SessionAgentHelp;

import React from 'react';

// Match the placeholder and the loaded card to the space below the session title.
export function usePileCardTop(cardClass?: string) {
  const unitRef = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const unit = unitRef.current;
    if (!unit || typeof ResizeObserver === 'undefined') return undefined;
    // A saved-answer notice inside the unit may push the card down.
    const readTop = () => {
      const card = (cardClass && unit.querySelector(`:scope > .${cardClass}`)) || unit;
      return `${Math.round(card.getBoundingClientRect().top + window.scrollY)}px`;
    };
    let frame = 0;
    unit.style.setProperty('--pile-card-top', readTop());
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const top = readTop();
        if (unit.style.getPropertyValue('--pile-card-top') !== top) unit.style.setProperty('--pile-card-top', top);
      });
    });
    observer.observe(document.body);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [cardClass]);
  return unitRef;
}

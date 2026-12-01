import { render } from '@testing-library/react';
import { activateCatalogue } from './translate';
import { trRich } from './translateRich';

describe('trRich', () => {
  afterEach(() => activateCatalogue('en', null));

  const sentence = (name: string) =>
    trRich('Ask {name} or <link>read the guide</link> first.', {
      name: <strong>{name}</strong>,
      link: (children) => <a href="/docs">{children}</a>,
    });

  it('draws the English sentence with its markup in place', () => {
    const { container } = render(<p>{sentence('Ana')}</p>);
    expect(container.innerHTML).toBe('<p>Ask <strong>Ana</strong> or <a href="/docs">read the guide</a> first.</p>');
  });

  it('draws nothing for a placeholder whose node is undefined', () => {
    const count: number | undefined = undefined;
    const { container } = render(<p>{trRich('Questions: {count}', { count })}</p>);
    expect(container.innerHTML).toBe('<p>Questions: </p>');
  });

  it('lets a translation reorder the markup', () => {
    activateCatalogue('es', {
      'Ask {name} or <link>read the guide</link> first.': 'Primero <link>lee la guía</link> o pregunta a {name}.',
    });
    const { container } = render(<p>{sentence('Ana')}</p>);
    expect(container.innerHTML).toBe(
      '<p>Primero <a href="/docs">lee la guía</a> o pregunta a <strong>Ana</strong>.</p>',
    );
  });
});

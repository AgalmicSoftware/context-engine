import { fireEvent, render, screen } from '@testing-library/react';

import type { SetupQuestionsAtCreate } from '../hooks/useSetupQuestionsAtCreate';
import SetupCreateQuestions from './SetupCreateQuestions';

const publication = (over: Partial<SetupQuestionsAtCreate> = {}): SetupQuestionsAtCreate => ({
  phase: 'idle',
  added: 0,
  error: '',
  publish: jest.fn(async () => undefined),
  ...over,
});

describe('SetupCreateQuestions', () => {
  it('says the questions are being added, or waiting for the sign-in limit', () => {
    const { rerender } = render(<SetupCreateQuestions publication={publication({ phase: 'adding' })} pending={2} />);
    expect(screen.getByRole('status')).toHaveTextContent('Adding questions…');
    rerender(<SetupCreateQuestions publication={publication({ phase: 'waiting' })} pending={2} />);
    expect(screen.getByRole('status')).toHaveTextContent('Waiting a minute before adding the questions…');
  });

  it('says how many were added', () => {
    render(<SetupCreateQuestions publication={publication({ phase: 'added', added: 2 })} pending={0} />);
    expect(screen.getByRole('status')).toHaveTextContent('Added 2 questions.');
  });

  it('shows nothing when there was nothing to add', () => {
    const { container } = render(<SetupCreateQuestions publication={publication()} pending={0} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('names a failure and tries again from its button', () => {
    const failed = publication({ phase: 'failed', error: 'The session did not answer.' });
    render(<SetupCreateQuestions publication={failed} pending={2} />);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Question upload is unfinished. Some questions may already be saved. Check the session before sharing. The session did not answer.',
    );
    fireEvent.click(screen.getByTestId('ce-setup-create-questions-retry'));
    expect(failed.publish).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('ce-setup-create-questions-retry')).toHaveTextContent('Retry question upload');
  });

  it('offers questions drafted after an earlier addition', () => {
    render(<SetupCreateQuestions publication={publication({ phase: 'added', added: 1 })} pending={1} testId="x" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Question upload is unfinished.');
    expect(screen.getByTestId('x-retry')).toHaveTextContent('Upload draft questions');
  });
});

import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { SESSION_TEMPLATE_FORMAT, validateSessionTemplate } from '@ce-shared/sessionTemplate.mjs';
import { SetupQuestionsSection } from './SetupContentSections';
import type { SetupQuestion } from './setupSectionTypes';

const prompt = 'Which plans should we prioritize?';
const options = ['Parks', 'Libraries'];

function review(question: SetupQuestion) {
  let saved = [question];
  function Questions() {
    const [questions, setQuestions] = useState(saved);
    return (
      <SetupQuestionsSection
        draft={{ questions }}
        mode="create"
        conflicts={[]}
        open
        onToggle={jest.fn()}
        onChange={(_, next) => {
          saved = next as SetupQuestion[];
          setQuestions(saved);
        }}
      />
    );
  }
  render(<Questions />);
  return () => {
    expect(validateSessionTemplate({ format: SESSION_TEMPLATE_FORMAT, questions: saved }).ok).toBe(true);
    return saved[0];
  };
}

const edit = () => fireEvent.click(screen.getByRole('button', { name: 'Edit suggested question' }));
const done = () => fireEvent.click(screen.getByRole('button', { name: 'Done editing' }));
const set = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

it('changes the choice mode and tags, keeps options for a vote, and drops stale fields for an open answer', () => {
  const saved = review({ type: 'multichoice', prompt, options, tags: ['planning'] });
  edit();
  set('Answer', 'one');
  set('Tags', 'planning, parks, ');
  fireEvent.blur(screen.getByLabelText('Tags'));
  done();
  const tags = ['planning', 'parks'];
  expect(saved()).toEqual({ type: 'multichoice', prompt, options, singleSelect: true, tags });
  expect(screen.getByRole('group', { name: 'Pick one' })).toBeInTheDocument();
  edit();
  set('Type', 'quadratic');
  expect(screen.getByLabelText('Voice credits')).toHaveValue(99);
  set('Voice credits', '1.5');
  expect(screen.getByLabelText('Voice credits')).toHaveAttribute('aria-invalid', 'true');
  set('Voice credits', '25');
  done();
  expect(saved()).toEqual({ type: 'quadratic', prompt, options, voiceCredits: 25, tags });
  expect(screen.getByRole('status')).toHaveTextContent('25 credits left');
  edit();
  set('Type', 'freeform');
  done();
  expect(saved()).toEqual({ type: 'freeform', prompt, tags });
});

it('edits a rating and its endpoint labels without carrying them to another answer type', () => {
  const saved = review({ type: 'binary', prompt, tags: [] });
  edit();
  set('Type', 'rating');
  set('Maximum', '');
  expect(screen.getByLabelText('Maximum')).toHaveValue(null);
  fireEvent.blur(screen.getByLabelText('Maximum'));
  expect(screen.getByLabelText('Maximum')).toHaveValue(10);
  set('Minimum', '1');
  set('Maximum', '1');
  expect(screen.getByLabelText('Maximum')).toHaveAttribute('aria-invalid', 'true');
  set('Maximum', '5');
  set('Minimum label', 'Not ready');
  set('Maximum label', 'Ready');
  done();
  expect(saved().scale).toEqual({ min: 1, max: 5, minLabel: 'Not ready', maxLabel: 'Ready' });
  expect(screen.getByRole('slider')).toHaveAttribute('min', '1');
  expect(screen.getByRole('slider')).toHaveAttribute('max', '5');
  expect(screen.getByText('1 Not ready')).toBeInTheDocument();
  expect(screen.getByText('5 Ready')).toBeInTheDocument();
  edit();
  set('Type', 'multichoice');
  set('Question 1 options, one per line', 'Parks\nLibraries');
  done();
  expect(saved()).toEqual({ type: 'multichoice', prompt, options, tags: [] });
  expect(screen.getByRole('group', { name: 'Pick any' })).toBeInTheDocument();
});

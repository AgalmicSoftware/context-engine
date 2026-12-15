import { fireEvent, render, screen } from '@testing-library/react';
import { copyText } from '../../../utilities/ui/copyText';
import { SETUP_QUESTION_TYPES } from './setupSectionTypes';
import SetupQuestionJsonImport from './SetupQuestionJsonImport';

jest.mock('../../../utilities/ui/copyText', () => ({ copyText: jest.fn() }));
const paste = (value: string) => fireEvent.change(screen.getByLabelText('Question JSON'), { target: { value } });
const add = () => fireEvent.click(screen.getByRole('button', { name: 'Add to draft' }));
const item = { type: 'binary', prompt: 'More time helps.' };
describe('question JSON draft controls', () => {
  it('preserves a failed paste, appends only on success and clears stale feedback', () => {
    const onAdd = jest.fn();
    render(<SetupQuestionJsonImport open questions={[]} onAdd={onAdd} />);
    paste('bad');
    add();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByLabelText('Question JSON')).toHaveValue('bad');
    expect(onAdd).not.toHaveBeenCalled();
    paste(JSON.stringify([item]));
    expect(screen.queryByRole('alert')).toBeNull();
    add();
    expect(onAdd).toHaveBeenCalledWith([item]);
    expect(screen.getByRole('status')).toHaveTextContent('Added 1 question to the draft.');
    expect(screen.getByLabelText('Question JSON')).toHaveValue('');
  });
  it('announces copying after an error and leaves the original paste available to correct', async () => {
    jest.mocked(copyText).mockResolvedValue(true);
    render(<SetupQuestionJsonImport open questions={[]} onAdd={jest.fn()} />);
    paste('bad');
    add();
    fireEvent.click(screen.getByRole('button', { name: 'Copy prompt' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Copied to clipboard');
    expect(screen.getAllByTestId('ce-setup-question-json-status')).toHaveLength(1);
    expect(screen.getByLabelText('Question JSON')).toHaveValue('bad');
  });
  it('copies the format for every supported type and offers the same prompt by hand if copying fails', async () => {
    jest.mocked(copyText).mockResolvedValue(false);
    render(<SetupQuestionJsonImport open questions={[item]} onAdd={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy prompt' }));
    const fallback = await screen.findByRole('textbox', { name: 'Copy prompt' });
    const prompt = jest.mocked(copyText).mock.calls[0][0];
    for (const { value } of SETUP_QUESTION_TYPES) expect(prompt).toContain(value);
    expect(fallback).toHaveValue(prompt);
    expect(fallback).toHaveFocus();
    expect(prompt).not.toContain(item.prompt);
  });
});

// Development-only fixture for the shared respondent control used by full, pile, and Telegram views.
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/assets/css/contextEngine.scss';
import { renderPileActiveQuestionCard } from '../../src/components/SurveyTool/surveyPileActiveQuestionCard';
import pileStyles from '../../src/components/SurveyTool/SurveyTool.module.scss';
import BinaryChoiceInput from '../../src/components/SurveyTool/BinaryChoiceInput';
import ColorBlindModeControl from '../../src/components/Account/ColorBlindModeControl';
import QuadraticAllocationInput from '../../src/components/SurveyTool/QuadraticAllocationInput';
import QuadraticAllocationResults from '../../src/components/SurveyTool/QuadraticAllocationResults';
import SingleQuestionResponse from '../../src/components/SurveyTool/SingleQuestionResponse';
import { validateQuadraticAllocation } from '../../../shared/questions/quadraticAllocation.mjs';

const baseQuestion = { id: 'quadratic-smoke', type: 'quadratic', options: ['Parks', 'Transit', 'Housing'], voiceCredits: 99 };
// Phone cards use the available viewport height. Keep enough options to overflow even a tall card.
const longOptions = [
  ...baseQuestion.options, 'Community spaces and neighbourhood amenities', 'Libraries', 'Schools', 'Waste reduction',
  'Energy efficiency', 'Gardens', 'Arts', 'Sports', 'Paths', 'Trees', 'Markets',
];
function Fixture() {
  const [manyOptions, setManyOptions] = useState(false);
  const [voiceCredits, setVoiceCredits] = useState(99);
  const question = { ...baseQuestion, voiceCredits, options: manyOptions ? longOptions : baseQuestion.options };
  const [value, setValue] = useState<number[]>([0, 0, 0]);
  const [binaryValue, setBinaryValue] = useState('');
  const [theme, setTheme] = useState('context-engine');
  const [deferDragUpdates, setDeferDragUpdates] = useState(false);
  const [answerUpdates, setAnswerUpdates] = useState(0);
  useEffect(() => { document.documentElement.dataset.ceTheme = theme; }, [theme]);
  const [saved, setSaved] = useState('');
  const [responses, setResponses] = useState<{ answer: { value: number[] } }[]>([]);
  return (
    <main style={{ maxWidth: 800, margin: '2rem auto', fontFamily: 'var(--ce-font-body)', lineHeight: 1.5, color: 'var(--ce-panel-text)' }}>
      <style>{'body { background: var(--ce-color-canvas); }'}</style>
      <label>Theme <select value={theme} onChange={event => setTheme(event.target.value)}><option value="context-engine">Context Engine</option><option value="classic-95">Classic 95</option><option value="civic">Minimal</option></select></label>
      <ColorBlindModeControl />
      <label>Voice credits <select value={voiceCredits} onChange={event => { setVoiceCredits(Number(event.target.value)); setValue(question.options.map(() => 0)); }}><option value="99">99</option><option value="999">999</option><option value="1000000">1000000 (legacy)</option></select></label>
      <label style={{ display: 'block' }}><input type="checkbox" checked={deferDragUpdates} onChange={event => setDeferDragUpdates(event.target.checked)} /> Deferred drag compatibility</label>
      <label><input type="checkbox" checked={manyOptions} onChange={event => { setManyOptions(event.target.checked); setValue(Array(event.target.checked ? longOptions.length : baseQuestion.options.length).fill(0)); }} /> Many options</label>
      <h1 style={{ color: 'inherit' }}>Survey questions pile</h1>
      <p>Question 3 of 12</p>
      <div className={pileStyles.pileInteractionUnit} style={{ margin: '0 auto', paddingBottom: 'var(--pile-card-top-offset)' }}>
      <div className={pileStyles.pileCardContainer} data-testid="ce-quadratic-pile-card"><div className={`${pileStyles.pileCard} ${pileStyles.pileCardActive}`}>
        {renderPileActiveQuestionCard({
          question, promptMasked: false, renderQuestionMaskedPromptCard: () => null,
          promptHeader: <h2 style={{ fontSize: '1.3rem', margin: 0, color: 'inherit' }}>Where should we invest in our neighbourhood?</h2>,
          questionContainerClass: pileStyles.quadraticQuestionContainer,
          questionComponent: <QuadraticAllocationInput questionId={question.id} {...question} value={value} deferDragUpdates={deferDragUpdates} onChange={next => { setValue(next); setAnswerUpdates(count => count + 1); }} />,
        })}
      </div></div>
      </div>
      <p data-testid="ce-quadratic-answer-updates">Answer updates: {answerUpdates} · Committed: {JSON.stringify(value)}</p>
      <button onClick={() => setValue([7, 3, -4])}>Show example allocation</button>
      <button onClick={() => setSaved(JSON.stringify(value))}>Save draft</button>
      <button disabled={!saved} onClick={() => setValue(JSON.parse(saved))}>
        Restore draft
      </button>
      <button
        onClick={() => {
          if (!validateQuadraticAllocation(value, question)) setResponses([...responses, { answer: { value } }]);
        }}
      >
        Submit locally
      </button>
      <output data-testid="ce-quadratic-saved">{saved}</output>
      <QuadraticAllocationResults question={question} responses={responses} />
      <section aria-label="Agree or disagree"><h2>Support this proposal?</h2><BinaryChoiceInput questionId="binary-smoke" value={binaryValue} onChange={setBinaryValue} showIcons /></section>
      <details>
        <summary>Read-only question preview</summary>
        <SingleQuestionResponse mode="fullscreen" questionOnly question={{ ...question, prompt: 'Where should we invest?' }} />
      </details>
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);

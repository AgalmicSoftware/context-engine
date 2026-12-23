import { responseValuesEqual, answerValueType } from './responseValueEquality';
import SessionInterviewHiddenAnswer from './SessionInterviewHiddenAnswer';
import MultichoiceQuestionInput from './MultichoiceQuestionInput';
import { ScrollingAnswerArea } from './surveyPileActiveQuestionCard';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Input } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCaretDown, faRobot, faTimes } from '@fortawesome/free-solid-svg-icons';
import BinaryChoiceInput from './BinaryChoiceInput';
import QuadraticAllocationInput from './QuadraticAllocationInput';
import quadraticStyles from './QuadraticAllocationInput.module.scss';
import { QuadraticScrollControlsProvider, QuadraticScrollControlsSlot } from './QuadraticScrollControls';
import FullQuestionFooterIcons from './FullQuestionFooterIcons';
import AdditionalCommentsInlineRow from './AdditionalCommentsInlineRow';
import SurveyQuestionsFullQuestionSliderSection from './SurveyQuestionsFullQuestionSliderSection';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import type { InterviewDraftResponse, InterviewQuestion } from './sessionInterview';
import { describeInterviewAnswer } from './sessionInterviewHiddenDrafts';
import { changesEarlierAnswer, interviewDraftFieldValue } from './sessionInterviewReviewState';
import { interviewCommentChoices, startingInterviewComment } from './sessionInterviewComments';
import SessionInterviewCommentChoices from './SessionInterviewCommentChoices';
import styles from './SessionInterviewDraftCard.module.scss';
import { tr } from '../../utilities/i18n/translate';

export type InterviewQuestionControls = {
  renderAnswerInput?: (
    questionId: string,
    value: unknown,
    onChange: (value: unknown) => void,
    question?: InterviewQuestion,
    resetValue?: unknown,
  ) => React.ReactNode;
  renderAdditionalInput?: (questionId: string, value: string, onChange: (value: string) => void) => React.ReactNode;
  renderFieldLock?: (questionId: string, field: 'answer' | 'additional') => React.ReactNode;
};

type EditableField = 'answer' | 'additionalComments' | 'importance' | 'conviction';

type Props = InterviewQuestionControls & {
  draft: InterviewDraftResponse;
  edited: InterviewDraftResponse;
  question?: InterviewQuestion;
  selected: boolean;
  existing: boolean;
  // The responder's current answer to this question, saved or typed on the page, if any.
  earlierAnswer?: unknown;
  // Their comment the same way, '*' when locked. Review starts from it, with the AI's proposal after it.
  earlierComment?: unknown;
  // A hidden draft's status line. The card then holds only the responder's own answer.
  blindNote?: string;
  concealed?: boolean;
  disabled: boolean;
  onSelect: (selected: boolean) => void;
  onEdit: (patch: Partial<InterviewDraftResponse>) => void;
};

const withEditedField = (edited: InterviewDraftResponse, field: EditableField, isEdited: boolean): EditableField[] => {
  const fields = new Set<EditableField>((edited.userEditedFields || []) as EditableField[]);
  if (isEdited) fields.add(field);
  else fields.delete(field);
  return [...fields];
};

type DraftEditableTextProps = {
  label: string;
  value: string;
  displayValue?: string;
  placeholder: string;
  disabled: boolean;
  onChange: (value: string) => void;
  renderEditor?: (value: string, onChange: (value: string) => void) => React.ReactNode;
};

const DraftEditableText = ({
  label,
  value,
  displayValue: displayValueOverride,
  placeholder,
  disabled,
  onChange,
  renderEditor,
}: DraftEditableTextProps) => {
  const [editing, setEditing] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const previewRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocusRef = useRef(false);
  // Reactstrap closes on keyup; consume that event before returning focus to the preview.
  const finishOnEscape = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    restoreFocusRef.current = true;
    setEditing(false);
  };
  useEffect(() => {
    if (!editing && restoreFocusRef.current) {
      restoreFocusRef.current = false;
      previewRef.current?.focus();
    }
  }, [editing]);
  const injectedEditorRef = useRef<HTMLDivElement | null>(null);
  const injectedResizeFrameRef = useRef<number | null>(null);
  const displayValue = (displayValueOverride ?? value).trim();
  const resizeTextAreaToContent = useCallback((node: HTMLTextAreaElement) => {
    const computed = window.getComputedStyle(node);
    const borderBoxAdjustment =
      computed.boxSizing === 'border-box'
        ? (Number.parseFloat(computed.borderTopWidth) || 0) + (Number.parseFloat(computed.borderBottomWidth) || 0)
        : 0;
    const maxHeight = Number.parseFloat(computed.maxHeight) || 0;
    node.style.height = 'auto';
    node.style.overflow = 'hidden';
    const desiredHeight = Math.ceil(node.scrollHeight + borderBoxAdjustment);
    const boundedHeight = maxHeight > 0 ? Math.min(desiredHeight, maxHeight) : desiredHeight;
    node.style.overflowY = maxHeight > 0 && desiredHeight > maxHeight ? 'auto' : 'hidden';
    node.style.height = `${boundedHeight}px`;
  }, []);
  const resizeInjectedTextareas = useCallback(() => {
    const wrapper = injectedEditorRef.current;
    if (!wrapper) return;
    wrapper.querySelectorAll('textarea').forEach((node) => resizeTextAreaToContent(node));
  }, [resizeTextAreaToContent]);
  const scheduleInjectedResize = useCallback(() => {
    resizeInjectedTextareas();
    if (typeof window.requestAnimationFrame !== 'function') return;
    if (injectedResizeFrameRef.current !== null) window.cancelAnimationFrame(injectedResizeFrameRef.current);
    injectedResizeFrameRef.current = window.requestAnimationFrame(() => {
      injectedResizeFrameRef.current = null;
      resizeInjectedTextareas();
    });
  }, [resizeInjectedTextareas]);
  useEffect(() => {
    if (!editing || !textareaRef.current) return;
    resizeTextAreaToContent(textareaRef.current);
  }, [editing, resizeTextAreaToContent, value]);
  useEffect(() => {
    if (!editing) return;
    textareaRef.current?.focus();
    const wrapper = injectedEditorRef.current;
    if (!wrapper) return;
    const firstTextarea = wrapper.querySelector<HTMLTextAreaElement>('textarea');
    firstTextarea?.focus();
    scheduleInjectedResize();
  }, [editing, scheduleInjectedResize]);
  useEffect(() => {
    if (!editing || !renderEditor) return;
    scheduleInjectedResize();
  }, [editing, renderEditor, scheduleInjectedResize, value]);
  useEffect(() => {
    if (!editing || !renderEditor) return undefined;
    const onResize = () => scheduleInjectedResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [editing, renderEditor, scheduleInjectedResize]);
  useEffect(
    () => () => {
      if (injectedResizeFrameRef.current !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(injectedResizeFrameRef.current);
      }
    },
    [],
  );

  if (editing && !disabled && renderEditor) {
    return (
      <div
        ref={injectedEditorRef}
        className={styles.injectedEditorShell}
        onInputCapture={scheduleInjectedResize}
        onKeyUp={finishOnEscape}
        onBlur={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          setEditing(false);
        }}
      >
        {renderEditor(value, onChange)}
      </div>
    );
  }

  if (editing && !disabled) {
    return (
      <Input
        innerRef={textareaRef}
        type="textarea"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onInput={() => {
          const node = textareaRef.current;
          if (!node) return;
          resizeTextAreaToContent(node);
        }}
        onBlur={() => setEditing(false)}
        onKeyUp={finishOnEscape}
        aria-label={label}
        className={styles.autosizeTextArea}
        rows={1}
      />
    );
  }

  return (
    <div className={styles.readableTextShell}>
      <button
        type="button"
        ref={previewRef}
        className={styles.readableTextButton}
        onClick={() => !disabled && setEditing(true)}
        onKeyDown={(event) => {
          if (disabled || (event.key !== 'Enter' && event.key !== ' ')) return;
          event.preventDefault();
          setEditing(true);
        }}
        disabled={disabled}
        aria-label={tr('{label}. Activate to edit.', { label })}
      >
        {displayValue ? displayValue : <span className={styles.emptyReadableText}>{placeholder}</span>}
      </button>
    </div>
  );
};

// Earlier answers and comments longer than this are cut short, with a way to read all of it.
const EARLIER_PREVIEW = 120;
const shortenEarlier = (text: string) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= EARLIER_PREVIEW) return '';
  const space = flat.lastIndexOf(' ', EARLIER_PREVIEW);
  return `${flat.slice(0, space > EARLIER_PREVIEW / 2 ? space : EARLIER_PREVIEW).trimEnd()}…`;
};

/** The person's earlier answer or comment after a label, or the label alone when it's locked and can't be read. */
function EarlierNote({ label, text, className = '' }: { label: string; text: string; className?: string }) {
  const [expanded, setExpanded] = useState(false);
  const preview = shortenEarlier(text);
  return (
    <p className={`${styles.blindNote} ${className} ${expanded ? styles.earlierAnswerFull : ''}`}>
      {text ? `${label}: ${preview && !expanded ? preview : text}` : label}
      {preview ? (
        <button
          type="button"
          className={styles.earlierAnswerToggle}
          data-ce-control-appearance="frameless"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? tr('Show less') : tr('Show all')}
        </button>
      ) : null}
    </p>
  );
}

const isNativeAnswerType = (question?: InterviewQuestion): boolean => {
  const type = String(question?.type || '').toLowerCase();
  return (
    type === 'binary' ||
    type === 'rating' ||
    type === 'multichoice' ||
    type === 'multiple-choice' ||
    type === 'quadratic'
  );
};

function SessionInterviewDraftCardContent({
  draft,
  edited,
  question,
  selected,
  existing,
  earlierAnswer,
  earlierComment,
  blindNote,
  concealed = false,
  disabled,
  onSelect,
  onEdit,
  renderAnswerInput,
  renderAdditionalInput,
  renderFieldLock,
}: Props) {
  // A hidden draft holds only the person's own values, so it has nothing to choose between.
  const commentChoices = blindNote ? [] : interviewCommentChoices(draft.additionalComments, earlierComment);
  const hasCommentChoices = commentChoices.length > 0;
  const [showComments, setShowComments] = useState(Boolean(edited.additionalComments) || hasCommentChoices);
  // Their comment and the AI's are both shown once there is a choice between them.
  useEffect(() => {
    if (hasCommentChoices) setShowComments(true);
  }, [hasCommentChoices]);
  const [showEvidence, setShowEvidence] = useState(false);
  const [sliderMode, setSliderMode] = useState<'conviction' | 'importance'>('conviction');
  const [sliderOpen, setSliderOpen] = useState(false);
  const prompt = question?.prompt || draft.questionId;
  const evidenceId = `ce-session-interview-basis-${draft.questionId}`;
  const percent = Math.round(Math.max(0, Math.min(1, draft.confidence || 0)) * 100);
  const confidenceLabel =
    percent < 40 ? tr('Weak inference') : percent < 70 ? tr('Moderate support') : tr('Strong support');
  const editedFields = edited.userEditedFields || [];
  const hasHumanEditedDraft = editedFields.some((field) =>
    ['answer', 'additionalComments', 'importance', 'conviction'].includes(String(field)),
  );
  const rawComments = String(edited.additionalComments || '');
  const answerValue = edited.answer;
  // Chosen or not, a draft that would replace a different earlier answer says so.
  const changesAnswer = changesEarlierAnswer(answerValue, earlierAnswer, question?.type);
  const useNativeAnswer = isNativeAnswerType(question);
  // An untouched comment is the person's own followed by the AI's, so edits start from that.
  const startingValue = (field: EditableField) =>
    field === 'additionalComments' ? startingInterviewComment(draft.additionalComments, earlierComment) : draft[field];
  const valuesEqual = (left: unknown, right: unknown, field: EditableField = 'answer') =>
    responseValuesEqual(
      left,
      right,
      field === 'answer'
        ? answerValueType(question?.type)
        : field === 'importance' || field === 'conviction'
          ? 'rating'
          : 'text',
    );
  const markEdit = (field: EditableField, value: unknown) => {
    if (valuesEqual(value, edited[field], field)) return { [field]: value } as Partial<InterviewDraftResponse>;
    // A full revert to the starting value returns that field to its unedited state.
    const isEdited = !valuesEqual(
      interviewDraftFieldValue(field, value),
      interviewDraftFieldValue(field, startingValue(field)),
      field,
    );
    const userEditedFields = withEditedField(edited, field, isEdited);
    return { [field]: value, userEditedFields } as Partial<InterviewDraftResponse>;
  };
  const onAnswerChange = (answer: unknown) => onEdit(markEdit('answer', answer));
  const onCommentsChange = (additionalComments: string) => {
    onEdit(markEdit('additionalComments', additionalComments));
  };
  // The slider's X: this draft then sets neither rating.
  const clearRatings = () => {
    setSliderOpen(false);
    setSliderMode('conviction');
    // Clearing a rating the AI proposed is an edit; clearing one it left blank is not.
    const fields = new Set<EditableField>((edited.userEditedFields || []) as EditableField[]);
    for (const field of ['conviction', 'importance'] as const) {
      if (valuesEqual(undefined, startingValue(field), field)) fields.delete(field);
      else fields.add(field);
    }
    onEdit({ conviction: undefined, importance: undefined, userEditedFields: [...fields] });
  };
  return (
    <article
      className={`${styles.draftCard} ${question?.type === 'quadratic' ? styles.quadraticDraftCard : ''} ${selected ? '' : styles.draftCardRemoved}`}
      data-testid={E2E_TESTIDS.SESSION_INTERVIEW_DRAFT}
      data-ce-question-id={draft.questionId}
    >
      <button
        type="button"
        className={styles.removeButton}
        // Blurring an editor above this card can move Remove between press and release.
        // Delay the focus change until the click so dragging away still cancels it.
        onMouseDown={(event) => {
          if (event.button === 0) event.preventDefault();
        }}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          onSelect(false);
        }}
        aria-label={tr('Remove draft for {prompt}', { prompt })}
        title={tr('Remove draft')}
        disabled={disabled}
        data-testid={E2E_TESTIDS.SESSION_INTERVIEW_DRAFT_REMOVE}
        data-ce-question-id={draft.questionId}
      >
        <FontAwesomeIcon icon={faTimes} />
      </button>
      <div className={styles.questionText}>{prompt}</div>
      {concealed ? (
        <SessionInterviewHiddenAnswer />
      ) : blindNote ? (
        <p className={styles.blindNote} role="status">
          {blindNote}
        </p>
      ) : null}
      {/* Under a draft that would replace a different earlier answer: that answer, so the two can be compared. */}
      {changesAnswer ? (
        <EarlierNote
          label={tr('Changes your earlier answer')}
          text={earlierAnswer === '*' ? '' : describeInterviewAnswer(earlierAnswer, question)}
        />
      ) : null}
      <div className={styles.editorStack}>
        {blindNote ? <strong>{tr('Your answer')}</strong> : null}
        {useNativeAnswer && renderAnswerInput ? (
          question?.type === 'multichoice' ? (
            <ScrollingAnswerArea className={styles.choiceList}>
              {renderAnswerInput(draft.questionId, answerValue, onAnswerChange, question, draft.answer)}
            </ScrollingAnswerArea>
          ) : (
            renderAnswerInput(draft.questionId, answerValue, onAnswerChange, question, draft.answer)
          )
        ) : question?.type === 'quadratic' ? (
          <QuadraticAllocationInput
            questionId={draft.questionId}
            options={question.options}
            voiceCredits={question.voiceCredits}
            value={answerValue}
            onChange={onAnswerChange}
            onReset={() => onAnswerChange(draft.answer)}
            canReset={!valuesEqual(answerValue, draft.answer)}
            disabled={disabled}
          />
        ) : question?.type === 'multichoice' ? (
          <ScrollingAnswerArea className={styles.choiceList}>
            <MultichoiceQuestionInput
              questionId={`interview-${draft.questionId}`}
              options={question.options}
              selectedValues={Array.isArray(answerValue) ? answerValue : answerValue ? [answerValue] : []}
              isSingleSelect={question.singleSelect}
              maxSelections={question.maxSelections}
              onChange={onAnswerChange}
              disabled={disabled}
            />
          </ScrollingAnswerArea>
        ) : question?.type === 'binary' ? (
          <BinaryChoiceInput
            questionId={draft.questionId}
            value={String(answerValue ?? '')}
            inputNamePrefix="interview-draft"
            onChange={onAnswerChange}
            disabled={disabled}
          />
        ) : (
          <DraftEditableText
            label={tr('Draft answer for {prompt}', { prompt })}
            value={typeof answerValue === 'string' ? answerValue : JSON.stringify(answerValue ?? '')}
            placeholder={tr('No draft answer yet.')}
            disabled={disabled}
            onChange={onAnswerChange}
            renderEditor={
              renderAnswerInput
                ? (value, onChange) =>
                    renderAnswerInput(draft.questionId, value, (nextValue) => onChange(String(nextValue ?? '')))
                : undefined
            }
          />
        )}
        {/* Their own words when they answered in another language, beside the English draft; never submitted. */}
        {draft.spokenOriginal?.answer && !blindNote ? (
          <EarlierNote
            label={tr('Your words ({language})', { language: draft.spokenOriginal.language })}
            text={draft.spokenOriginal.answer}
          />
        ) : null}
        <div className={styles.footerShell}>
          <div className={`${styles.controlsRow} ${quadraticStyles.footerRow}`}>
            <SurveyQuestionsFullQuestionSliderSection
              questionId={`interview-${draft.questionId}`}
              importanceToggleEnabled
              isSubmitting={disabled}
              sliderOpen={sliderOpen}
              sliderToggleExpandedByQuestion={{ [`interview-${draft.questionId}`]: sliderOpen }}
              sliderMode={sliderMode}
              convictionValue={edited.conviction ?? 0}
              importanceValue={edited.importance ?? 0}
              activeSliderValue={edited[sliderMode] ?? 0}
              hasConvictionImportanceValue={Number(edited.conviction) > 0 || Number(edited.importance) > 0}
              onSelectMode={(mode) => {
                setSliderMode(mode);
                setSliderOpen(true);
              }}
              onChange={(value) => onEdit(markEdit(sliderMode, value))}
              onClear={clearRatings}
            />
            <QuadraticScrollControlsSlot />
            <div className={styles.footerIconCluster}>
              {!hasHumanEditedDraft && !blindNote ? (
                <span className={styles.agentCommentMarker} aria-label={tr('AI-proposed response')}>
                  <FontAwesomeIcon icon={faRobot} />
                </span>
              ) : null}
              <FullQuestionFooterIcons
                questionId={draft.questionId}
                hasAdditionalContent={Boolean(rawComments.trim())}
                commentsOpen={showComments}
                onToggleComments={() => setShowComments((value) => !value)}
              >
                {renderFieldLock?.(draft.questionId, 'answer')}
              </FullQuestionFooterIcons>
            </div>
          </div>
          {showComments ? (
            <div className={styles.commentsRow}>
              <div className={styles.additionalEditor}>
                {hasCommentChoices ? (
                  <>
                    {/* Their earlier comment stays in view whichever choice or edit the box holds. */}
                    <EarlierNote
                      className={styles.earlierComment}
                      label={earlierComment === '*' ? tr('Your earlier comment is locked') : tr('Your earlier comment')}
                      text={earlierComment === '*' ? '' : String(earlierComment ?? '')}
                    />
                    <SessionInterviewCommentChoices
                      choices={commentChoices}
                      value={rawComments}
                      locked={earlierComment === '*'}
                      disabled={disabled}
                      onChoose={onCommentsChange}
                    />
                  </>
                ) : null}
                {draft.spokenOriginal?.additionalComments && !blindNote ? (
                  <EarlierNote
                    label={tr('Your comment in your words ({language})', { language: draft.spokenOriginal.language })}
                    text={draft.spokenOriginal.additionalComments}
                  />
                ) : null}
                <AdditionalCommentsInlineRow
                  lockControl={renderFieldLock?.(draft.questionId, 'additional')}
                  input={
                    <DraftEditableText
                      label={tr('Additional comments for {prompt}', { prompt })}
                      value={rawComments}
                      placeholder={
                        earlierComment === '*' ? tr('Your locked comment stays.') : tr('No additional comment.')
                      }
                      disabled={disabled}
                      onChange={onCommentsChange}
                      renderEditor={
                        renderAdditionalInput
                          ? (value, onChange) => renderAdditionalInput(draft.questionId, value, onChange)
                          : undefined
                      }
                    />
                  }
                />
              </div>
            </div>
          ) : null}
        </div>
      </div>
      {draft.evidence || draft.confidence !== undefined ? (
        <div className={styles.evidenceDisclosure}>
          <button
            type="button"
            className={styles.evidenceToggle}
            onClick={() => setShowEvidence((value) => !value)}
            aria-expanded={showEvidence}
            aria-controls={evidenceId}
            data-testid={E2E_TESTIDS.SESSION_INTERVIEW_DRAFT_BASIS_TOGGLE}
            data-ce-question-id={draft.questionId}
          >
            <FontAwesomeIcon
              icon={faCaretDown}
              className={`${styles.evidenceCaret} ${showEvidence ? styles.evidenceCaretExpanded : ''}`}
            />{' '}
            {tr('Basis')}
          </button>
          {showEvidence ? (
            <div id={evidenceId} className={styles.evidenceText}>
              {draft.confidence !== undefined ? (
                <div
                  className={styles.confidence}
                  title={tr('The AI’s confidence in this draft.')}
                  aria-label={tr('AI-estimated confidence: {percent}%', { percent })}
                  data-testid={E2E_TESTIDS.SESSION_INTERVIEW_DRAFT_CONFIDENCE}
                  data-ce-question-id={draft.questionId}
                >
                  <div className={styles.confidenceMeta}>
                    <strong>{tr('{percent}% AI-estimated confidence', { percent })}</strong>
                  </div>
                  <div
                    className={styles.confidenceTrack}
                    role="progressbar"
                    aria-label={tr('AI-estimated confidence for {prompt}', { prompt })}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={percent}
                  >
                    <span style={{ width: `${percent}%` }} />
                  </div>
                </div>
              ) : null}
              {draft.confidence !== undefined ? (
                <div>{tr('AI-estimated support: {level}', { level: confidenceLabel })}</div>
              ) : null}
              {draft.evidence}
            </div>
          ) : null}
        </div>
      ) : null}
      {!selected ? (
        <div className={styles.draftActions}>
          <button type="button" className={styles.restoreButton} onClick={() => onSelect(true)} disabled={disabled}>
            {existing ? tr('Replace with draft') : tr('Restore draft')}
          </button>
        </div>
      ) : null}
    </article>
  );
}

export default function SessionInterviewDraftCard(props: Props) {
  return (
    <QuadraticScrollControlsProvider>
      <SessionInterviewDraftCardContent {...props} />
    </QuadraticScrollControlsProvider>
  );
}

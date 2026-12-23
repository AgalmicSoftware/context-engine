import { buildSessionInterviewSubmitContextToken } from './surveySavedAnswerGate';
import { pendingSubmitInvitation } from '../../domains/worker/workerGroupAutoJoinContext';
import { buildPendingSubmitSignature, buildSliceToken } from './surveyToolSignatures';
import { GOOGLE_TAB_LEAVE, takeGoogleQuestionSubmit, type GoogleLeaveDetail } from '../../utilities/session/googleTab';
import { WAIT_MS } from '../../utilities/session/googleOAuth';
import type { SurveyQuestionsRuntimeEngine } from './surveyQuestionsTypes';

type PendingSubmit = {
  context: string;
  answers: string;
  opened: boolean;
  invitation?: string;
  account?: string;
  returning?: { account: string; started: number; loadingContext?: string };
};

const contextFor = ({ props }: SurveyQuestionsRuntimeEngine) =>
  buildSliceToken([
    buildSessionInterviewSubmitContextToken(props),
    props.surveyId,
    props.questionID,
    props.surveyIndex,
    props.minifiedMode,
  ]);

// Signing in rebuilds the form from the browser draft and the account's own answers.
// A different set of edits must never inherit a guest's press of Submit.
const pendingAnswers = (engine: SurveyQuestionsRuntimeEngine, requested = '') => {
  const { props, state } = engine;
  const index = props.isStandalone || props.singleQuestionMode ? 0 : Number(props.surveyIndex || 0);
  const { changedQids, changedMap } = engine.getChangedQidsAndFields(index);
  const slice = state.surveysResponseState?.[index];
  if (!slice || !changedQids.size) return '';
  return buildPendingSubmitSignature(slice, changedMap, requested);
};

export const requestSubmitAfterLogin = (engine: SurveyQuestionsRuntimeEngine) => {
  engine._pendingLoginSubmit = null;
  if (engine.props.loginComplete || engine.state.isSubmitting || typeof engine.props.toggleLoginModal !== 'function')
    return;
  engine.flushPendingDraft();
  const answers = pendingAnswers(engine);
  if (answers)
    engine._pendingLoginSubmit = {
      context: contextFor(engine),
      answers,
      opened: false,
      invitation: pendingSubmitInvitation(engine._getEffectiveDraftSlug()),
    };
};

export const trackGoogleQuestionSubmit = (engine: SurveyQuestionsRuntimeEngine) => {
  const returning = takeGoogleQuestionSubmit();
  if (returning) {
    engine._pendingLoginSubmit = { ...returning, account: undefined, opened: true, returning };
  }
  const leave = (event: Event) => {
    const intent: PendingSubmit | null = engine._pendingLoginSubmit;
    if (!intent?.opened || intent.returning || engine.props.loginComplete) return;
    const { detail } = event as CustomEvent<GoogleLeaveDetail>;
    detail.questions = {
      context: intent.context,
      answers: intent.answers,
      invitation: intent.invitation,
    };
    if (engine.props.surveyId && !engine.props.singleQuestionMode) {
      detail.questions.survey = { id: String(engine.props.surveyId), slug: engine._getEffectiveDraftSlug() };
      detail.questionView = 'list';
    } else if (engine.props.isStandalone && !engine.props.singleQuestionMode)
      detail.questionView = engine.props.minifiedMode === 'pile' ? 'pile' : 'list';
  };
  const cancel = () => {
    engine._pendingLoginSubmit = null;
  };
  window.addEventListener(GOOGLE_TAB_LEAVE, leave);
  window.addEventListener('pagehide', cancel);
  return () => {
    window.removeEventListener(GOOGLE_TAB_LEAVE, leave);
    window.removeEventListener('pagehide', cancel);
  };
};

export const resumeSubmitAfterLogin = (engine: SurveyQuestionsRuntimeEngine) => {
  const intent: PendingSubmit | null = engine._pendingLoginSubmit;
  if (!intent) return;
  const { props, state } = engine;
  const account =
    props.loginComplete &&
    String(props.account || '')
      .trim()
      .toLowerCase();
  const target = contextFor(engine);
  if (intent.returning) {
    const { loadingContext } = intent.returning;
    if (
      props.loginModalToggled ||
      Date.now() - intent.returning.started >= WAIT_MS ||
      (account && account !== intent.returning.account) ||
      (loadingContext && (!account || (!props.sessionConfig && target !== loadingContext)))
    ) {
      engine._pendingLoginSubmit = null;
      return;
    }
    if (!account) return;
    // Google can restore the account before the session settings load.
    // Keep waiting only on this form, with the same signed-in account.
    if (target !== intent.context && !props.sessionConfig) {
      intent.returning.loadingContext = target;
      return;
    }
    delete intent.returning;
  }
  if (target !== intent.context || (intent.account && intent.account !== account) || state.isSubmitting) {
    engine._pendingLoginSubmit = null;
    return;
  }
  if (account && !intent.account) {
    // The account change schedules a reset in the form's layout effect. Never
    // start an upload against the signed-out form from the same render.
    intent.account = account;
    queueMicrotask(() => {
      if (engine._isMounted && engine._pendingLoginSubmit === intent) resumeSubmitAfterLogin(engine);
    });
    return;
  }
  if (props.loginModalToggled) {
    intent.opened = true;
    return;
  }
  if (!intent.opened) return;
  if (!account) {
    engine._pendingLoginSubmit = null;
    return;
  }
  if (state.loading || state.isLoadingResponse) return;
  const answers = pendingAnswers(engine, intent.answers);
  if (!answers) return;
  engine._pendingLoginSubmit = null;
  if (intent.answers === answers) void (engine.submitPile || engine.handlePrimarySubmitClick)(intent.invitation);
};

import { useState } from 'react';
import { Button } from 'reactstrap';
import { normalizeInterviewSettings } from '../../../../shared/interviewSettings.mjs';
import { tr } from '../../utilities/i18n/translate';
/** Whether a session's interview opening can be refreshed by hand: its settings allow it and an admin didn't write it. */
export const interviewOpeningRefreshable = (settings: unknown): boolean => {
  const config = normalizeInterviewSettings(settings);
  return !!config.allowManualRefresh && config.openingMode !== 'owner';
};

export default function AdminInterviewOpening({
  settings,
  onRefresh,
}: {
  settings: unknown;
  onRefresh: () => Promise<{ openingPrompt?: string }>;
}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  if (!interviewOpeningRefreshable(settings)) return null;
  return (
    <div>
      <Button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError('');
          try {
            const value = await onRefresh();
            setResult(value.openingPrompt || tr('Waiting for accessible session questions.'));
          } catch (failure) {
            setError(failure instanceof Error ? failure.message : tr('Could not refresh the opening.'));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? tr('Generating opening…') : tr('Regenerate interview opening')}
      </Button>
      {result && <p role="status">{result}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

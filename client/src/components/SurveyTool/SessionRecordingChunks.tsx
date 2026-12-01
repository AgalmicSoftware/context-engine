import { useState } from 'react';
import type { RollingTranscriptSegment } from '../../utilities/audio/rollingTranscription';
import { buildPublicUrlPath } from '../../utilities/ui/publicUrl';
import styles from './SessionRecordingChunks.module.scss';
import recorderStyles from './SurveyTool.module.scss';
import { tr } from '../../utilities/i18n/translate';

const STATUS_LABELS = {
  recording: tr('Recording'),
  queued: tr('Waiting to upload'),
  transcribing: tr('Uploading'),
  complete: tr('Transcribed'),
  failed: tr('Failed'),
  retrying: tr('Retrying'),
};

type Props = {
  segments: RollingTranscriptSegment[];
  downloadableChunkIds?: string[];
  onRetry: (id: string) => void;
  onDownload: (id: string) => void;
  onDownloadRecording: (onProgress: (percent: number) => void) => Promise<void>;
  capturing?: boolean;
  // Device storage failed, so only this page may hold the audio: each part stays downloadable, even during capture.
  storageFailed?: boolean;
};

export function SessionRecordingChunks({
  segments,
  downloadableChunkIds = [],
  onRetry,
  onDownload,
  onDownloadRecording,
  capturing = false,
  storageFailed = false,
}: Props) {
  const [downloadError, setDownloadError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [percent, setPercent] = useState(0);
  if (!segments.length) return null;
  // Retrying a healthy upload would abort it and might pay for it twice, so an upload offers Retry only once it
  // has stalled, when it keeps the stall's message.
  const retryable = segments.filter(
    (segment) =>
      ['failed', 'retrying'].includes(segment.status) || (segment.status === 'transcribing' && Boolean(segment.error)),
  );
  const errors = [...new Set(segments.map((segment) => segment.error).filter(Boolean))];
  return (
    <div className={styles.recovery}>
      <div className={styles.row}>
        {retryable.length > 0 && (
          <button
            type="button"
            className={recorderStyles.sessionRecordingButton}
            onClick={() => retryable.forEach((segment) => onRetry(segment.id))}
          >
            {tr('Retry transcription')}
          </button>
        )}
        {downloadableChunkIds.length > 0 && (
          <button
            type="button"
            className={recorderStyles.sessionRecordingButton}
            disabled={capturing || downloading}
            onClick={async () => {
              setDownloading(true);
              setDownloadError('');
              setPercent(0);
              try {
                await onDownloadRecording(setPercent);
                setDownloaded(true);
              } catch (error) {
                setDownloadError(error instanceof Error ? error.message : tr('Could not export this recording.'));
              } finally {
                setDownloading(false);
              }
            }}
          >
            {downloading ? tr('Preparing MP3… {percent}%', { percent }) : tr('Download audio')}
          </button>
        )}
      </div>
      {errors.map((error) => (
        <p key={error}>
          {/anonymous access denied.*transcribe|workerAuthority\.anonymousScopes/i.test(error || '')
            ? tr(
                'This attempt was blocked by the session’s access settings. Retry if access has been enabled, or sign in.',
              )
            : error}
        </p>
      ))}
      {(downloaded || downloading || downloadError) && (
        <small>
          {tr('MP3 encoder: LAME (Alex Zhukov and contributors).')}{' '}
          <a href={buildPublicUrlPath('/licenses/lamejs/README.txt')} target="_blank" rel="noreferrer">
            {tr('License & source')}
          </a>
        </small>
      )}
      {downloadError && <p role="alert">{downloadError}</p>}
      {(downloadError || storageFailed) && downloadableChunkIds.length > 0 && (
        <ol className={styles.chunks} aria-label={tr('Original audio downloads')} data-testid="ce-recording-chunks">
          {segments
            .filter((segment) => downloadableChunkIds.includes(segment.id))
            .map((segment) => (
              <li key={segment.id}>
                <div className={styles.row}>
                  <strong>
                    {segment.source === 'text'
                      ? tr('Transcript {number}', { number: segment.index + 1 })
                      : tr('Audio {number}', { number: segment.index + 1 })}
                  </strong>
                  <span role="status">{segment.source === 'text' ? tr('Added') : STATUS_LABELS[segment.status]}</span>
                  <div className={styles.actions}>
                    {downloadableChunkIds.includes(segment.id) ? (
                      <button
                        type="button"
                        className={recorderStyles.sessionRecordingButton}
                        onClick={() => onDownload(segment.id)}
                        aria-label={tr('Download chunk {number}', { number: segment.index + 1 })}
                      >
                        {tr('Download audio')}
                      </button>
                    ) : null}
                  </div>
                </div>
              </li>
            ))}
        </ol>
      )}
    </div>
  );
}

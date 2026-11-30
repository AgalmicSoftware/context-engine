import React from 'react';
import { FormText } from 'reactstrap';
import DeferredCommitSlider from './DeferredCommitSlider';
import CESlider from '../Shared/CESlider';
import styles from './SurveyTool.module.scss';
import { DEFAULT_RATING_SCALE, type RatingScale } from '../../utilities/survey/ratingValue.js';
import { tr } from '../../utilities/i18n/translate';

type DeferredRatingSliderProps = {
  value: number;
  scale?: RatingScale;
  answered?: boolean;
  disabled?: boolean;
  onCommit?: (value: number) => void;
};

export const resolveDeferredRatingSliderStyle = (): React.CSSProperties => ({
  width: '200px',
});

const DeferredRatingSlider = ({
  value,
  scale = DEFAULT_RATING_SCALE,
  answered = true,
  disabled = false,
  onCommit,
}: DeferredRatingSliderProps) => (
  <DeferredCommitSlider
    value={value}
    min={scale.min}
    max={scale.max}
    step={scale.step ?? 1}
    tooltip={false}
    disabled={disabled}
    commitUnchanged={!answered}
    className={styles.ratingSlider}
    style={resolveDeferredRatingSliderStyle()}
    onCommit={onCommit}
  >
    {({ value: liveValue, sliderProps }) => (
      <>
        <div className={styles.importanceSlider}>
          <CESlider {...sliderProps} />
        </div>
        <FormText className={styles.ratingLabelText}>
          <span aria-label={tr('Current rating')}>{answered || liveValue !== value ? liveValue : '–'}</span>
        </FormText>
      </>
    )}
  </DeferredCommitSlider>
);

export default DeferredRatingSlider;

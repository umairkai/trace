import { ChevronDown, Pause, Play, RotateCcw, SkipBack, SkipForward } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { UseExecutionState } from '../../hooks/useExecution';
import type { PlaybackSpeed } from '../../types/execution';

const SPEEDS: readonly PlaybackSpeed[] = [0.5, 1, 2, 4];

interface PlaybackBarProps {
  readonly execution: Pick<UseExecutionState, 'status' | 'totalSteps' | 'currentStepIndex' |
    'playbackSpeed' | 'stepForward' | 'stepBackward' | 'togglePlay' | 'reset' | 'jumpToStep' | 'setPlaybackSpeed'>;
  readonly explanation: string;
  readonly line: number | null;
}

export function PlaybackBar({ execution, explanation, line }: PlaybackBarProps) {
  const { status, totalSteps, currentStepIndex, playbackSpeed } = execution;
  const disabled = status === 'loading' || totalSteps === 0;
  const isPlaying = status === 'playing';
  const progress = totalSteps > 1 ? (currentStepIndex / (totalSteps - 1)) * 100 : 0;

  return (
    <section className="playback" aria-label="Playback">
      <div className="playback-controls">
        <div className="transport" role="group" aria-label="Playback controls">
          <button type="button" className="trace-button icon-control" title="Previous step (←)" aria-label="Previous step" aria-keyshortcuts="ArrowLeft" disabled={disabled || currentStepIndex === 0} onClick={execution.stepBackward}>
            <SkipBack size={17} aria-hidden="true" />
          </button>
          <button type="button" className="trace-button icon-control play-button" title={isPlaying ? 'Pause (Space)' : 'Play (Space)'} aria-label={isPlaying ? 'Pause' : 'Play'} aria-keyshortcuts="Space" disabled={disabled || totalSteps < 2} onClick={execution.togglePlay}>
            {isPlaying ? <Pause size={17} fill="currentColor" aria-hidden="true" /> : <Play size={17} fill="currentColor" aria-hidden="true" />}
          </button>
          <button type="button" className="trace-button icon-control" title="Next step (→)" aria-label="Next step" aria-keyshortcuts="ArrowRight" disabled={disabled || currentStepIndex >= totalSteps - 1} onClick={execution.stepForward}>
            <SkipForward size={17} aria-hidden="true" />
          </button>
          <button type="button" className="trace-button icon-control reset-playback" title="Reset (R)" aria-label="Reset playback" aria-keyshortcuts="R" disabled={disabled || (currentStepIndex === 0 && !isPlaying)} onClick={execution.reset}>
            <RotateCcw size={17} aria-hidden="true" />
          </button>
        </div>
        <div className="timeline-group">
          <input
            type="range"
            className="execution-timeline"
            aria-label="Execution timeline"
            aria-valuetext={disabled ? 'No steps' : `Step ${currentStepIndex + 1} of ${totalSteps}`}
            min={0}
            max={Math.max(1, totalSteps - 1)}
            value={disabled ? 0 : currentStepIndex}
            disabled={disabled || totalSteps < 2}
            style={{ '--progress': `${disabled ? 0 : progress}%` } as CSSProperties}
            onChange={(event) => execution.jumpToStep(Number(event.target.value))}
          />
          <span className="step-counter">{disabled ? 'No steps' : <>Step <strong>{currentStepIndex + 1}</strong> of {totalSteps}</>}</span>
        </div>
        <div className="speed-control">
          <select className="trace-button" aria-label="Playback speed" value={playbackSpeed} onChange={(event) => execution.setPlaybackSpeed(Number(event.target.value) as PlaybackSpeed)}>
            {SPEEDS.map((speed) => <option key={speed} value={speed}>{speed}×</option>)}
          </select>
          <ChevronDown size={14} aria-hidden="true" />
        </div>
      </div>
      <div className="step-explanation" aria-live={isPlaying ? 'off' : 'polite'} aria-atomic="true">
        <span className="step-location">{line === null ? 'Execution' : `Line ${line}`}</span>
        <p>{explanation}</p>
      </div>
    </section>
  );
}

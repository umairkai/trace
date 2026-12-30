import { ArrowRight } from 'lucide-react';
import type { StackFrame } from '../../types/execution';

interface CallStackPanelProps {
  readonly frames: readonly StackFrame[];
  readonly onSelectFrame: (frameId: string) => void;
}

export function CallStackPanel({ frames, onSelectFrame }: CallStackPanelProps) {
  if (frames.length === 0) {
    return (
      <div className="visualization-empty">
        <h2>No active calls</h2>
        <p>Step through the program to see which functions Python is running.</p>
      </div>
    );
  }

  return (
    <div className="stack-view trace-scroll">
      <p>The current call appears first. Choose a call to see its variables in Memory.</p>
      <ol className="stack-list">
        {[...frames].reverse().map((frame, index) => (
          <li key={frame.id}>
            <button type="button" aria-current={index === 0 ? 'step' : undefined} onClick={() => onSelectFrame(frame.id)}>
              <span className="stack-call">
                <code translate="no">{frame.signature}</code>
                {frame.returnValue !== undefined && <span>Returns <code translate="no">{frame.returnValue}</code></span>}
              </span>
              <span className="stack-line">Line {frame.line}</span>
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

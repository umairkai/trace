import { CornerDownRight } from 'lucide-react';
import type { FunctionRunSummary } from '../../types/execution';

interface FunctionResultBannerProps {
  readonly summary: FunctionRunSummary;
}

export function FunctionResultBanner({ summary }: FunctionResultBannerProps) {
  return (
    <section className="function-result" aria-label="Function result">
      <CornerDownRight size={15} aria-hidden="true" className="function-result-icon" />
      <div className="function-result-body">
        <div className="function-result-main">
          <span className="function-result-tag">fn</span>
          <code className="function-result-call" translate="no">
            {summary.invocation}
          </code>
          <span className="function-result-arrow" aria-hidden="true">
            →
          </span>
          <span className="sr-only">Return value:</span>
          <code className="function-result-return" translate="no">
            {summary.returnValue}
          </code>
          <span className="function-result-type">{summary.returnType}</span>
        </div>
        <div className="function-result-mutations">
          {summary.changedArguments.length > 0 ? (
            <>
              <span className="function-result-mutations-label">Changed mutable arguments</span>
              {summary.changedArguments.map((arg) => (
                <span className="function-result-mutation" key={arg.name}>
                  <code>{arg.name}</code>
                  <span className="function-result-before">{arg.before}</span>
                  <span aria-hidden="true">→</span>
                  <span className="function-result-after">{arg.after}</span>
                  <span className="function-result-type">{arg.type}</span>
                </span>
              ))}
            </>
          ) : (
            <>
              <span className="function-result-mutations-label">Arguments</span>
              <span className="function-result-unchanged">No mutable arguments changed</span>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

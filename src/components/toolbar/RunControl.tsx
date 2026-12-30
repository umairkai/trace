import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, Loader2, Play, RotateCcw, Square, TriangleAlert } from 'lucide-react';
import type {
  ExecutionMode,
  FunctionAnalysis,
  FunctionDefinition,
  FunctionParameter,
} from '../../types/execution';

interface RunControlProps {
  readonly isRunning: boolean;
  readonly runMode: ExecutionMode;
  readonly functionAnalysis: FunctionAnalysis | null;
  readonly isAnalyzingFunctions: boolean;
  readonly functionAnalysisError: string | null;
  readonly selectedFunctionName: string | null;
  readonly functionArgumentValues: Readonly<Record<string, string>>;
  readonly onRunModeChange: (mode: ExecutionMode) => void;
  readonly onSelectFunction: (name: string) => void;
  readonly onFunctionArgumentChange: (name: string, value: string) => void;
  readonly onResetFunctionArguments: () => void;
  readonly onRun: () => void;
  readonly onRunFunction: () => void;
  readonly onStop: () => void;
}

function isRequiredParameter(param: FunctionParameter): boolean {
  return (
    (param.kind === 'positional-only' ||
      param.kind === 'positional' ||
      param.kind === 'keyword-only') &&
    !param.hasDefault
  );
}

function formatParameterLabel(param: FunctionParameter): string {
  if (param.kind === 'var-positional') return `*${param.name}`;
  if (param.kind === 'var-keyword') return `**${param.name}`;
  return param.name;
}

function formatPlaceholder(param: FunctionParameter): string {
  if (param.kind === 'var-positional') return 'e.g. (1, 2)';
  if (param.kind === 'var-keyword') return "e.g. {'verbose': True}";
  if (param.hasDefault) return `default: ${param.defaultSource ?? ''}`;
  const annotation = (param.annotation ?? '').toLowerCase();
  if (annotation.includes('bool')) return 'True or False';
  if (annotation.includes('int')) return 'e.g. 5';
  if (annotation.includes('float')) return 'e.g. 3.14';
  if (annotation === 'str' || annotation.startsWith('str[')) return "e.g. 'Ada'";
  if (annotation.includes('dict')) return "e.g. {'a': 1}";
  if (annotation.includes('list')) return 'e.g. [1, 2, 3]';
  if (annotation.includes('tuple')) return 'e.g. (1, 2)';
  return "Python literal, e.g. 5, 'text', True, [1, 2]";
}

function formatParameterMeta(param: FunctionParameter): string | null {
  if (param.hasDefault) {
    const suffix = param.kind === 'keyword-only' ? ' · keyword-only' : '';
    return `Optional — leave blank to use ${param.defaultSource ?? 'default'}${suffix}`;
  }
  if (param.kind === 'keyword-only') return 'Keyword-only argument';
  if (param.kind === 'positional-only') return 'Positional-only argument';
  if (param.kind === 'var-positional') return 'Optional tuple of extra positional arguments';
  if (param.kind === 'var-keyword') return 'Optional dict of extra keyword arguments';
  return null;
}

function summarizeLines(statements: FunctionAnalysis['topLevelStatements']): string {
  const lines = statements.map((item) => item.line);
  if (lines.length <= 4) return lines.join(', ');
  return `${lines.slice(0, 4).join(', ')} +${lines.length - 4} more`;
}

export function RunControl({
  isRunning,
  runMode,
  functionAnalysis,
  isAnalyzingFunctions,
  functionAnalysisError,
  selectedFunctionName,
  functionArgumentValues,
  onRunModeChange,
  onSelectFunction,
  onFunctionArgumentChange,
  onResetFunctionArguments,
  onRun,
  onRunFunction,
  onStop,
}: RunControlProps) {
  const [open, setOpen] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverId = useId();

  const functions = functionAnalysis?.functions ?? [];
  const selectedFunction = useMemo<FunctionDefinition | null>(() => {
    return (
      functions.find((item) => item.name === selectedFunctionName) ??
      functions[0] ??
      null
    );
  }, [functions, selectedFunctionName]);
  const topLevelStatements = functionAnalysis?.topLevelStatements ?? [];
  const hasTopLevelWarning = runMode === 'function' && topLevelStatements.length > 0;
  const selectedIsAsync = Boolean(selectedFunction?.isAsync);
  const topLevelLineLabel =
    topLevelStatements.length === 1
      ? `Line ${topLevelStatements[0]?.line ?? ''}`
      : `Lines ${summarizeLines(topLevelStatements)}`;
  const topLevelVerb = topLevelStatements.length === 1 ? 'executes' : 'execute';
  const missingRequired = selectedFunction
    ? selectedFunction.parameters.filter(
        (param) =>
          isRequiredParameter(param) &&
          (functionArgumentValues[param.name] ?? '').trim().length === 0,
      )
    : [];
  const hasAnyArgumentValue = Object.values(functionArgumentValues).some(
    (value) => value.trim().length > 0,
  );

  useEffect(() => {
    if (!open) return;

    const dismissOutside = (event: Event) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };

    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('focusin', dismissOutside);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open]);

  useEffect(() => {
    if (isRunning && open) setOpen(false);
  }, [isRunning, open]);

  useEffect(() => {
    setAttempted(false);
  }, [runMode, selectedFunction?.name]);

  const runLabel = runMode === 'function' ? 'Run function' : 'Run';
  const runTitle = runMode === 'function'
    ? selectedFunction
      ? `Run ${selectedFunction.name}() (⌘ / Ctrl + Enter)${hasTopLevelWarning ? ' — top-level code runs first' : ''}`
      : 'Run function (⌘ / Ctrl + Enter)'
    : 'Run program (⌘ / Ctrl + Enter)';

  const handleFunctionSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedFunction || selectedIsAsync) return;
    if (missingRequired.length > 0) {
      setAttempted(true);
      return;
    }
    setOpen(false);
    onRunFunction();
  };

  const handleProgramRun = () => {
    setOpen(false);
    onRun();
  };

  return (
    <div className="run-control" ref={rootRef}>
      <button
        type="button"
        className="trace-button run-button run-primary"
        onClick={isRunning ? onStop : onRun}
        aria-keyshortcuts={isRunning ? 'Escape' : 'Meta+Enter Control+Enter'}
        aria-label={
          isRunning
            ? 'Stop'
            : runMode === 'function' && selectedFunction
              ? `Run function ${selectedFunction.name}`
              : runMode === 'function'
                ? 'Run function'
                : 'Run program'
        }
        title={isRunning ? 'Stop execution (Esc)' : runTitle}
      >
        {isRunning ? (
          <Square size={14} fill="currentColor" aria-hidden="true" />
        ) : (
          <Play size={15} fill="currentColor" aria-hidden="true" />
        )}
        {isRunning ? 'Stop' : runLabel}
        {!isRunning && hasTopLevelWarning && (
          <span className="run-warning-dot" aria-hidden="true" />
        )}
      </button>
      <button
        ref={triggerRef}
        type="button"
        className="trace-button run-menu-trigger"
        aria-label="Run options"
        aria-expanded={open}
        aria-controls={popoverId}
        title="Choose Run Program or Run Function"
        disabled={isRunning}
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronDown size={15} aria-hidden="true" />
      </button>

      <div
        id={popoverId}
        hidden={!open}
        className="disclosure-content run-popover"
        role="dialog"
        aria-label="Run options"
      >
        {open && (
          <div className="run-popover-inner">
            <div className="run-popover-head">
              <p className="run-popover-title">Run mode</p>
              <div className="run-mode-tabs" role="group" aria-label="Execution mode">
                <button
                  type="button"
                  aria-pressed={runMode === 'program'}
                  onClick={() => onRunModeChange('program')}
                >
                  Run Program
                </button>
                <button
                  type="button"
                  aria-pressed={runMode === 'function'}
                  onClick={() => onRunModeChange('function')}
                >
                  Run Function
                </button>
              </div>
            </div>

            {runMode === 'program' ? (
              <div className="run-program-panel">
                <p className="run-popover-copy">
                  Execute the whole file from top to bottom and trace every statement.
                </p>
                <div className="run-popover-footer">
                  <button
                    type="button"
                    className="trace-button run-button"
                    onClick={handleProgramRun}
                  >
                    <Play size={14} fill="currentColor" aria-hidden="true" />
                    Run program
                  </button>
                </div>
              </div>
            ) : (
              <form className="run-function-panel" onSubmit={handleFunctionSubmit}>
                {functionAnalysisError && (
                  <p className="run-popover-error" role="alert">
                    {functionAnalysisError}
                  </p>
                )}

                {functionAnalysis?.syntaxError ? (
                  <p className="run-popover-error" role="alert">
                    Fix the syntax error on line {functionAnalysis.syntaxError.line}:{' '}
                    {functionAnalysis.syntaxError.message}
                  </p>
                ) : functions.length === 0 ? (
                  <div className="run-empty-functions" role="status">
                    {isAnalyzingFunctions ? (
                      <>
                        <Loader2 size={14} className="run-spinner" aria-hidden="true" />
                        <span>Analyzing top-level functions…</span>
                      </>
                    ) : (
                      <span>
                        No top-level functions found. Define one with{' '}
                        <code>def name(...):</code> in the editor.
                      </span>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="run-field-group">
                      <label className="run-field-label" htmlFor={`${popoverId}-function`}>
                        Function
                      </label>
                      <div className="run-select-wrap">
                        <select
                          id={`${popoverId}-function`}
                          className="run-select"
                          value={selectedFunction?.name ?? ''}
                          onChange={(event) => onSelectFunction(event.target.value)}
                        >
                          {functions.map((item) => (
                            <option key={`${item.name}-${item.line}`} value={item.name}>
                              {item.name}
                              {item.isAsync ? ' (async)' : ''} · line {item.line}
                            </option>
                          ))}
                        </select>
                        <ChevronDown size={14} aria-hidden="true" />
                      </div>
                      {selectedFunction && (
                        <code className="run-signature" translate="no">
                          {selectedFunction.isAsync ? 'async ' : ''}def {selectedFunction.signature}
                        </code>
                      )}
                    </div>

                    {selectedIsAsync && (
                      <p className="run-popover-error" role="note">
                        Async functions are not supported in Run Function mode because Python runs
                        synchronously in the browser worker. Define a regular def function instead.
                      </p>
                    )}

                    {selectedFunction && hasTopLevelWarning && (
                      <div className="run-top-level-warning" role="note">
                        <TriangleAlert size={16} aria-hidden="true" />
                        <div>
                          <strong>
                            Top-level code runs before {selectedFunction.name}()
                          </strong>
                          <p>
                            {topLevelLineLabel} {topLevelVerb} first and may print output, request
                            input, or change state before the function is called.
                          </p>
                          <ul>
                            {topLevelStatements.slice(0, 3).map((statement) => (
                              <li key={`${statement.line}-${statement.endLine}`}>
                                <span>L{statement.line}</span>
                                <code>{statement.summary}</code>
                              </li>
                            ))}
                            {topLevelStatements.length > 3 && (
                              <li>
                                <span />
                                <code>+{topLevelStatements.length - 3} more top-level statements</code>
                              </li>
                            )}
                          </ul>
                        </div>
                      </div>
                    )}

                    <div className="run-arguments">
                      <div className="run-arguments-head">
                        <span>Arguments</span>
                        {selectedFunction && isAnalyzingFunctions && (
                          <span className="run-analysis-badge">
                            <Loader2 size={12} className="run-spinner" aria-hidden="true" />
                            Updating…
                          </span>
                        )}
                      </div>

                      {selectedFunction && selectedFunction.parameters.length === 0 ? (
                        <p className="run-args-empty">This function takes no arguments.</p>
                      ) : (
                        <div className="run-fields-list">
                          {selectedFunction?.parameters.map((param) => {
                            const inputId = `${popoverId}-arg-${param.name}`;
                            const value = functionArgumentValues[param.name] ?? '';
                            const required = isRequiredParameter(param);
                            const showMissing =
                              attempted && required && value.trim().length === 0;
                            const meta = formatParameterMeta(param);
                            return (
                              <div className="run-field-group" key={param.name}>
                                <label className="run-field-label" htmlFor={inputId}>
                                  <code>
                                    {formatParameterLabel(param)}
                                    {param.annotation ? `: ${param.annotation}` : ''}
                                  </code>
                                  {required && <span className="run-required-mark">required</span>}
                                </label>
                                <input
                                  id={inputId}
                                  type="text"
                                  className="run-input"
                                  value={value}
                                  placeholder={formatPlaceholder(param)}
                                  spellCheck={false}
                                  autoComplete="off"
                                  autoCapitalize="off"
                                  autoCorrect="off"
                                  aria-invalid={showMissing || undefined}
                                  aria-describedby={meta ? `${inputId}-meta` : undefined}
                                  onChange={(event) =>
                                    onFunctionArgumentChange(param.name, event.target.value)
                                  }
                                />
                                {meta && (
                                  <span className="run-field-hint" id={`${inputId}-meta`}>
                                    {meta}
                                  </span>
                                )}
                                {showMissing && (
                                  <span className="run-field-error" role="alert">
                                    Required argument is empty.
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <p className="run-literal-note">
                        Values are parsed as Python literals (never executed). Supports numbers,
                        strings, True/False, None, lists, dicts, and tuples.
                      </p>
                    </div>

                    <div className="run-popover-footer">
                      <button
                        type="button"
                        className="trace-button run-reset-button"
                        onClick={onResetFunctionArguments}
                        disabled={!hasAnyArgumentValue}
                      >
                        <RotateCcw size={13} aria-hidden="true" />
                        Reset
                      </button>
                      <button
                        type="submit"
                        className="trace-button run-button"
                        disabled={selectedIsAsync}
                      >
                        <Play size={14} fill="currentColor" aria-hidden="true" />
                        Run function
                      </button>
                    </div>
                  </>
                )}
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

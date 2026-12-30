import { BookOpen, ChevronDown, SlidersHorizontal } from 'lucide-react';
import { SAMPLE_CATEGORY_ORDER, SAMPLE_PROGRAMS, STEP_LIMIT_PRESETS } from '../../engine';
import type {
  ExecutionMode,
  FunctionAnalysis,
  SampleProgram,
  StepLimitPreset,
} from '../../types/execution';
import { TraceWordmark } from '../common/TraceWordmark';
import { Disclosure } from '../common/Disclosure';
import { RunControl } from './RunControl';

interface ExecutionToolbarProps {
  readonly sample: SampleProgram | null;
  readonly isRunning: boolean;
  readonly engineLabel: string;
  readonly showDetails: boolean;
  readonly maxSteps: StepLimitPreset;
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
  readonly onMaxStepsChange: (limit: StepLimitPreset) => void;
  readonly onShowDetails: (show: boolean) => void;
  readonly onSelectSample: (sampleId: string) => void;
  readonly onRun: () => void;
  readonly onRunFunction: () => void;
  readonly onOpenScene: () => void;
  readonly onStop: () => void;
}

const SHORTCUTS = [
  ['Run code', '⌘ / Ctrl + Enter'],
  ['Play or pause', 'Space'],
  ['Previous or next step', '← / →'],
  ['Reset playback', 'R'],
  ['Stop or close menu', 'Esc'],
] as const;

export function ExecutionToolbar({
  sample,
  isRunning,
  engineLabel,
  showDetails,
  maxSteps,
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
  onMaxStepsChange,
  onShowDetails,
  onSelectSample,
  onRun,
  onRunFunction,
  onStop,
  onOpenScene,
}: ExecutionToolbarProps) {
  return (
    <header className="trace-header">
      <div className="trace-header-inner">
        <button type="button" className="wordmark" translate="no" title="Open opening scene" onClick={onOpenScene}>
          <TraceWordmark />
          <span className="sr-only">Trace</span>
        </button>
        <div className="header-actions">
          <Disclosure
            label="Examples"
            trigger={<><BookOpen size={16} aria-hidden="true" /> Examples <ChevronDown size={14} aria-hidden="true" /></>}
            className="examples-menu"
          >
            {(close) => SAMPLE_CATEGORY_ORDER.map((category) => (
              <div key={category} className="example-group">
                <p>{category}</p>
                <ul>
                  {SAMPLE_PROGRAMS.filter((item) => item.category === category).map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        className="example-option"
                        aria-current={item.id === sample?.id ? 'true' : undefined}
                        onClick={() => {
                          close();
                          onSelectSample(item.id);
                        }}
                      >
                        <span>{item.title}</span>
                        <small>{item.summary}</small>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </Disclosure>
          <Disclosure
            label="Settings"
            trigger={<SlidersHorizontal size={18} aria-hidden="true" />}
            triggerClassName="icon-control settings-trigger"
            className="settings-menu"
          >
            {() => (
              <>
                <label className="details-setting">
                  <input type="checkbox" checked={showDetails} onChange={(event) => onShowDetails(event.target.checked)} />
                  Show technical details
                </label>
                <div className="step-limit-setting">
                  <label htmlFor="execution-step-limit">Execution step limit</label>
                  <div className="step-limit-select-wrap">
                    <select
                      id="execution-step-limit"
                      value={maxSteps}
                      onChange={(event) => onMaxStepsChange(Number(event.target.value) as StepLimitPreset)}
                    >
                      {STEP_LIMIT_PRESETS.map((preset) => (
                        <option key={preset.value} value={preset.value}>
                          {preset.label}: {preset.description}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={14} aria-hidden="true" />
                  </div>
                  <p className="step-limit-hint">
                    Saved in your browser. Hard engine cap: 10,000 steps.
                  </p>
                </div>
                <p className="text-ink-muted text-sm">Python runs in your browser using {engineLabel}.</p>
                <h2>Keyboard shortcuts</h2>
                <dl className="shortcut-list">
                  {SHORTCUTS.map(([action, keys]) => (
                    <div key={action}><dt>{action}</dt><dd><kbd>{keys}</kbd></dd></div>
                  ))}
                </dl>
              </>
            )}
          </Disclosure>
          <RunControl
            isRunning={isRunning}
            runMode={runMode}
            functionAnalysis={functionAnalysis}
            isAnalyzingFunctions={isAnalyzingFunctions}
            functionAnalysisError={functionAnalysisError}
            selectedFunctionName={selectedFunctionName}
            functionArgumentValues={functionArgumentValues}
            onRunModeChange={onRunModeChange}
            onSelectFunction={onSelectFunction}
            onFunctionArgumentChange={onFunctionArgumentChange}
            onResetFunctionArguments={onResetFunctionArguments}
            onRun={onRun}
            onRunFunction={onRunFunction}
            onStop={onStop}
          />
        </div>
      </div>
    </header>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, Terminal } from 'lucide-react';
import { getSampleById } from './engine';
import { useExecution } from './hooks/useExecution';
import { useMediaQuery } from './hooks/useMediaQuery';
import { useResizablePanel } from './hooks/useResizablePanel';
import { ConfirmDialog } from './components/common/ConfirmDialog';
import { ResizeHandle } from './components/common/ResizeHandle';
import { ConsolePanel } from './components/console/ConsolePanel';
import { CodeEditor } from './components/editor/CodeEditor';
import { RightPanel } from './components/inspector/RightPanel';
import { ExecutionToolbar } from './components/toolbar/ExecutionToolbar';
import { FunctionResultBanner } from './components/toolbar/FunctionResultBanner';
import { PlaybackBar } from './components/toolbar/PlaybackBar';
import { describeStep } from './components/toolbar/describeStep';
import type { RightPanelMode } from './types/execution';
import { downloadPythonFile, normalizePythonFilename } from './utils/pythonFile';

function hasOwnKeyboardControls(target: EventTarget | null) {
  return target instanceof Element && Boolean(
    target.closest('.monaco-editor, input, textarea, select, [contenteditable], [role="separator"], [role="alertdialog"]'),
  );
}

type Pane = 'editor' | 'visualization';

type PendingAction =
  | { readonly kind: 'example'; readonly sampleId: string; readonly title: string }
  | { readonly kind: 'new-file' }
  | { readonly kind: 'import'; readonly filename: string; readonly content: string };

export function App({ active, onOpenScene }: {
  readonly active: boolean;
  readonly onOpenScene: () => void;
}) {
  const execution = useExecution();
  const [mode, setMode] = useState<RightPanelMode>('flowchart');
  const [mobilePane, setMobilePane] = useState<Pane>('editor');
  const [expandedPane, setExpandedPane] = useState<Pane | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [editorFocusSignal, setEditorFocusSignal] = useState(0);

  const lastConsoleEvent = useRef({ trace: execution.trace, step: -1 });
  const isDesktop = useMediaQuery('(min-width: 900px)');
  const visiblePane = expandedPane ?? (isDesktop ? null : mobilePane);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const split = useResizablePanel({
    direction: 'horizontal',
    initialRatio: 0.4,
    minRatio: 0.3,
    maxRatio: 0.62,
    containerRef: workspaceRef,
  });

  const isRunning = execution.status === 'loading';
  const isWaitingForInput = execution.pendingInput !== null;
  const snapshot = isRunning ? null : execution.currentSnapshot;
  const uncaughtError = snapshot?.error && execution.trace?.finalError &&
    snapshot.index === execution.totalSteps - 1 ? snapshot.error : null;
  const entries = isRunning ? execution.liveInputEntries : (snapshot?.consoleEntries ?? []);
  const consoleEventStep = Math.max(entries.at(-1)?.stepIndex ?? -1, uncaughtError ? snapshot?.index ?? -1 : -1);

  useEffect(() => {
    if (lastConsoleEvent.current.trace !== execution.trace) {
      lastConsoleEvent.current = { trace: execution.trace, step: -1 };
    }
    if (consoleEventStep > lastConsoleEvent.current.step) {
      lastConsoleEvent.current.step = consoleEventStep;
      setConsoleOpen(true);
    }
  }, [consoleEventStep, execution.trace]);

  useEffect(() => {
    if (isWaitingForInput) setConsoleOpen(true);
  }, [isWaitingForInput]);

  const run = useCallback(() => {
    if (execution.code.trim().length > 0) {
      setMobilePane('visualization');
    } else {
      setMobilePane('editor');
    }
    setConsoleOpen(false);
    void execution.run();
  }, [execution]);

  const applySample = useCallback((sampleId: string) => {
    const sample = getSampleById(sampleId);
    setMode(sample.recommendedView ?? 'flowchart');
    setMobilePane('visualization');
    setConsoleOpen(false);
    execution.selectSample(sampleId);
  }, [execution]);

  const applyNewFile = useCallback(() => {
    execution.createNewFile();
    setConsoleOpen(false);
    setMobilePane('editor');
    setEditorFocusSignal((count) => count + 1);
  }, [execution]);

  const applyImport = useCallback((rawFilename: string, content: string) => {
    execution.importFile(rawFilename, content);
    setConsoleOpen(false);
    setMobilePane('editor');
    setEditorFocusSignal((count) => count + 1);
  }, [execution]);

  const requestSelectSample = useCallback((sampleId: string) => {
    const sample = getSampleById(sampleId);
    if (execution.hasUnsavedChanges) {
      setPendingAction({ kind: 'example', sampleId: sample.id, title: sample.title });
      return;
    }
    applySample(sampleId);
  }, [execution.hasUnsavedChanges, applySample]);

  const requestNewFile = useCallback(() => {
    if (execution.hasUnsavedChanges) {
      setPendingAction({ kind: 'new-file' });
      return;
    }
    applyNewFile();
  }, [execution.hasUnsavedChanges, applyNewFile]);

  const requestImportFile = useCallback((rawFilename: string, content: string) => {
    const normalized = normalizePythonFilename(rawFilename);
    if (execution.hasUnsavedChanges) {
      setPendingAction({ kind: 'import', filename: normalized, content });
      return;
    }
    applyImport(normalized, content);
  }, [execution.hasUnsavedChanges, applyImport]);

  const handleDownloadFile = useCallback(() => {
    downloadPythonFile(execution.filename, execution.code);
    execution.markDownloaded();
  }, [execution]);

  const confirmPendingAction = useCallback(() => {
    const action = pendingAction;
    setPendingAction(null);
    if (!action) return;
    if (action.kind === 'example') applySample(action.sampleId);
    else if (action.kind === 'new-file') applyNewFile();
    else applyImport(action.filename, action.content);
  }, [pendingAction, applySample, applyNewFile, applyImport]);

  function togglePane(pane: Pane) {
    setMobilePane(pane);
    setExpandedPane((current) => current === pane ? null : pane);
  }

  useEffect(() => {
    if (!active || pendingAction !== null) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === 'Escape' && isRunning) {
        event.preventDefault();
        execution.cancel();
        return;
      }
      if (event.defaultPrevented) return;

      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        if (!isRunning) run();
        return;
      }

      if (event.key === 'Escape' && expandedPane) {
        event.preventDefault();
        setMobilePane(expandedPane);
        setExpandedPane(null);
        document.getElementById(`${expandedPane}-expand`)?.focus();
        return;
      }

      if (isRunning || event.altKey || event.metaKey || event.ctrlKey || hasOwnKeyboardControls(event.target)) return;

      if (event.code === 'Space') {
        if (event.target instanceof Element && event.target.closest('button, a, summary, .react-flow')) return;
        event.preventDefault();
        execution.togglePlay();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        execution.stepForward();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        execution.stepBackward();
      } else if (event.key.toLowerCase() === 'r') {
        event.preventDefault();
        execution.reset();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [active, pendingAction, execution, expandedPane, isRunning, run]);

  const sourceLine = snapshot ? execution.trace?.sourceCode.split('\n')[snapshot.line - 1]?.trim() : undefined;
  const analysisFunctions = execution.functionAnalysis?.functions ?? [];
  const selectedFunction =
    analysisFunctions.find((item) => item.name === execution.selectedFunctionName) ??
    analysisFunctions[0];
  const explanation = isRunning
    ? isWaitingForInput
      ? 'Waiting for your input in the console…'
      : execution.loadingPhase === 'initializing'
        ? 'Getting Python ready…'
        : execution.runMode === 'function' && selectedFunction
          ? `Running ${selectedFunction.name}() after module setup…`
          : 'Running your Python code…'
    : snapshot && execution.trace
      ? describeStep(snapshot, sourceLine, Boolean(uncaughtError))
      : execution.code.trim().length === 0
        ? 'Write Python code or open an example to trace how it runs.'
        : 'Run your code to see it execute one step at a time.';
  const jumpToNode = useCallback((nodeId: string) => {
    if (!nodeId) return;
    const step = execution.trace?.snapshots.find((item) => item.activeNodeId === nodeId);
    if (step) execution.jumpToStep(step.index);
  }, [execution.trace, execution.jumpToStep]);

  const limitError = !isRunning && execution.trace?.finalError?.type === 'TraceLimitError'
    ? execution.trace.finalError
    : null;

  const codeHasChanged = Boolean(execution.trace && execution.trace.sourceCode !== execution.code);

  const headingTitle = execution.sample && !execution.isDirty
    ? execution.sample.title
    : execution.filename;

  const headingDescription = execution.sample && !execution.isDirty
    ? execution.sample.summary
    : execution.code.trim().length === 0
      ? 'Write Python here, or choose an example from Examples.'
      : codeHasChanged
        ? 'Run again to see your latest changes.'
        : execution.trace
          ? 'Follow your program one step at a time.'
          : 'Auto-saved in your browser. Press Run to trace it.';

  const dialogCopy = pendingAction === null
    ? null
    : pendingAction.kind === 'example'
      ? {
          title: 'Replace your code?',
          description: `Loading “${pendingAction.title}” will replace the current contents of ${execution.filename}.`,
          confirmLabel: 'Load example',
        }
      : pendingAction.kind === 'new-file'
        ? {
            title: 'Start a new file?',
            description: `Creating main.py will clear the current contents of ${execution.filename}.`,
            confirmLabel: 'New file',
          }
        : {
            title: 'Replace your code?',
            description: `Importing “${pendingAction.filename}” will replace the current contents of ${execution.filename}.`,
            confirmLabel: 'Import file',
          };

  return (
    <div className={`trace-app${showDetails ? ' show-technical-details' : ''}`} data-expanded={expandedPane ?? undefined}>
      <a href="#workspace" className="skip-link">Skip to workspace</a>
      <ExecutionToolbar
        onOpenScene={() => {
          execution.pause();
          onOpenScene();
        }}
        sample={execution.sample}
        isRunning={isRunning}
        engineLabel={execution.engineLabel}
        showDetails={showDetails}
        maxSteps={execution.maxSteps}
        runMode={execution.runMode}
        functionAnalysis={execution.functionAnalysis}
        isAnalyzingFunctions={execution.isAnalyzingFunctions}
        functionAnalysisError={execution.functionAnalysisError}
        selectedFunctionName={execution.selectedFunctionName}
        functionArgumentValues={execution.functionArgumentValues}
        onRunModeChange={execution.setRunMode}
        onSelectFunction={execution.selectFunction}
        onFunctionArgumentChange={execution.setFunctionArgumentValue}
        onResetFunctionArguments={execution.resetFunctionArguments}
        onMaxStepsChange={execution.setMaxSteps}
        onShowDetails={setShowDetails}
        onSelectSample={requestSelectSample}
        onRun={run}
        onRunFunction={run}
        onStop={execution.cancel}
      />

      <main id="workspace" tabIndex={-1} className="trace-main">
        <div className="lesson-heading">
          <h1 translate={execution.sample && !execution.isDirty ? undefined : 'no'}>
            {headingTitle}
          </h1>
          <p>{headingDescription}</p>
        </div>

        {execution.errorBanner && <p role="alert" className="run-error">{execution.errorBanner}</p>}

        {limitError && (
          <div role="alert" className="run-error trace-limit-notice">
            <span>{limitError.message} Recorded steps remain available for navigation.</span>
            <button
              type="button"
              onClick={() => execution.jumpToStep(Math.max(0, execution.totalSteps - 1))}
            >
              Jump to stop
            </button>
          </div>
        )}

        {!isRunning && execution.runMode === 'function' && execution.trace?.functionRun && (
          <FunctionResultBanner summary={execution.trace.functionRun} />
        )}

        {!isDesktop && !expandedPane && (
          <div className="mobile-switcher" role="group" aria-label="Workspace view">
            <button type="button" aria-pressed={mobilePane === 'editor'} onClick={() => setMobilePane('editor')}>Code</button>
            <button type="button" aria-pressed={mobilePane === 'visualization'} onClick={() => setMobilePane('visualization')}>Visualization</button>
          </div>
        )}

        <div className="trace-workspace" ref={workspaceRef}>
          <div className="editor-pane" hidden={visiblePane === 'visualization'} style={visiblePane === null ? { flexBasis: `${split.ratio * 100}%` } : undefined}>
            <CodeEditor
              expanded={expandedPane === 'editor'}
              onToggleExpand={() => togglePane('editor')}
              filename={execution.filename}
              code={execution.code}
              isDirty={execution.isDirty}
              activeLine={snapshot?.line ?? null}
              executedLines={snapshot?.executedLines ?? []}
              error={snapshot?.error ?? null}
              stepDescription={explanation}
              focusSignal={editorFocusSignal}
              onChange={execution.setCode}
              onRename={execution.renameFile}
              onNewFile={requestNewFile}
              onImportFile={requestImportFile}
              onDownloadFile={handleDownloadFile}
              onRunShortcut={() => { if (!isRunning) run(); }}
            />
          </div>
          {visiblePane === null && (
            <ResizeHandle
              orientation="vertical"
              label="Resize code and visualization"
              isDragging={split.isDragging}
              valueNow={split.ratio}
              valueMin={0.3}
              valueMax={0.62}
              onPointerDown={split.handlePointerDown}
              onReset={split.resetRatio}
              onNudge={split.nudge}
            />
          )}
          {(isDesktop || visiblePane === 'visualization') && (
            <RightPanel
              hidden={visiblePane === 'editor'}
              expanded={expandedPane === 'visualization'}
              onToggleExpand={() => togglePane('visualization')}
              mode={mode}
              onChangeMode={setMode}
              snapshot={snapshot}
              sourceLine={sourceLine}
              flowchart={isRunning ? null : execution.trace?.flowchart ?? null}
              selectedFrameId={execution.selectedFrameId}
              onSelectFrame={execution.setSelectedFrameId}
              onJumpToNode={jumpToNode}
              isRunning={isRunning}
            />
          )}
        </div>

        <PlaybackBar execution={execution} explanation={explanation} line={snapshot?.line ?? null} />

        <section className="trace-console">
          <button className="console-toggle" type="button" aria-expanded={consoleOpen} aria-controls="console-content" onClick={() => setConsoleOpen((value) => !value)}>
            <Terminal size={17} aria-hidden="true" />
            Console
            {!consoleOpen && isWaitingForInput && <span className="text-accent-soft">Input needed</span>}
            {!consoleOpen && !isWaitingForInput && uncaughtError && <span className="text-err">Error</span>}
            <ChevronDown size={16} className="console-chevron" aria-hidden="true" />
          </button>
          <div id="console-content" hidden={!consoleOpen} className="console-content">
            <ConsolePanel
              entries={entries}
              activeError={snapshot?.error ?? null}
              onClear={execution.clearConsoleOutput}
              onJumpToStep={execution.jumpToStep}
              pendingInput={execution.pendingInput}
              onSubmitInput={execution.submitInput}
              isOpen={consoleOpen}
            />
          </div>
        </section>
      </main>

      <ConfirmDialog
        open={dialogCopy !== null}
        title={dialogCopy?.title ?? ''}
        description={dialogCopy?.description ?? ''}
        confirmLabel={dialogCopy?.confirmLabel ?? 'Continue'}
        onConfirm={confirmPendingAction}
        onCancel={() => setPendingAction(null)}
      />
    </div>
  );
}

export default App;

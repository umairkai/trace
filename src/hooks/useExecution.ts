import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clampMaxSteps,
  createExecutionEngine,
  getSampleById,
  isStepLimitPreset,
  resolveTimeoutMsForSteps,
} from '../engine';
import type {
  ConsoleEntry,
  ExecutionMode,
  ExecutionStatus,
  FunctionAnalysis,
  FunctionCallArgument,
  FunctionCallRequest,
  InputRequest,
  PlaybackSpeed,
  SampleProgram,
  StepLimitPreset,
  TraceResult,
  TraceSnapshot,
} from '../types/execution';
import {
  loadStoredStepLimit,
  saveStoredStepLimit,
} from '../utils/executionSettings';
import {
  DEFAULT_FILENAME,
  loadStoredEditorFile,
  normalizePythonFilename,
  saveStoredEditorFile,
} from '../utils/pythonFile';

const SPEED_INTERVAL_MS: Record<PlaybackSpeed, number> = {
  0.5: 1300,
  1: 700,
  2: 360,
  4: 180,
};

function formatTimestamp(elapsedMs: number): string {
  const safeElapsed = Math.max(0, Math.round(elapsedMs));
  const mins = Math.floor(safeElapsed / 60000);
  const secs = Math.floor((safeElapsed % 60000) / 1000);
  const ms = safeElapsed % 1000;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export type LoadingPhase = 'initializing' | 'executing' | null;

export interface UseExecutionState {
  readonly sample: SampleProgram | null;
  readonly filename: string;
  readonly code: string;
  readonly isDirty: boolean;
  readonly hasUnsavedChanges: boolean;
  readonly status: ExecutionStatus;
  readonly loadingPhase: LoadingPhase;
  readonly engineLabel: string;
  readonly trace: TraceResult | null;
  readonly currentStepIndex: number;
  readonly totalSteps: number;
  readonly currentSnapshot: TraceSnapshot | null;
  readonly selectedFrameId: string | null;
  readonly playbackSpeed: PlaybackSpeed;
  readonly maxSteps: StepLimitPreset;
  readonly errorBanner: string | null;
  readonly pendingInput: InputRequest | null;
  readonly liveInputEntries: readonly ConsoleEntry[];
  readonly runMode: ExecutionMode;
  readonly functionAnalysis: FunctionAnalysis | null;
  readonly isAnalyzingFunctions: boolean;
  readonly functionAnalysisError: string | null;
  readonly selectedFunctionName: string | null;
  readonly functionArgumentValues: Readonly<Record<string, string>>;
  readonly setRunMode: (mode: ExecutionMode) => void;
  readonly selectFunction: (name: string) => void;
  readonly setFunctionArgumentValue: (name: string, value: string) => void;
  readonly resetFunctionArguments: () => void;
  readonly setCode: (nextCode: string) => void;
  readonly selectSample: (sampleId: string) => void;
  readonly createNewFile: () => void;
  readonly renameFile: (nextName: string) => string;
  readonly importFile: (rawFilename: string, content: string) => string;
  readonly markDownloaded: () => void;
  readonly setSelectedFrameId: (frameId: string | null) => void;
  readonly setPlaybackSpeed: (speed: PlaybackSpeed) => void;
  readonly setMaxSteps: (limit: StepLimitPreset) => void;
  readonly run: () => Promise<void>;
  readonly runFunction: () => Promise<void>;
  readonly submitInput: (value: string) => void;
  readonly cancel: () => void;
  readonly stepForward: () => void;
  readonly stepBackward: () => void;
  readonly jumpToStep: (index: number) => void;
  readonly play: () => void;
  readonly pause: () => void;
  readonly togglePlay: () => void;
  readonly reset: () => void;
  readonly clearConsoleOutput: () => void;
}

interface InitialEditorState {
  readonly sample: SampleProgram | null;
  readonly filename: string;
  readonly code: string;
}

function resolveInitialEditorState(): InitialEditorState {
  const stored = loadStoredEditorFile();
  if (stored) {
    const matchedSample = stored.sampleId ? getSampleById(stored.sampleId) : null;
    const validSample = matchedSample && matchedSample.id === stored.sampleId ? matchedSample : null;
    return {
      sample: validSample,
      filename: normalizePythonFilename(stored.filename),
      code: stored.code,
    };
  }
  return {
    sample: null,
    filename: DEFAULT_FILENAME,
    code: '',
  };
}

export function useExecution(): UseExecutionState {
  const engineRef = useRef(createExecutionEngine());
  const abortControllerRef = useRef<AbortController | null>(null);
  const runSequenceRef = useRef<number>(0);
  const pendingInputRef = useRef<InputRequest | null>(null);
  const runStartedAtRef = useRef<number>(performance.now());
  const initialState = useMemo(() => resolveInitialEditorState(), []);

  const [sample, setSample] = useState<SampleProgram | null>(initialState.sample);
  const [filename, setFilename] = useState<string>(initialState.filename);
  const [code, setCodeState] = useState<string>(initialState.code);
  const [lastDownloaded, setLastDownloaded] = useState<{ filename: string; code: string } | null>(
    null,
  );
  const [status, setStatus] = useState<ExecutionStatus>('idle');
  const [loadingPhase, setLoadingPhase] = useState<LoadingPhase>(null);
  const [trace, setTrace] = useState<TraceResult | null>(null);
  const [currentStepIndex, setCurrentStepIndex] = useState<number>(0);
  const [selectedFrameId, setSelectedFrameId] = useState<string | null>(null);
  const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>(1);
  const [maxSteps, setMaxStepsState] = useState<StepLimitPreset>(() => loadStoredStepLimit());
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [consoleClearedAtStep, setConsoleClearedAtStep] = useState<number>(-1);
  const [pendingInput, setPendingInput] = useState<InputRequest | null>(null);
  const [liveInputEntries, setLiveInputEntries] = useState<ConsoleEntry[]>([]);
  const [runMode, setRunModeState] = useState<ExecutionMode>('program');
  const [functionAnalysis, setFunctionAnalysis] = useState<FunctionAnalysis | null>(null);
  const [isAnalyzingFunctions, setIsAnalyzingFunctions] = useState(false);
  const [functionAnalysisError, setFunctionAnalysisError] = useState<string | null>(null);
  const [selectedFunctionName, setSelectedFunctionName] = useState<string | null>(null);
  const [functionArgumentValues, setFunctionArgumentValues] = useState<Record<string, string>>({});
  const analysisSeqRef = useRef(0);

  const totalSteps = trace?.snapshots.length ?? 0;
  const isExecutionLoading = status === 'loading';

  const rawSnapshot = useMemo<TraceSnapshot | null>(() => {
    if (!trace || trace.snapshots.length === 0) return null;
    return trace.snapshots[currentStepIndex] ?? trace.snapshots[0] ?? null;
  }, [trace, currentStepIndex]);

  const compactTraceIndex = useMemo(() => {
    if (!trace?.compactSnapshots) return null;
    const lineFirstStep = new Map<number, number>();
    const nodeFirstStep = new Map<string, number>();
    const edgeFirstStep = new Map<string, number>();
    if (trace.flowchart.nodes.some((node) => node.id === 'start')) {
      nodeFirstStep.set('start', 0);
    }
    for (const snap of trace.snapshots) {
      if (!lineFirstStep.has(snap.line)) {
        lineFirstStep.set(snap.line, snap.index);
      }
      if (snap.activeNodeId && !nodeFirstStep.has(snap.activeNodeId)) {
        nodeFirstStep.set(snap.activeNodeId, snap.index);
      }
      if (snap.activeEdgeId && !edgeFirstStep.has(snap.activeEdgeId)) {
        edgeFirstStep.set(snap.activeEdgeId, snap.index);
      }
    }
    return {
      lines: Array.from(lineFirstStep.entries()),
      nodes: Array.from(nodeFirstStep.entries()),
      edges: Array.from(edgeFirstStep.entries()),
      consoleEntries: trace.consoleEntries ?? [],
    };
  }, [trace]);

  const currentSnapshot = useMemo<TraceSnapshot | null>(() => {
    if (!rawSnapshot) return null;
    if (compactTraceIndex) {
      const step = rawSnapshot.index;
      const executedLines: number[] = [];
      for (const [line, firstStep] of compactTraceIndex.lines) {
        if (firstStep <= step) executedLines.push(line);
      }
      const visitedNodeIds: string[] = [];
      for (const [id, firstStep] of compactTraceIndex.nodes) {
        if (firstStep <= step) visitedNodeIds.push(id);
      }
      const visitedEdgeIds: string[] = [];
      for (const [id, firstStep] of compactTraceIndex.edges) {
        if (firstStep <= step) visitedEdgeIds.push(id);
      }
      const consoleEntries = compactTraceIndex.consoleEntries.filter(
        (entry) => entry.stepIndex <= step && entry.stepIndex > consoleClearedAtStep,
      );
      return {
        ...rawSnapshot,
        executedLines,
        visitedNodeIds,
        visitedEdgeIds,
        consoleEntries,
      };
    }
    if (consoleClearedAtStep < 0) return rawSnapshot;
    const filtered = rawSnapshot.consoleEntries.filter(
      (entry) => entry.stepIndex > consoleClearedAtStep,
    );
    if (filtered.length === rawSnapshot.consoleEntries.length) return rawSnapshot;
    return { ...rawSnapshot, consoleEntries: filtered };
  }, [rawSnapshot, compactTraceIndex, consoleClearedAtStep]);

  const matchesSample = sample !== null && code === sample.code;
  const isDirty = sample !== null ? code !== sample.code : code.length > 0;
  const matchesDownloaded =
    lastDownloaded !== null &&
    lastDownloaded.filename === filename &&
    lastDownloaded.code === code;
  const hasUnsavedChanges = code.trim().length > 0 && !matchesSample && !matchesDownloaded;

  // Persist current filename, code, and active sample reference automatically in localStorage
  useEffect(() => {
    const timerId = window.setTimeout(() => {
      saveStoredEditorFile({
        filename,
        code,
        sampleId: sample?.id ?? null,
      });
    }, 150);
    return () => window.clearTimeout(timerId);
  }, [filename, code, sample]);

  // Follow the active (top) stack frame whenever the execution step or trace changes.
  useEffect(() => {
    if (!rawSnapshot || rawSnapshot.callStack.length === 0) {
      setSelectedFrameId(null);
      return;
    }
    const topFrame = rawSnapshot.callStack[rawSnapshot.callStack.length - 1];
    setSelectedFrameId(topFrame?.id ?? null);
  }, [rawSnapshot]);

  // Detect top-level function definitions with Python AST analysis in the
  // Pyodide worker. Pause while an execution is in flight so the single
  // worker's blocking execution is never disturbed.
  useEffect(() => {
    const seq = ++analysisSeqRef.current;
    const controller = new AbortController();
    setIsAnalyzingFunctions(false);

    if (isExecutionLoading) {
      return () => controller.abort();
    }

    if (code.trim().length === 0) {
      setFunctionAnalysis({ functions: [], topLevelStatements: [] });
      setFunctionAnalysisError(null);
      return () => controller.abort();
    }

    const timer = window.setTimeout(() => {
      if (controller.signal.aborted || seq !== analysisSeqRef.current) return;
      const engine = engineRef.current;
      if (!engine.analyzeFunctions) {
        setFunctionAnalysis({ functions: [], topLevelStatements: [] });
        return;
      }
      setIsAnalyzingFunctions(true);
      setFunctionAnalysisError(null);
      const safeFilename = normalizePythonFilename(filename);
      void engine
        .analyzeFunctions(code, { filename: safeFilename, signal: controller.signal })
        .then((analysis) => {
          if (controller.signal.aborted || seq !== analysisSeqRef.current) return;
          setFunctionAnalysis(analysis);
          setIsAnalyzingFunctions(false);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted || seq !== analysisSeqRef.current) return;
          if (err instanceof Error && err.name === 'AbortError') return;
          setFunctionAnalysisError(
            err instanceof Error ? err.message : 'Unable to analyze functions.',
          );
          setIsAnalyzingFunctions(false);
        });
    }, 260);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [code, filename, isExecutionLoading]);

  // Keep a valid selected function whenever the analyzed definitions change.
  useEffect(() => {
    const functions = functionAnalysis?.functions ?? [];
    if (
      selectedFunctionName &&
      functions.some((item) => item.name === selectedFunctionName)
    ) {
      return;
    }
    const nextName = functions[0]?.name ?? null;
    if (nextName !== selectedFunctionName) {
      setSelectedFunctionName(nextName);
      setFunctionArgumentValues({});
    }
  }, [functionAnalysis, selectedFunctionName]);

  const abortInFlight = useCallback(() => {
    runSequenceRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    pendingInputRef.current = null;
    setPendingInput(null);
    setLiveInputEntries([]);
    engineRef.current.cancel?.();
    setLoadingPhase(null);
  }, []);

  const clearTraceState = useCallback(() => {
    abortInFlight();
    setTrace(null);
    setCurrentStepIndex(0);
    setSelectedFrameId(null);
    setConsoleClearedAtStep(-1);
    setErrorBanner(null);
    setStatus('idle');
  }, [abortInFlight]);

  const runProgram = useCallback(
    async (
      programId: string,
      targetFilename: string,
      sourceCode: string,
      functionCall?: FunctionCallRequest,
    ) => {
      // Cancel any previous in-flight execution before starting a new trace
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const runSeq = ++runSequenceRef.current;

      runStartedAtRef.current = performance.now();
      pendingInputRef.current = null;
      setPendingInput(null);
      setLiveInputEntries([]);
      setStatus('loading');
      setErrorBanner(null);
      setConsoleClearedAtStep(-1);

      try {
        const engine = engineRef.current;
        if (!engine.isReady()) {
          setLoadingPhase('initializing');
          await engine.initialize();
        }
        if (controller.signal.aborted || runSeq !== runSequenceRef.current) return;

        setLoadingPhase('executing');
        const safeMaxSteps = clampMaxSteps(maxSteps);
        const result = await engine.execute(sourceCode, {
          programId,
          filename: targetFilename,
          maxSteps: safeMaxSteps,
          timeoutMs: resolveTimeoutMsForSteps(safeMaxSteps),
          signal: controller.signal,
          ...(functionCall !== undefined ? { functionCall } : {}),
          onInputRequest: (request) => {
            if (controller.signal.aborted || runSeq !== runSequenceRef.current) return;
            pendingInputRef.current = request;
            setPendingInput(request);
          },
        });
        if (controller.signal.aborted || runSeq !== runSequenceRef.current) return;

        pendingInputRef.current = null;
        setPendingInput(null);
        setLiveInputEntries([]);
        setTrace(result);
        setCurrentStepIndex(0);
        const firstSnapshot = result.snapshots[0];
        if (result.snapshots.length === 1 && firstSnapshot?.error) {
          setStatus('error');
        } else {
          setStatus(result.snapshots.length > 0 ? 'ready' : 'completed');
        }
      } catch (err) {
        if (
          controller.signal.aborted ||
          runSeq !== runSequenceRef.current ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          return;
        }
        pendingInputRef.current = null;
        setPendingInput(null);
        setLiveInputEntries([]);
        const message = err instanceof Error ? err.message : 'Execution failed unexpectedly.';
        setErrorBanner(message);
        setStatus('error');
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          setLoadingPhase(null);
        }
      }
    },
    [maxSteps],
  );

  useEffect(() => {
    const engine = engineRef.current;
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      engine.dispose();
    };
  }, []);

  // Playback timer
  useEffect(() => {
    if (status !== 'playing' || totalSteps === 0) return;
    const delay = SPEED_INTERVAL_MS[playbackSpeed];
    const timerId = window.setInterval(() => {
      setCurrentStepIndex((prev) => {
        if (prev >= totalSteps - 1) {
          const last = trace?.snapshots[prev];
          setStatus(last?.error ? 'error' : 'completed');
          return prev;
        }
        return prev + 1;
      });
    }, delay);
    return () => window.clearInterval(timerId);
  }, [status, playbackSpeed, totalSteps, trace]);

  const setCode = useCallback((nextCode: string) => {
    setCodeState(nextCode);
  }, []);

  const setMaxSteps = useCallback((nextLimit: StepLimitPreset) => {
    if (!isStepLimitPreset(nextLimit)) return;
    setMaxStepsState(nextLimit);
    saveStoredStepLimit(nextLimit);
  }, []);

  const setRunMode = useCallback((mode: ExecutionMode) => {
    setRunModeState(mode);
  }, []);

  const selectFunction = useCallback(
    (name: string) => {
      if (name === selectedFunctionName) return;
      setSelectedFunctionName(name);
      setFunctionArgumentValues({});
    },
    [selectedFunctionName],
  );

  const setFunctionArgumentValue = useCallback((name: string, value: string) => {
    setFunctionArgumentValues((prev) => ({ ...prev, [name]: value }));
  }, []);

  const resetFunctionArguments = useCallback(() => {
    setFunctionArgumentValues({});
  }, []);

  const selectSample = useCallback(
    (sampleId: string) => {
      const next = getSampleById(sampleId);
      setRunModeState('program');
      setSelectedFunctionName(null);
      setFunctionArgumentValues({});
      setSample(next);
      setFilename(next.filename);
      setCodeState(next.code);
      setLastDownloaded(null);
      saveStoredEditorFile({ filename: next.filename, code: next.code, sampleId: next.id });
      void runProgram(next.id, next.filename, next.code);
    },
    [runProgram],
  );

  const createNewFile = useCallback(() => {
    clearTraceState();
    setRunModeState('program');
    setSelectedFunctionName(null);
    setFunctionArgumentValues({});
    setSample(null);
    setFilename(DEFAULT_FILENAME);
    setCodeState('');
    setLastDownloaded(null);
    saveStoredEditorFile({ filename: DEFAULT_FILENAME, code: '', sampleId: null });
  }, [clearTraceState]);

  const renameFile = useCallback(
    (nextName: string): string => {
      const normalized = normalizePythonFilename(nextName);
      setFilename(normalized);
      saveStoredEditorFile({
        filename: normalized,
        code,
        sampleId: sample?.id ?? null,
      });
      return normalized;
    },
    [code, sample],
  );

  const importFile = useCallback(
    (rawFilename: string, content: string): string => {
      const normalized = normalizePythonFilename(rawFilename);
      clearTraceState();
      setRunModeState('program');
      setSelectedFunctionName(null);
      setFunctionArgumentValues({});
      setSample(null);
      setFilename(normalized);
      setCodeState(content);
      setLastDownloaded(null);
      saveStoredEditorFile({ filename: normalized, code: content, sampleId: null });
      return normalized;
    },
    [clearTraceState],
  );

  const markDownloaded = useCallback(() => {
    setLastDownloaded({ filename, code });
  }, [filename, code]);

  const rejectFunctionRun = useCallback(
    (message: string) => {
      clearTraceState();
      setErrorBanner(message);
    },
    [clearTraceState],
  );

  const runFunction = useCallback(async () => {
    if (code.trim().length === 0) {
      rejectFunctionRun('Add some Python code before running a function.');
      return;
    }
    const syntaxError = functionAnalysis?.syntaxError;
    if (syntaxError) {
      rejectFunctionRun(
        `Fix the syntax error on line ${syntaxError.line}: ${syntaxError.message}`,
      );
      return;
    }
    const functions = functionAnalysis?.functions ?? [];
    const selected =
      functions.find((item) => item.name === selectedFunctionName) ?? functions[0];
    if (!selected) {
      rejectFunctionRun(
        'No top-level functions found. Define a function with def or switch to Run Program.',
      );
      return;
    }
    if (selected.isAsync) {
      rejectFunctionRun(
        `Async function '${selected.name}()' cannot be run in Run Function mode. Define it as a regular def function instead.`,
      );
      return;
    }
    const missing = selected.parameters.find(
      (param) =>
        (param.kind === 'positional-only' ||
          param.kind === 'positional' ||
          param.kind === 'keyword-only') &&
        !param.hasDefault &&
        (functionArgumentValues[param.name] ?? '').trim().length === 0,
    );
    if (missing) {
      rejectFunctionRun(`Missing required argument '${missing.name}' for ${selected.name}().`);
      return;
    }

    const args: FunctionCallArgument[] = [];
    for (const param of selected.parameters) {
      const source = functionArgumentValues[param.name] ?? '';
      if (source.trim().length === 0) continue;
      args.push({ name: param.name, kind: param.kind, valueSource: source });
    }
    const safeFilename = normalizePythonFilename(filename);
    await runProgram(
      sample?.id ?? safeFilename,
      safeFilename,
      code,
      { functionName: selected.name, arguments: args },
    );
  }, [
    code,
    filename,
    functionAnalysis,
    selectedFunctionName,
    functionArgumentValues,
    sample,
    runProgram,
    rejectFunctionRun,
  ]);

  const run = useCallback(async () => {
    if (runMode === 'function') {
      await runFunction();
      return;
    }
    if (code.trim().length === 0) {
      setErrorBanner('Add some Python code before running.');
      return;
    }
    const safeFilename = normalizePythonFilename(filename);
    await runProgram(sample?.id ?? safeFilename, safeFilename, code);
  }, [runMode, runFunction, runProgram, sample, filename, code]);

  const submitInput = useCallback((value: string) => {
    const current = pendingInputRef.current;
    if (!current) return;
    const engine = engineRef.current;
    if (!engine.submitInput) return;
    try {
      engine.submitInput(current.id, value);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to submit input.';
      setErrorBanner(message);
      return;
    }
    pendingInputRef.current = null;
    setPendingInput(null);
    const entry: ConsoleEntry = {
      id: `live-input-${current.id}`,
      stepIndex: -1,
      stream: 'input',
      text: current.prompt + value,
      ...(current.line !== undefined ? { line: current.line } : {}),
      timestampLabel: formatTimestamp(performance.now() - runStartedAtRef.current),
      inputPrompt: current.prompt,
      inputValue: value,
    };
    setLiveInputEntries((prev) => [...prev, entry]);
  }, []);

  const cancel = useCallback(() => {
    if (!abortControllerRef.current) return;
    abortInFlight();
    setStatus(totalSteps > 0 ? 'paused' : 'idle');
  }, [abortInFlight, totalSteps]);

  const jumpToStep = useCallback(
    (index: number) => {
      if (totalSteps === 0) return;
      const clamped = Math.max(0, Math.min(index, totalSteps - 1));
      setCurrentStepIndex(clamped);
      const snap = trace?.snapshots[clamped];
      if (snap?.error) {
        setStatus('error');
      } else if (clamped >= totalSteps - 1) {
        setStatus('completed');
      } else {
        setStatus('paused');
      }
    },
    [totalSteps, trace],
  );

  const stepForward = useCallback(() => {
    if (totalSteps === 0) return;
    setCurrentStepIndex((prev) => {
      const next = Math.min(prev + 1, totalSteps - 1);
      const snap = trace?.snapshots[next];
      if (snap?.error) {
        setStatus('error');
      } else if (next >= totalSteps - 1) {
        setStatus('completed');
      } else {
        setStatus('paused');
      }
      return next;
    });
  }, [totalSteps, trace]);

  const stepBackward = useCallback(() => {
    if (totalSteps === 0) return;
    setCurrentStepIndex((prev) => {
      const next = Math.max(prev - 1, 0);
      setStatus('paused');
      return next;
    });
  }, [totalSteps]);

  const play = useCallback(() => {
    if (totalSteps === 0) return;
    if (currentStepIndex >= totalSteps - 1) {
      setCurrentStepIndex(0);
    }
    setStatus('playing');
  }, [totalSteps, currentStepIndex]);

  const pause = useCallback(() => {
    setStatus((prev) => (prev === 'playing' ? 'paused' : prev));
  }, []);

  const togglePlay = useCallback(() => {
    if (status === 'playing') {
      pause();
    } else {
      play();
    }
  }, [status, play, pause]);

  const reset = useCallback(() => {
    setConsoleClearedAtStep(-1);
    setCurrentStepIndex(0);
    setStatus(totalSteps > 0 ? 'ready' : 'idle');
  }, [totalSteps]);

  const clearConsoleOutput = useCallback(() => {
    if (rawSnapshot) {
      setConsoleClearedAtStep(rawSnapshot.index);
    }
  }, [rawSnapshot]);

  return {
    sample,
    filename,
    code,
    isDirty,
    hasUnsavedChanges,
    status,
    loadingPhase,
    engineLabel: engineRef.current.label,
    trace,
    currentStepIndex,
    totalSteps,
    currentSnapshot,
    selectedFrameId,
    playbackSpeed,
    maxSteps,
    errorBanner,
    pendingInput,
    liveInputEntries,
    runMode,
    functionAnalysis,
    isAnalyzingFunctions,
    functionAnalysisError,
    selectedFunctionName,
    functionArgumentValues,
    setRunMode,
    selectFunction,
    setFunctionArgumentValue,
    resetFunctionArguments,
    setCode,
    selectSample,
    createNewFile,
    renameFile,
    importFile,
    markDownloaded,
    setSelectedFrameId,
    setPlaybackSpeed,
    setMaxSteps,
    run,
    runFunction,
    submitInput,
    cancel,
    stepForward,
    stepBackward,
    jumpToStep,
    play,
    pause,
    togglePlay,
    reset,
    clearConsoleOutput,
  };
}

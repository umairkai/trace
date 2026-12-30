import type {
  ExecutionEngine,
  ExecutionOptions,
  FunctionAnalysis,
  FunctionAnalysisOptions,
  InputRequest,
  TraceResult,
} from '../types/execution';
import {
  DEFAULT_MAX_STEPS,
  MAX_STEPS_HARD_LIMIT,
  clampMaxSteps,
  resolveTimeoutMsForSteps,
} from './executionLimits';
import {
  INPUT_CONTROL_INTS,
  INPUT_HEADER_BYTES,
  INPUT_MAX_BYTES,
  INPUT_STATUS_SUBMITTED,
} from './inputProtocol';
import type { WorkerRequest, WorkerResponse } from './pyodideWorker';

export { DEFAULT_MAX_STEPS, MAX_STEPS_HARD_LIMIT };
export const DEFAULT_TIMEOUT_MS = 5000;
/** Extra grace period before force-terminating a blocked Web Worker */
const HARD_TIMEOUT_BUFFER_MS = 1200;

export interface PyodideEngineConfig {
  readonly indexURL?: string;
  readonly defaultMaxSteps?: number;
  readonly defaultTimeoutMs?: number;
}

type InputRequestMessage = Extract<WorkerResponse, { type: 'input-request' }>;

interface InputChannel {
  readonly buffer: SharedArrayBuffer;
  readonly control: Int32Array;
  readonly data: Uint8Array;
}

interface ActiveInput {
  readonly requestId: number;
  readonly inputId: number;
  readonly control: Int32Array;
  readonly data: Uint8Array;
  readonly onSubmitted: () => void;
}

type PendingResult = TraceResult | FunctionAnalysis | undefined;

interface PendingRequest {
  readonly kind: 'init' | 'execute' | 'analyze';
  readonly resolve: (value: PendingResult) => void;
  readonly reject: (reason: Error) => void;
  timerId: number | null;
  readonly abortCleanup: (() => void) | null;
  readonly handleInputRequest: ((message: InputRequestMessage) => void) | null;
}

function resolveDefaultIndexURL(): string {
  const base = import.meta.env.BASE_URL ?? '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return new URL(`${normalizedBase}pyodide/`, window.location.origin).href;
}

function createAbortError(message = 'Execution cancelled.'): Error {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

function buildTimeoutTrace(
  code: string,
  programId: string,
  filename: string,
  timeoutMs: number,
  durationMs: number,
): TraceResult {
  const message = `Execution forcefully terminated after ${timeoutMs} ms (unresponsive loop or heavy computation).`;
  const error = {
    type: 'TimeoutError',
    message,
    line: 1,
    traceback: [`TimeoutError: ${message}`],
  };

  return {
    programId,
    sourceCode: code,
    engine: 'pyodide',
    durationMs,
    flowchart: {
      nodes: [
        { id: 'start', kind: 'start', label: 'Start', detail: filename, line: 1, x: 240, y: 16 },
        {
          id: 'err-timeout',
          kind: 'error',
          label: 'TimeoutError',
          detail: `${timeoutMs} ms limit`,
          line: 1,
          x: 240,
          y: 110,
        },
      ],
      edges: [
        {
          id: 'e-start-timeout',
          source: 'start',
          target: 'err-timeout',
          label: 'timeout',
          branch: 'error',
        },
      ],
    },
    snapshots: [
      {
        index: 0,
        line: 1,
        event: 'exception',
        description: message,
        callStack: [
          {
            id: 'frame-0',
            functionName: '<module>',
            signature: filename,
            line: 1,
            depth: 0,
            isActive: true,
            locals: [],
          },
        ],
        globals: [],
        heap: [],
        activeNodeId: 'err-timeout',
        activeEdgeId: 'e-start-timeout',
        visitedNodeIds: ['start', 'err-timeout'],
        visitedEdgeIds: ['e-start-timeout'],
        executedLines: [1],
        consoleEntries: [
          {
            id: 'log-0',
            stepIndex: 0,
            stream: 'stderr',
            text: `TimeoutError: ${message}`,
            line: 1,
            timestampLabel: `00:${String(Math.floor(durationMs / 1000)).padStart(2, '0')}.${String(
              durationMs % 1000,
            ).padStart(3, '0')}`,
          },
        ],
        error,
      },
    ],
    finalError: error,
  };
}

/**
 * Browser-based Python execution engine powered by Pyodide in a dedicated
 * Web Worker. Isolates WASM loading and execution off the main thread,
 * supports hard worker termination for timeouts and cancellation, and
 * emits traces conforming to `ExecutionEngine`.
 */
export class PyodideExecutionEngine implements ExecutionEngine {
  public readonly id = 'pyodide' as const;
  public readonly label = 'Pyodide';

  private readonly config: PyodideEngineConfig;
  private worker: Worker | null = null;
  private ready = false;
  private nextRequestId = 1;
  private pending = new Map<number, PendingRequest>();
  private activeInput: ActiveInput | null = null;
  private initInFlight: Promise<void> | null = null;

  constructor(config: PyodideEngineConfig = {}) {
    this.config = config;
  }

  public isReady(): boolean {
    return this.ready && this.worker !== null;
  }

  private createInputChannel(): InputChannel | null {
    const isolated =
      typeof SharedArrayBuffer !== 'undefined' &&
      (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true;
    if (!isolated) return null;
    try {
      const buffer = new SharedArrayBuffer(INPUT_HEADER_BYTES + INPUT_MAX_BYTES);
      return {
        buffer,
        control: new Int32Array(buffer, 0, INPUT_CONTROL_INTS),
        data: new Uint8Array(buffer, INPUT_HEADER_BYTES, INPUT_MAX_BYTES),
      };
    } catch {
      return null;
    }
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;

    const worker = new Worker(new URL('./pyodideWorker.ts', import.meta.url), {
      type: 'module',
    });

    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const response = event.data;
      if (response.type === 'input-request') {
        const entry = this.pending.get(response.requestId);
        if (!entry || entry.kind !== 'execute') return;
        entry.handleInputRequest?.(response);
        return;
      }

      const entry = this.pending.get(response.requestId);
      if (!entry) return;
      this.pending.delete(response.requestId);
      if (entry.timerId !== null) window.clearTimeout(entry.timerId);
      entry.abortCleanup?.();
      if (this.activeInput?.requestId === response.requestId) {
        this.activeInput = null;
      }

      if (response.type === 'ready') {
        this.ready = true;
        entry.resolve(undefined);
      } else if (response.type === 'result') {
        entry.resolve(response.result);
      } else if (response.type === 'analysis') {
        entry.resolve(response.analysis);
      } else {
        entry.reject(new Error(response.error));
      }
    };

    worker.onerror = (event) => {
      const error = new Error(event.message || 'Pyodide worker encountered an unexpected error.');
      this.resetWorkerWithError(error);
    };

    this.worker = worker;
    return worker;
  }

  private resetWorkerWithError(reason: Error): void {
    const oldWorker = this.worker;
    this.worker = null;
    this.ready = false;
    this.initInFlight = null;
    this.activeInput = null;

    if (oldWorker) {
      oldWorker.onmessage = null;
      oldWorker.onerror = null;
      oldWorker.terminate();
    }

    const entries = Array.from(this.pending.values());
    this.pending.clear();
    for (const entry of entries) {
      if (entry.timerId !== null) window.clearTimeout(entry.timerId);
      entry.abortCleanup?.();
      entry.reject(reason);
    }
  }

  public async initialize(): Promise<void> {
    if (this.isReady()) return;
    if (this.initInFlight) return this.initInFlight;

    const worker = this.ensureWorker();
    const requestId = this.nextRequestId++;
    const indexURL = this.config.indexURL ?? resolveDefaultIndexURL();

    const promise = new Promise<void>((resolve, reject) => {
      this.pending.set(requestId, {
        kind: 'init',
        resolve: () => resolve(),
        reject,
        timerId: null,
        abortCleanup: null,
        handleInputRequest: null,
      });

      const message: WorkerRequest = {
        type: 'init',
        requestId,
        indexURL,
      };
      worker.postMessage(message);
    }).finally(() => {
      this.initInFlight = null;
    });

    this.initInFlight = promise;
    return promise;
  }

  public async analyzeFunctions(
    code: string,
    options?: FunctionAnalysisOptions,
  ): Promise<FunctionAnalysis> {
    const signal = options?.signal;
    if (signal?.aborted) {
      throw createAbortError();
    }
    if (!this.isReady()) {
      await this.initialize();
    }
    if (signal?.aborted) {
      throw createAbortError();
    }

    const worker = this.ensureWorker();
    const requestId = this.nextRequestId++;
    const filename = options?.filename ?? 'main.py';

    return new Promise<FunctionAnalysis>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        this.pending.delete(requestId);
        cleanup();
        reject(createAbortError());
      };
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      this.pending.set(requestId, {
        kind: 'analyze',
        resolve: (value) => {
          if (settled) return;
          settled = true;
          cleanup();
          if (value && 'functions' in value) {
            resolve(value);
          } else {
            reject(new Error('Worker returned an invalid function analysis.'));
          }
        },
        reject: (error) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(error);
        },
        timerId: null,
        abortCleanup: cleanup,
        handleInputRequest: null,
      });

      const message: WorkerRequest = {
        type: 'analyze',
        requestId,
        code,
        filename,
      };
      try {
        worker.postMessage(message);
      } catch (err) {
        if (!settled) {
          settled = true;
          this.pending.delete(requestId);
          cleanup();
          reject(err instanceof Error ? err : new Error('Failed to analyze functions.'));
        }
      }
    });
  }

  public async execute(code: string, options?: ExecutionOptions): Promise<TraceResult> {
    const startedAt = performance.now();
    const programId = options?.programId ?? 'main';
    const filename = options?.filename ?? (programId.endsWith('.py') ? programId : `${programId}.py`);
    const maxSteps = clampMaxSteps(
      options?.maxSteps,
      this.config.defaultMaxSteps ?? DEFAULT_MAX_STEPS,
    );
    const timeoutMs =
      options?.timeoutMs ??
      this.config.defaultTimeoutMs ??
      resolveTimeoutMsForSteps(maxSteps, DEFAULT_TIMEOUT_MS);
    const signal = options?.signal;
    const onInputRequest = options?.onInputRequest;

    if (signal?.aborted) {
      throw createAbortError();
    }

    if (!this.isReady()) {
      await this.initialize();
    }

    if (signal?.aborted) {
      throw createAbortError();
    }

    // Cancel any previous execution still running inside the single worker
    const hasActiveExecution = Array.from(this.pending.values()).some((p) => p.kind === 'execute');
    if (hasActiveExecution) {
      this.resetWorkerWithError(createAbortError('Superseded by a new execution request.'));
      await this.initialize();
    }

    const worker = this.ensureWorker();
    const requestId = this.nextRequestId++;
    const inputChannel = this.createInputChannel();

    return new Promise<TraceResult>((resolve, reject) => {
      let settled = false;
      let watchdogId: number | null = null;
      let watchdogRemainingMs = timeoutMs + HARD_TIMEOUT_BUFFER_MS;
      let watchdogStartedAt = performance.now();
      let waitingForInput = false;
      let inputWaitStartedAt: number | null = null;
      let totalInputWaitMs = 0;

      const clearWatchdog = () => {
        if (watchdogId !== null) {
          window.clearTimeout(watchdogId);
          watchdogId = null;
        }
        const entry = this.pending.get(requestId);
        if (entry) entry.timerId = null;
      };

      const fireHardTimeout = () => {
        if (settled) return;
        settled = true;
        if (watchdogId !== null) {
          window.clearTimeout(watchdogId);
          watchdogId = null;
        }
        if (inputWaitStartedAt !== null) {
          totalInputWaitMs += Math.max(0, performance.now() - inputWaitStartedAt);
          inputWaitStartedAt = null;
        }
        this.activeInput = null;
        this.pending.delete(requestId);
        abortCleanup?.();
        const durationMs = Math.max(
          0,
          Math.round(performance.now() - startedAt - totalInputWaitMs),
        );
        // Terminate unresponsive worker cleanly; it will reboot lazily on next Run
        this.resetWorkerWithError(createAbortError('Worker terminated due to timeout.'));
        resolve(buildTimeoutTrace(code, programId, filename, timeoutMs, durationMs));
      };

      const armWatchdog = () => {
        if (settled || waitingForInput) return;
        const timer = window.setTimeout(fireHardTimeout, Math.max(1, watchdogRemainingMs));
        watchdogId = timer;
        watchdogStartedAt = performance.now();
        const entry = this.pending.get(requestId);
        if (entry) entry.timerId = timer;
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        clearWatchdog();
        this.resetWorkerWithError(createAbortError());
        reject(createAbortError());
      };

      const abortCleanup = signal
        ? () => {
            signal.removeEventListener('abort', onAbort);
          }
        : null;

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      const handleInputRequest = (message: InputRequestMessage) => {
        if (settled || !inputChannel) return;
        waitingForInput = true;
        inputWaitStartedAt = performance.now();
        if (watchdogId !== null) {
          window.clearTimeout(watchdogId);
          watchdogId = null;
          watchdogRemainingMs -= performance.now() - watchdogStartedAt;
          if (watchdogRemainingMs < 1) watchdogRemainingMs = 1;
          const entry = this.pending.get(requestId);
          if (entry) entry.timerId = null;
        }
        this.activeInput = {
          requestId,
          inputId: message.inputId,
          control: inputChannel.control,
          data: inputChannel.data,
          onSubmitted: () => {
            if (settled) return;
            if (inputWaitStartedAt !== null) {
              totalInputWaitMs += Math.max(0, performance.now() - inputWaitStartedAt);
              inputWaitStartedAt = null;
            }
            waitingForInput = false;
            armWatchdog();
          },
        };
        if (onInputRequest) {
          const request: InputRequest = {
            id: message.inputId,
            prompt: message.prompt,
            ...(message.line !== undefined ? { line: message.line } : {}),
          };
          onInputRequest(request);
        }
      };

      this.pending.set(requestId, {
        kind: 'execute',
        resolve: (value) => {
          if (settled) return;
          settled = true;
          if (!value || !('snapshots' in value)) {
            reject(new Error('Worker returned an empty execution result.'));
            return;
          }
          resolve(value);
        },
        reject: (err) => {
          if (settled) return;
          settled = true;
          reject(err);
        },
        timerId: null,
        abortCleanup,
        handleInputRequest,
      });

      armWatchdog();

      const functionCall = options?.functionCall;
      const message: WorkerRequest = {
        type: 'execute',
        requestId,
        code,
        filename,
        programId,
        maxSteps,
        timeoutMs,
        ...(inputChannel ? { sharedBuffer: inputChannel.buffer } : {}),
        ...(functionCall ? { functionCall } : {}),
      };
      try {
        worker.postMessage(message);
      } catch (err) {
        clearWatchdog();
        this.pending.delete(requestId);
        this.activeInput = null;
        abortCleanup?.();
        settled = true;
        reject(err instanceof Error ? err : new Error('Failed to start execution.'));
      }
    });
  }

  public submitInput(inputId: number, value: string): void {
    const active = this.activeInput;
    if (!active || active.inputId !== inputId) return;
    this.activeInput = null;
    const encoded = new TextEncoder().encode(value);
    const byteLength = Math.min(encoded.length, active.data.byteLength);
    active.data.set(encoded.subarray(0, byteLength), 0);
    Atomics.store(active.control, 1, byteLength);
    Atomics.store(active.control, 0, INPUT_STATUS_SUBMITTED);
    Atomics.notify(active.control, 0, 1);
    active.onSubmitted();
  }

  public cancel(): void {
    if (this.pending.size === 0 && !this.worker) return;
    this.resetWorkerWithError(createAbortError());
  }

  public dispose(): void {
    this.resetWorkerWithError(createAbortError('Execution engine disposed.'));
  }
}

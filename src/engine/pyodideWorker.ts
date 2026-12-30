/// <reference lib="webworker" />
import type {
  FunctionAnalysis,
  FunctionCallRequest,
  TraceResult,
} from '../types/execution';
import {
  INPUT_CONTROL_INTS,
  INPUT_HEADER_BYTES,
  INPUT_STATUS_PENDING,
  INPUT_STATUS_SUBMITTED,
} from './inputProtocol';
import { PYTHON_TRACER_SOURCE } from './pythonTracer';

export type WorkerRequest =
  | {
      readonly type: 'init';
      readonly requestId: number;
      readonly indexURL: string;
    }
  | {
      readonly type: 'execute';
      readonly requestId: number;
      readonly code: string;
      readonly filename: string;
      readonly programId: string;
      readonly maxSteps: number;
      readonly timeoutMs: number;
      readonly sharedBuffer?: SharedArrayBuffer;
      readonly functionCall?: FunctionCallRequest;
    }
  | {
      readonly type: 'analyze';
      readonly requestId: number;
      readonly code: string;
      readonly filename: string;
    };

export type WorkerResponse =
  | {
      readonly type: 'ready';
      readonly requestId: number;
    }
  | {
      readonly type: 'result';
      readonly requestId: number;
      readonly result: TraceResult;
    }
  | {
      readonly type: 'analysis';
      readonly requestId: number;
      readonly analysis: FunctionAnalysis;
    }
  | {
      readonly type: 'input-request';
      readonly requestId: number;
      readonly inputId: number;
      readonly prompt: string;
      readonly line?: number;
    }
  | {
      readonly type: 'error';
      readonly requestId: number;
      readonly error: string;
    };

interface PyodideLike {
  runPython: (code: string) => unknown;
  globals: {
    set: (name: string, value: unknown) => void;
    delete: (name: string) => void;
  };
}

type LoadPyodideFn = (options: { indexURL: string }) => Promise<PyodideLike>;

interface ActiveInputRuntime {
  readonly requestId: number;
  readonly control: Int32Array;
  readonly data: Uint8Array;
}

let pyodideInstance: PyodideLike | null = null;
let initPromise: Promise<PyodideLike> | null = null;
let activeInputRuntime: ActiveInputRuntime | null = null;
let nextInputId = 1;
const inputDecoder = new TextDecoder('utf-8');

function requestInputFromPython(prompt: unknown, line?: unknown): string {
  const runtime = activeInputRuntime;
  if (!runtime) {
    throw new Error(
      'Interactive input() requires cross-origin isolation (COOP/COEP headers) with SharedArrayBuffer support.',
    );
  }

  const inputId = nextInputId++;
  const promptText = typeof prompt === 'string' ? prompt : String(prompt ?? '');
  const lineNumber =
    typeof line === 'number' && Number.isFinite(line) ? Math.trunc(line) : undefined;

  Atomics.store(runtime.control, 0, INPUT_STATUS_PENDING);
  Atomics.store(runtime.control, 1, 0);

  const request: WorkerResponse = {
    type: 'input-request',
    requestId: runtime.requestId,
    inputId,
    prompt: promptText,
    ...(lineNumber !== undefined ? { line: lineNumber } : {}),
  };
  self.postMessage(request);

  // Block this worker thread inside synchronous Pyodide execution until the
  // main thread submits a response or terminates the worker on cancellation.
  while (Atomics.load(runtime.control, 0) === INPUT_STATUS_PENDING) {
    Atomics.wait(runtime.control, 0, INPUT_STATUS_PENDING);
  }

  const status = Atomics.load(runtime.control, 0);
  if (status !== INPUT_STATUS_SUBMITTED) {
    throw new Error('Input request was cancelled.');
  }

  const byteLength = Math.max(
    0,
    Math.min(Atomics.load(runtime.control, 1), runtime.data.byteLength),
  );
  const bytes = runtime.data.slice(0, byteLength);
  Atomics.store(runtime.control, 0, INPUT_STATUS_PENDING);
  return inputDecoder.decode(bytes);
}

async function ensurePyodide(indexURL: string): Promise<PyodideLike> {
  if (pyodideInstance) return pyodideInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const normalizedBase = indexURL.endsWith('/') ? indexURL : `${indexURL}/`;
    const moduleUrl = `${normalizedBase}pyodide.mjs`;
    const mod = (await import(/* @vite-ignore */ moduleUrl)) as { loadPyodide: LoadPyodideFn };
    const instance = await mod.loadPyodide({ indexURL: normalizedBase });
    instance.globals.set('__trace_input_bridge__', (prompt: unknown, line?: unknown) =>
      requestInputFromPython(prompt, line),
    );
    instance.runPython(PYTHON_TRACER_SOURCE);
    pyodideInstance = instance;
    return instance;
  })().catch((err: unknown) => {
    initPromise = null;
    throw err;
  });

  return initPromise;
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const message = event.data;

  if (message.type === 'init') {
    try {
      await ensurePyodide(message.indexURL);
      const response: WorkerResponse = { type: 'ready', requestId: message.requestId };
      self.postMessage(response);
    } catch (err) {
      const response: WorkerResponse = {
        type: 'error',
        requestId: message.requestId,
        error: err instanceof Error ? err.message : 'Failed to initialize Pyodide runtime.',
      };
      self.postMessage(response);
    }
    return;
  }

  if (message.type === 'analyze') {
    try {
      if (!pyodideInstance) {
        throw new Error('Pyodide worker is not initialized.');
      }
      const py = pyodideInstance;
      py.globals.set('__trace_src', message.code);
      py.globals.set('__trace_filename', message.filename);

      let jsonText: string;
      try {
        jsonText = String(
          py.runPython('_analyze_functions(__trace_src, filename=__trace_filename)'),
        );
      } finally {
        try {
          py.globals.delete('__trace_src');
          py.globals.delete('__trace_filename');
        } catch {
          // Ignore cleanup errors if globals were already cleared
        }
      }

      const analysis = JSON.parse(jsonText) as FunctionAnalysis;
      const response: WorkerResponse = {
        type: 'analysis',
        requestId: message.requestId,
        analysis,
      };
      self.postMessage(response);
    } catch (err) {
      const response: WorkerResponse = {
        type: 'error',
        requestId: message.requestId,
        error: err instanceof Error ? err.message : 'Python analysis failed inside worker.',
      };
      self.postMessage(response);
    }
    return;
  }

  if (message.type === 'execute') {
    const sharedBuffer = message.sharedBuffer;
    activeInputRuntime = sharedBuffer
      ? {
          requestId: message.requestId,
          control: new Int32Array(sharedBuffer, 0, INPUT_CONTROL_INTS),
          data: new Uint8Array(sharedBuffer, INPUT_HEADER_BYTES),
        }
      : null;

    try {
      if (!pyodideInstance) {
        throw new Error('Pyodide worker is not initialized.');
      }
      const py = pyodideInstance;
      py.globals.set('__trace_src', message.code);
      py.globals.set('__trace_filename', message.filename);
      py.globals.set('__trace_program_id', message.programId);
      py.globals.set('__trace_max_steps', message.maxSteps);
      py.globals.set('__trace_timeout_ms', message.timeoutMs);
      py.globals.set(
        '__trace_function_call_json',
        message.functionCall ? JSON.stringify(message.functionCall) : '',
      );

      let jsonText: string;
      try {
        jsonText = String(
          py.runPython(
            '_trace_user_code(__trace_src, filename=__trace_filename, program_id=__trace_program_id, max_steps=__trace_max_steps, timeout_ms=__trace_timeout_ms, function_call_json=__trace_function_call_json)',
          ),
        );
      } finally {
        try {
          py.globals.delete('__trace_src');
          py.globals.delete('__trace_filename');
          py.globals.delete('__trace_program_id');
          py.globals.delete('__trace_max_steps');
          py.globals.delete('__trace_timeout_ms');
          py.globals.delete('__trace_function_call_json');
        } catch {
          // Ignore cleanup errors if globals were already cleared
        }
      }

      const parsed = JSON.parse(jsonText) as TraceResult;
      const response: WorkerResponse = {
        type: 'result',
        requestId: message.requestId,
        result: parsed,
      };
      self.postMessage(response);
    } catch (err) {
      const response: WorkerResponse = {
        type: 'error',
        requestId: message.requestId,
        error: err instanceof Error ? err.message : 'Python execution failed inside worker.',
      };
      self.postMessage(response);
    } finally {
      activeInputRuntime = null;
    }
  }
};

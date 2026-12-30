import type { ExecutionEngine } from './ExecutionEngine';
import { MockExecutionEngine } from './mockEngine';
import { PyodideExecutionEngine } from './pyodideEngine';

export type EngineKind = 'pyodide' | 'mock';

/**
 * Single factory point for switching execution backends.
 * Defaults to `PyodideExecutionEngine` (Phase 2 Web Worker runtime).
 * Pass `'mock'` to use the deterministic Phase 1 mock engine for dev/testing.
 */
export function createExecutionEngine(kind: EngineKind = 'pyodide'): ExecutionEngine {
  return kind === 'mock' ? new MockExecutionEngine() : new PyodideExecutionEngine();
}

export { MockExecutionEngine } from './mockEngine';
export { PyodideExecutionEngine } from './pyodideEngine';
export type { ExecutionEngine, ExecutionOptions, TraceResult } from './ExecutionEngine';
export {
  DEFAULT_MAX_STEPS,
  MAX_STEPS_HARD_LIMIT,
  STEP_LIMIT_PRESETS,
  clampMaxSteps,
  isStepLimitPreset,
  resolveTimeoutMsForSteps,
} from './executionLimits';
export {
  SAMPLE_PROGRAMS,
  SAMPLE_CATEGORY_ORDER,
  DEFAULT_SAMPLE_ID,
  getSampleById,
} from './samples';

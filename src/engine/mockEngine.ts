import type {
  ExecutionEngine,
  ExecutionOptions,
  TraceResult,
} from './ExecutionEngine';
import type {
  FlowGraphBlueprint,
  FunctionAnalysis,
  FunctionAnalysisOptions,
  TraceSnapshot,
} from '../types/execution';
import {
  FACTORIAL_FLOWCHART,
  FACTORIAL_SNAPSHOTS,
  SAFE_DIVIDE_FLOWCHART,
  SAFE_DIVIDE_SNAPSHOTS,
  TWO_SUM_FLOWCHART,
  TWO_SUM_SNAPSHOTS,
} from './mockData';
import { DEFAULT_SAMPLE_ID } from './samples';

interface MockTraceBundle {
  readonly flowchart: FlowGraphBlueprint;
  readonly snapshots: readonly TraceSnapshot[];
}

const TRACE_REGISTRY: Record<string, MockTraceBundle> = {
  factorial: {
    flowchart: FACTORIAL_FLOWCHART,
    snapshots: FACTORIAL_SNAPSHOTS,
  },
  'two-sum': {
    flowchart: TWO_SUM_FLOWCHART,
    snapshots: TWO_SUM_SNAPSHOTS,
  },
  'safe-divide': {
    flowchart: SAFE_DIVIDE_FLOWCHART,
    snapshots: SAFE_DIVIDE_SNAPSHOTS,
  },
};

/**
 * Phase 1 deterministic mock execution engine.
 * Returns pre-recorded, internally consistent execution snapshots so the full
 * UI can be exercised without booting Pyodide.
 */
export class MockExecutionEngine implements ExecutionEngine {
  public readonly id = 'mock' as const;
  public readonly label = 'Mock Engine';

  private ready = true;

  public isReady(): boolean {
    return this.ready;
  }

  public async initialize(): Promise<void> {
    this.ready = true;
  }

  public async analyzeFunctions(
    _code: string,
    _options?: FunctionAnalysisOptions,
  ): Promise<FunctionAnalysis> {
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 20);
    });
    return { functions: [], topLevelStatements: [] };
  }

  public async execute(code: string, options?: ExecutionOptions): Promise<TraceResult> {
    const startedAt = performance.now();
    const programId = options?.programId ?? DEFAULT_SAMPLE_ID;
    const bundle = TRACE_REGISTRY[programId] ?? TRACE_REGISTRY[DEFAULT_SAMPLE_ID]!;

    // Yield briefly to emulate asynchronous execution scheduling
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 60);
    });

    const lastSnapshot = bundle.snapshots[bundle.snapshots.length - 1];
    const finalError = lastSnapshot?.error;

    return {
      programId,
      sourceCode: code,
      engine: 'mock',
      durationMs: Math.round(performance.now() - startedAt),
      flowchart: bundle.flowchart,
      snapshots: bundle.snapshots,
      ...(finalError !== undefined ? { finalError } : {}),
    };
  }

  public dispose(): void {
    this.ready = false;
  }
}

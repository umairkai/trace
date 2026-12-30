export type ExecutionStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'playing'
  | 'paused'
  | 'completed'
  | 'error';

export type StepEventType =
  | 'module_start'
  | 'line'
  | 'call'
  | 'return'
  | 'mutation'
  | 'output'
  | 'exception'
  | 'complete';

export type VariableChangeKind = 'unchanged' | 'created' | 'updated' | 'returned';

export type PythonValueType =
  | 'int'
  | 'float'
  | 'str'
  | 'bool'
  | 'NoneType'
  | 'list'
  | 'dict'
  | 'tuple'
  | 'set'
  | 'function'
  | 'object';

export interface MemoryVariable {
  /** Variable identifier in scope */
  readonly name: string;
  /** Python type label */
  readonly type: PythonValueType;
  /** Formatted printable representation */
  readonly value: string;
  /** Previous formatted value when updated on this step */
  readonly previousValue?: string;
  /** Optional heap reference ID for mutable / container values */
  readonly refId?: string;
  /** Visual diff state for the current step */
  readonly change: VariableChangeKind;
}

export interface HeapObject {
  readonly id: string;
  readonly type: Extract<PythonValueType, 'list' | 'dict' | 'tuple' | 'set' | 'object'>;
  readonly label: string;
  readonly address: string;
  readonly entries: readonly HeapEntry[];
  /** Python class name for user-defined instances (e.g., "Node", "Counter") */
  readonly className?: string;
  /** True when this heap object first appears at the current step */
  readonly created?: boolean;
  /** True when the container contents were mutated on this step */
  readonly mutated?: boolean;
}

export interface HeapEntry {
  readonly key: string;
  readonly value: string;
  readonly type: PythonValueType;
  /** Target heap object ID when this entry references another heap object */
  readonly refId?: string;
  readonly changed?: boolean;
}

export interface StackFrame {
  readonly id: string;
  readonly functionName: string;
  readonly signature: string;
  readonly line: number;
  readonly depth: number;
  readonly isActive: boolean;
  readonly locals: readonly MemoryVariable[];
  readonly returnValue?: string;
}

export type FlowNodeKind = 'start' | 'step' | 'call' | 'decision' | 'return' | 'error' | 'end';

export interface FlowNodeBlueprint {
  readonly id: string;
  readonly kind: FlowNodeKind;
  readonly label: string;
  readonly detail?: string;
  readonly line: number;
  readonly x: number;
  readonly y: number;
}

export interface FlowEdgeBlueprint {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly label?: string;
  readonly branch?: 'true' | 'false' | 'call' | 'return' | 'error';
}

export interface FlowGraphBlueprint {
  readonly nodes: readonly FlowNodeBlueprint[];
  readonly edges: readonly FlowEdgeBlueprint[];
}

export type ConsoleStream = 'stdout' | 'stderr' | 'system' | 'input';

export interface ConsoleEntry {
  readonly id: string;
  readonly stepIndex: number;
  readonly stream: ConsoleStream;
  readonly text: string;
  readonly line?: number;
  readonly timestampLabel: string;
  /** Prompt displayed when waiting for an interactive `input()` call */
  readonly inputPrompt?: string;
  /** Submitted response captured for an interactive `input()` call */
  readonly inputValue?: string;
}

export interface InputRequest {
  readonly id: number;
  readonly prompt: string;
  readonly line?: number;
}

export type ExecutionMode = 'program' | 'function';

export type FunctionParameterKind =
  | 'positional-only'
  | 'positional'
  | 'var-positional'
  | 'keyword-only'
  | 'var-keyword';

export interface FunctionParameter {
  readonly name: string;
  readonly kind: FunctionParameterKind;
  readonly hasDefault: boolean;
  readonly defaultSource?: string;
  readonly annotation?: string;
}

export interface FunctionDefinition {
  readonly name: string;
  readonly line: number;
  readonly endLine: number;
  readonly signature: string;
  readonly parameters: readonly FunctionParameter[];
  readonly isAsync: boolean;
}

export interface TopLevelStatementSummary {
  readonly line: number;
  readonly endLine: number;
  readonly summary: string;
}

export interface FunctionAnalysis {
  readonly functions: readonly FunctionDefinition[];
  readonly topLevelStatements: readonly TopLevelStatementSummary[];
  readonly syntaxError?: {
    readonly message: string;
    readonly line: number;
    readonly column: number;
  };
}

export interface FunctionCallArgument {
  readonly name: string;
  readonly kind: FunctionParameterKind;
  /** Unparsed Python literal source supplied by the user; never eval'd as code. */
  readonly valueSource: string;
}

export interface FunctionCallRequest {
  readonly functionName: string;
  readonly arguments: readonly FunctionCallArgument[];
}

export interface FunctionRunChangedArgument {
  readonly name: string;
  readonly type: PythonValueType;
  readonly before: string;
  readonly after: string;
}

export interface FunctionRunSummary {
  readonly functionName: string;
  readonly invocation: string;
  readonly returnValue: string;
  readonly returnType: PythonValueType;
  readonly changedArguments: readonly FunctionRunChangedArgument[];
}

export interface ExecutionError {
  readonly type: string;
  readonly message: string;
  readonly line: number;
  readonly traceback: readonly string[];
}

export type ExpressionNodeKind =
  | 'literal'
  | 'name'
  | 'binary'
  | 'unary'
  | 'compare'
  | 'boolop'
  | 'call'
  | 'attribute'
  | 'subscript'
  | 'container'
  | 'conditional'
  | 'other';

export type ExpressionNodeState = 'evaluated' | 'short-circuited' | 'not-captured';

/** `runtime` = observed while the user program ran; `explanatory` = AST-only. */
export type ExpressionValueOrigin = 'runtime' | 'explanatory';

export interface ExpressionTreeNode {
  readonly id: string;
  readonly kind: ExpressionNodeKind;
  readonly label: string;
  readonly role: string;
  readonly operator?: string;
  readonly precedence: number;
  readonly line: number;
  readonly column: number;
  readonly state: ExpressionNodeState;
  readonly valueOrigin: ExpressionValueOrigin;
  readonly value?: string;
  readonly valueType?: PythonValueType;
  readonly evaluationOrder?: number;
  readonly note?: string;
  readonly children: readonly ExpressionTreeNode[];
}

export type ExpressionStepKind =
  | 'variable'
  | 'operator'
  | 'call'
  | 'short-circuit'
  | 'assignment';

export interface ExpressionStep {
  readonly id: string;
  readonly nodeId?: string;
  readonly kind: ExpressionStepKind;
  readonly title: string;
  readonly expression: string;
  readonly result?: string;
  readonly resultType?: PythonValueType;
  readonly origin: ExpressionValueOrigin;
  readonly order: number;
  readonly note?: string;
}

export type ExpressionPrecision = 'observed' | 'partial' | 'explanatory';

export interface ExpressionBreakdown {
  readonly id: string;
  readonly line: number;
  readonly statementKind: string;
  readonly source: string;
  readonly expression: string;
  readonly target?: string;
  readonly root: ExpressionTreeNode;
  readonly steps: readonly ExpressionStep[];
  readonly precision: ExpressionPrecision;
  readonly shortCircuit: boolean;
  readonly error?: string;
}

export interface TraceSnapshot {
  readonly index: number;
  readonly line: number;
  readonly event: StepEventType;
  readonly description: string;
  /** Call stack ordered bottom-to-top (last item is current active frame) */
  readonly callStack: readonly StackFrame[];
  readonly globals: readonly MemoryVariable[];
  readonly heap: readonly HeapObject[];
  /** Flowchart node currently active at this step */
  readonly activeNodeId: string;
  /** Flowchart edge traversed to arrive at this step */
  readonly activeEdgeId?: string;
  /** Node IDs already visited at or before this step */
  readonly visitedNodeIds: readonly string[];
  /** Edge IDs already traversed at or before this step */
  readonly visitedEdgeIds: readonly string[];
  /** Lines executed up to and including this step */
  readonly executedLines: readonly number[];
  /** Cumulative console entries produced up to this step */
  readonly consoleEntries: readonly ConsoleEntry[];
  /** Expression breakdowns captured while executing this step's source line */
  readonly expressions?: readonly ExpressionBreakdown[];
  /** Present only when this snapshot represents a raised exception */
  readonly error?: ExecutionError;
}

export type StepLimitPreset = 500 | 2000 | 10000;

export interface StepLimitOption {
  readonly value: StepLimitPreset;
  readonly label: string;
  readonly description: string;
}

export interface TraceResult {
  readonly programId: string;
  readonly sourceCode: string;
  readonly engine: 'mock' | 'pyodide';
  readonly durationMs: number;
  readonly flowchart: FlowGraphBlueprint;
  readonly snapshots: readonly TraceSnapshot[];
  /** Flat console stream stored once for compact traces (avoids O(N²) duplication). */
  readonly consoleEntries?: readonly ConsoleEntry[];
  /** When true, cumulative per-step arrays are reconstructed client-side from snapshots. */
  readonly compactSnapshots?: boolean;
  readonly finalError?: ExecutionError;
  readonly functionRun?: FunctionRunSummary;
}

export type SampleCategory =
  | 'Loops'
  | 'Recursion'
  | 'References'
  | 'Hash Map'
  | 'Sorting'
  | 'OOP'
  | 'Exceptions';

export interface SampleProgram {
  readonly id: string;
  readonly filename: string;
  readonly title: string;
  readonly summary: string;
  readonly category: SampleCategory;
  /** Short tip highlighting what to inspect while stepping */
  readonly focusHint?: string;
  /** Recommended inspector view when first opening this example */
  readonly recommendedView?: RightPanelMode;
  readonly code: string;
}

/**
 * Contract that every execution backend must satisfy.
 * Phase 1 uses MockExecutionEngine; Phase 2 plugs in PyodideExecutionEngine
 * without changing any UI components or hooks.
 */
export interface FunctionAnalysisOptions {
  readonly filename?: string;
  readonly signal?: AbortSignal;
}

export interface ExecutionEngine {
  readonly id: 'mock' | 'pyodide';
  readonly label: string;
  isReady(): boolean;
  initialize(): Promise<void>;
  execute(code: string, options?: ExecutionOptions): Promise<TraceResult>;
  analyzeFunctions?(code: string, options?: FunctionAnalysisOptions): Promise<FunctionAnalysis>;
  submitInput?(inputId: number, value: string): void;
  cancel?(): void;
  dispose(): void;
}

export interface ExecutionOptions {
  readonly programId?: string;
  readonly filename?: string;
  readonly maxSteps?: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly onInputRequest?: (request: InputRequest) => void;
  readonly functionCall?: FunctionCallRequest;
}

export type PlaybackSpeed = 0.5 | 1 | 2 | 4;

export type RightPanelMode =
  | 'memory'
  | 'expressions'
  | 'stack'
  | 'flowchart';

export type ConsoleFilter = 'all' | 'output' | 'errors';

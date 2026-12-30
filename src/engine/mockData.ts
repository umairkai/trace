import type {
  ConsoleEntry,
  ExecutionError,
  FlowGraphBlueprint,
  HeapObject,
  MemoryVariable,
  StackFrame,
  TraceSnapshot,
} from '../types/execution';

interface RawSnapshotSpec {
  readonly line: number;
  readonly event: TraceSnapshot['event'];
  readonly description: string;
  readonly callStack: readonly StackFrame[];
  readonly globals: readonly MemoryVariable[];
  readonly heap?: readonly HeapObject[];
  readonly activeNodeId: string;
  readonly activeEdgeId?: string;
  readonly consoleAdd?: Omit<ConsoleEntry, 'id' | 'stepIndex' | 'timestampLabel'>;
  readonly error?: ExecutionError;
}

export function buildSnapshots(specs: readonly RawSnapshotSpec[]): readonly TraceSnapshot[] {
  const visitedNodes = new Set<string>();
  const visitedEdges = new Set<string>();
  const executedLines = new Set<number>();
  const consoleEntries: ConsoleEntry[] = [];

  return specs.map((spec, index) => {
    visitedNodes.add(spec.activeNodeId);
    if (spec.activeEdgeId) {
      visitedEdges.add(spec.activeEdgeId);
    }
    executedLines.add(spec.line);

    if (spec.consoleAdd) {
      const minutes = '00';
      const seconds = String(index).padStart(2, '0');
      const ms = String((index * 137) % 1000).padStart(3, '0');
      const entry: ConsoleEntry = {
        id: `log-${index}`,
        stepIndex: index,
        stream: spec.consoleAdd.stream,
        text: spec.consoleAdd.text,
        timestampLabel: `${minutes}:${seconds}.${ms}`,
        ...(spec.consoleAdd.line !== undefined ? { line: spec.consoleAdd.line } : {}),
      };
      consoleEntries.push(entry);
    }

    return {
      index,
      line: spec.line,
      event: spec.event,
      description: spec.description,
      callStack: spec.callStack,
      globals: spec.globals,
      heap: spec.heap ?? [],
      activeNodeId: spec.activeNodeId,
      ...(spec.activeEdgeId !== undefined ? { activeEdgeId: spec.activeEdgeId } : {}),
      visitedNodeIds: Array.from(visitedNodes),
      visitedEdgeIds: Array.from(visitedEdges),
      executedLines: Array.from(executedLines),
      consoleEntries: [...consoleEntries],
      ...(spec.error !== undefined ? { error: spec.error } : {}),
    };
  });
}

function makeFrame(
  id: string,
  functionName: string,
  signature: string,
  line: number,
  depth: number,
  isActive: boolean,
  locals: readonly MemoryVariable[],
  returnValue?: string,
): StackFrame {
  return {
    id,
    functionName,
    signature,
    line,
    depth,
    isActive,
    locals,
    ...(returnValue !== undefined ? { returnValue } : {}),
  };
}

export const FACTORIAL_FLOWCHART: FlowGraphBlueprint = {
  nodes: [
    { id: 'start', kind: 'start', label: 'Start', detail: 'factorial.py', line: 1, x: 220, y: 12 },
    { id: 'def', kind: 'step', label: 'Define factorial', detail: 'line 1', line: 1, x: 220, y: 88 },
    { id: 'init', kind: 'step', label: 'value = 4', detail: 'print banner', line: 8, x: 220, y: 168 },
    { id: 'call', kind: 'call', label: 'factorial(n)', detail: 'push frame', line: 10, x: 220, y: 252 },
    { id: 'check', kind: 'decision', label: 'n <= 1 ?', detail: 'base case', line: 2, x: 220, y: 342 },
    { id: 'base', kind: 'return', label: 'return 1', detail: 'base result', line: 3, x: 40, y: 444 },
    { id: 'recurse', kind: 'call', label: 'factorial(n - 1)', detail: 'recursive step', line: 4, x: 390, y: 444 },
    { id: 'mult', kind: 'step', label: 'result = n * sub', detail: 'unwind frame', line: 5, x: 390, y: 536 },
    { id: 'print', kind: 'step', label: 'print answer', detail: 'stdout', line: 11, x: 220, y: 632 },
    { id: 'end', kind: 'end', label: 'Done', detail: 'exit 0', line: 11, x: 220, y: 716 },
  ],
  edges: [
    { id: 'e-start-def', source: 'start', target: 'def' },
    { id: 'e-def-init', source: 'def', target: 'init' },
    { id: 'e-init-call', source: 'init', target: 'call' },
    { id: 'e-call-check', source: 'call', target: 'check', branch: 'call' },
    { id: 'e-check-base', source: 'check', target: 'base', label: 'True', branch: 'true' },
    { id: 'e-check-rec', source: 'check', target: 'recurse', label: 'False', branch: 'false' },
    { id: 'e-rec-check', source: 'recurse', target: 'check', label: 'n - 1', branch: 'call' },
    { id: 'e-base-mult', source: 'base', target: 'mult', label: '1', branch: 'return' },
    { id: 'e-rec-mult', source: 'recurse', target: 'mult', branch: 'return' },
    { id: 'e-mult-print', source: 'mult', target: 'print', label: '24', branch: 'return' },
    { id: 'e-print-end', source: 'print', target: 'end' },
  ],
};

export const FACTORIAL_SNAPSHOTS: readonly TraceSnapshot[] = buildSnapshots([
  {
    line: 1,
    event: 'module_start',
    description: 'Bind function object `factorial` in module globals.',
    activeNodeId: 'def',
    activeEdgeId: 'e-start-def',
    globals: [{ name: 'factorial', type: 'function', value: '<fn factorial(n)>', change: 'created' }],
    callStack: [
      makeFrame('mod-1', '<module>', 'factorial.py', 1, 0, true, [
        { name: 'factorial', type: 'function', value: '<fn factorial(n)>', change: 'created' },
      ]),
    ],
  },
  {
    line: 8,
    event: 'line',
    description: 'Assign integer literal 4 to `value`.',
    activeNodeId: 'init',
    activeEdgeId: 'e-def-init',
    globals: [
      { name: 'factorial', type: 'function', value: '<fn factorial(n)>', change: 'unchanged' },
      { name: 'value', type: 'int', value: '4', change: 'created' },
    ],
    callStack: [
      makeFrame('mod-2', '<module>', 'factorial.py', 8, 0, true, [
        { name: 'factorial', type: 'function', value: '<fn factorial(n)>', change: 'unchanged' },
        { name: 'value', type: 'int', value: '4', change: 'created' },
      ]),
    ],
  },
  {
    line: 9,
    event: 'output',
    description: 'Write startup banner to stdout.',
    activeNodeId: 'init',
    globals: [
      { name: 'factorial', type: 'function', value: '<fn factorial(n)>', change: 'unchanged' },
      { name: 'value', type: 'int', value: '4', change: 'unchanged' },
    ],
    callStack: [
      makeFrame('mod-3', '<module>', 'factorial.py', 9, 0, true, [
        { name: 'factorial', type: 'function', value: '<fn factorial(n)>', change: 'unchanged' },
        { name: 'value', type: 'int', value: '4', change: 'unchanged' },
      ]),
    ],
    consoleAdd: { stream: 'stdout', text: 'Computing factorial(4)', line: 9 },
  },
  {
    line: 10,
    event: 'call',
    description: 'Call `factorial(4)` — push stack frame #1.',
    activeNodeId: 'call',
    activeEdgeId: 'e-init-call',
    globals: [
      { name: 'factorial', type: 'function', value: '<fn factorial(n)>', change: 'unchanged' },
      { name: 'value', type: 'int', value: '4', change: 'unchanged' },
    ],
    callStack: [
      makeFrame('mod-4', '<module>', 'factorial.py', 10, 0, false, [
        { name: 'value', type: 'int', value: '4', change: 'unchanged' },
      ]),
      makeFrame('f-4', 'factorial', 'factorial(n=4)', 1, 1, true, [
        { name: 'n', type: 'int', value: '4', change: 'created' },
      ]),
    ],
  },
  {
    line: 2,
    event: 'line',
    description: 'Evaluate base case `4 <= 1` → False.',
    activeNodeId: 'check',
    activeEdgeId: 'e-call-check',
    globals: [
      { name: 'factorial', type: 'function', value: '<fn factorial(n)>', change: 'unchanged' },
      { name: 'value', type: 'int', value: '4', change: 'unchanged' },
    ],
    callStack: [
      makeFrame('mod-5', '<module>', 'factorial.py', 10, 0, false, [
        { name: 'value', type: 'int', value: '4', change: 'unchanged' },
      ]),
      makeFrame('f-4', 'factorial', 'factorial(n=4)', 2, 1, true, [
        { name: 'n', type: 'int', value: '4', change: 'unchanged' },
      ]),
    ],
  },
  {
    line: 4,
    event: 'call',
    description: 'Recurse with `factorial(3)` — push stack frame #2.',
    activeNodeId: 'recurse',
    activeEdgeId: 'e-check-rec',
    globals: [
      { name: 'factorial', type: 'function', value: '<fn factorial(n)>', change: 'unchanged' },
      { name: 'value', type: 'int', value: '4', change: 'unchanged' },
    ],
    callStack: [
      makeFrame('mod-6', '<module>', 'factorial.py', 10, 0, false, [
        { name: 'value', type: 'int', value: '4', change: 'unchanged' },
      ]),
      makeFrame('f-4', 'factorial', 'factorial(n=4)', 4, 1, false, [
        { name: 'n', type: 'int', value: '4', change: 'unchanged' },
      ]),
      makeFrame('f-3', 'factorial', 'factorial(n=3)', 2, 2, true, [
        { name: 'n', type: 'int', value: '3', change: 'created' },
      ]),
    ],
  },
  {
    line: 4,
    event: 'call',
    description: 'Evaluate `3 <= 1` (False). Recurse with `factorial(2)` — push frame #3.',
    activeNodeId: 'check',
    activeEdgeId: 'e-rec-check',
    globals: [
      { name: 'factorial', type: 'function', value: '<fn factorial(n)>', change: 'unchanged' },
      { name: 'value', type: 'int', value: '4', change: 'unchanged' },
    ],
    callStack: [
      makeFrame('mod-7', '<module>', 'factorial.py', 10, 0, false, [
        { name: 'value', type: 'int', value: '4', change: 'unchanged' },
      ]),
      makeFrame('f-4', 'factorial', 'factorial(n=4)', 4, 1, false, [
        { name: 'n', type: 'int', value: '4', change: 'unchanged' },
      ]),
      makeFrame('f-3', 'factorial', 'factorial(n=3)', 4, 2, false, [
        { name: 'n', type: 'int', value: '3', change: 'unchanged' },
      ]),
      makeFrame('f-2', 'factorial', 'factorial(n=2)', 2, 3, true, [
        { name: 'n', type: 'int', value: '2', change: 'created' },
      ]),
    ],
  },
  {
    line: 4,
    event: 'call',
    description: 'Evaluate `2 <= 1` (False). Recurse with `factorial(1)` — push frame #4.',
    activeNodeId: 'recurse',
    activeEdgeId: 'e-check-rec',
    globals: [
      { name: 'factorial', type: 'function', value: '<fn factorial(n)>', change: 'unchanged' },
      { name: 'value', type: 'int', value: '4', change: 'unchanged' },
    ],
    callStack: [
      makeFrame('mod-8', '<module>', 'factorial.py', 10, 0, false, [
        { name: 'value', type: 'int', value: '4', change: 'unchanged' },
      ]),
      makeFrame('f-4', 'factorial', 'factorial(n=4)', 4, 1, false, [
        { name: 'n', type: 'int', value: '4', change: 'unchanged' },
      ]),
      makeFrame('f-3', 'factorial', 'factorial(n=3)', 4, 2, false, [
        { name: 'n', type: 'int', value: '3', change: 'unchanged' },
      ]),
      makeFrame('f-2', 'factorial', 'factorial(n=2)', 4, 3, false, [
        { name: 'n', type: 'int', value: '2', change: 'unchanged' },
      ]),
      makeFrame('f-1', 'factorial', 'factorial(n=1)', 2, 4, true, [
        { name: 'n', type: 'int', value: '1', change: 'created' },
      ]),
    ],
  },
  {
    line: 3,
    event: 'return',
    description: 'Base case hit (`1 <= 1` is True). Return `1` to `factorial(2)`.',
    activeNodeId: 'base',
    activeEdgeId: 'e-check-base',
    globals: [
      { name: 'factorial', type: 'function', value: '<fn factorial(n)>', change: 'unchanged' },
      { name: 'value', type: 'int', value: '4', change: 'unchanged' },
    ],
    callStack: [
      makeFrame('mod-9', '<module>', 'factorial.py', 10, 0, false, [
        { name: 'value', type: 'int', value: '4', change: 'unchanged' },
      ]),
      makeFrame('f-4', 'factorial', 'factorial(n=4)', 4, 1, false, [
        { name: 'n', type: 'int', value: '4', change: 'unchanged' },
      ]),
      makeFrame('f-3', 'factorial', 'factorial(n=3)', 4, 2, false, [
        { name: 'n', type: 'int', value: '3', change: 'unchanged' },
      ]),
      makeFrame('f-2', 'factorial', 'factorial(n=2)', 4, 3, false, [
        { name: 'n', type: 'int', value: '2', change: 'unchanged' },
      ]),
      makeFrame('f-1', 'factorial', 'factorial(n=1)', 3, 4, true, [
        { name: 'n', type: 'int', value: '1', change: 'unchanged' },
      ], '1'),
    ],
  },
  {
    line: 5,
    event: 'return',
    description: 'Unwind `factorial(2)`: `sub = 1`, `result = 2 * 1 = 2`.',
    activeNodeId: 'mult',
    activeEdgeId: 'e-base-mult',
    globals: [
      { name: 'factorial', type: 'function', value: '<fn factorial(n)>', change: 'unchanged' },
      { name: 'value', type: 'int', value: '4', change: 'unchanged' },
    ],
    callStack: [
      makeFrame('mod-10', '<module>', 'factorial.py', 10, 0, false, [
        { name: 'value', type: 'int', value: '4', change: 'unchanged' },
      ]),
      makeFrame('f-4', 'factorial', 'factorial(n=4)', 4, 1, false, [
        { name: 'n', type: 'int', value: '4', change: 'unchanged' },
      ]),
      makeFrame('f-3', 'factorial', 'factorial(n=3)', 4, 2, false, [
        { name: 'n', type: 'int', value: '3', change: 'unchanged' },
      ]),
      makeFrame('f-2', 'factorial', 'factorial(n=2)', 5, 3, true, [
        { name: 'n', type: 'int', value: '2', change: 'unchanged' },
        { name: 'sub', type: 'int', value: '1', change: 'created' },
        { name: 'result', type: 'int', value: '2', change: 'returned' },
      ], '2'),
    ],
  },
  {
    line: 5,
    event: 'return',
    description: 'Unwind `factorial(3)`: `sub = 2`, `result = 3 * 2 = 6`.',
    activeNodeId: 'mult',
    activeEdgeId: 'e-rec-mult',
    globals: [
      { name: 'factorial', type: 'function', value: '<fn factorial(n)>', change: 'unchanged' },
      { name: 'value', type: 'int', value: '4', change: 'unchanged' },
    ],
    callStack: [
      makeFrame('mod-11', '<module>', 'factorial.py', 10, 0, false, [
        { name: 'value', type: 'int', value: '4', change: 'unchanged' },
      ]),
      makeFrame('f-4', 'factorial', 'factorial(n=4)', 4, 1, false, [
        { name: 'n', type: 'int', value: '4', change: 'unchanged' },
      ]),
      makeFrame('f-3', 'factorial', 'factorial(n=3)', 5, 2, true, [
        { name: 'n', type: 'int', value: '3', change: 'unchanged' },
        { name: 'sub', type: 'int', value: '2', change: 'created' },
        { name: 'result', type: 'int', value: '6', change: 'returned' },
      ], '6'),
    ],
  },
  {
    line: 6,
    event: 'return',
    description: 'Unwind `factorial(4)`: `sub = 6`, `result = 4 * 6 = 24`.',
    activeNodeId: 'mult',
    globals: [
      { name: 'factorial', type: 'function', value: '<fn factorial(n)>', change: 'unchanged' },
      { name: 'value', type: 'int', value: '4', change: 'unchanged' },
    ],
    callStack: [
      makeFrame('mod-12', '<module>', 'factorial.py', 10, 0, false, [
        { name: 'value', type: 'int', value: '4', change: 'unchanged' },
      ]),
      makeFrame('f-4', 'factorial', 'factorial(n=4)', 6, 1, true, [
        { name: 'n', type: 'int', value: '4', change: 'unchanged' },
        { name: 'sub', type: 'int', value: '6', change: 'created' },
        { name: 'result', type: 'int', value: '24', change: 'returned' },
      ], '24'),
    ],
  },
  {
    line: 10,
    event: 'line',
    description: 'Assign returned value `24` to `answer`.',
    activeNodeId: 'print',
    activeEdgeId: 'e-mult-print',
    globals: [
      { name: 'factorial', type: 'function', value: '<fn factorial(n)>', change: 'unchanged' },
      { name: 'value', type: 'int', value: '4', change: 'unchanged' },
      { name: 'answer', type: 'int', value: '24', change: 'created' },
    ],
    callStack: [
      makeFrame('mod-13', '<module>', 'factorial.py', 10, 0, true, [
        { name: 'factorial', type: 'function', value: '<fn factorial(n)>', change: 'unchanged' },
        { name: 'value', type: 'int', value: '4', change: 'unchanged' },
        { name: 'answer', type: 'int', value: '24', change: 'created' },
      ]),
    ],
  },
  {
    line: 11,
    event: 'complete',
    description: 'Print `Result: 24` and exit cleanly.',
    activeNodeId: 'end',
    activeEdgeId: 'e-print-end',
    globals: [
      { name: 'factorial', type: 'function', value: '<fn factorial(n)>', change: 'unchanged' },
      { name: 'value', type: 'int', value: '4', change: 'unchanged' },
      { name: 'answer', type: 'int', value: '24', change: 'unchanged' },
    ],
    callStack: [
      makeFrame('mod-14', '<module>', 'factorial.py', 11, 0, true, [
        { name: 'factorial', type: 'function', value: '<fn factorial(n)>', change: 'unchanged' },
        { name: 'value', type: 'int', value: '4', change: 'unchanged' },
        { name: 'answer', type: 'int', value: '24', change: 'unchanged' },
      ]),
    ],
    consoleAdd: { stream: 'stdout', text: 'Result: 24', line: 11 },
  },
]);

export const TWO_SUM_FLOWCHART: FlowGraphBlueprint = {
  nodes: [
    { id: 'ts-start', kind: 'start', label: 'Start', detail: 'two_sum.py', line: 1, x: 200, y: 12 },
    { id: 'ts-init', kind: 'step', label: 'Init nums & goal', detail: '[2, 7, 11, 15], 9', line: 10, x: 200, y: 92 },
    { id: 'ts-call', kind: 'call', label: 'two_sum(nums, goal)', detail: 'seen = {}', line: 12, x: 200, y: 176 },
    { id: 'ts-loop', kind: 'step', label: 'for index, num', detail: 'enumerate(nums)', line: 3, x: 200, y: 264 },
    { id: 'ts-check', kind: 'decision', label: 'need in seen ?', detail: 'target - num', line: 5, x: 200, y: 356 },
    { id: 'ts-store', kind: 'step', label: 'seen[num] = index', detail: 'mutate dict', line: 7, x: 380, y: 458 },
    { id: 'ts-return', kind: 'return', label: 'return [0, 1]', detail: 'pair found', line: 6, x: 30, y: 458 },
    { id: 'ts-end', kind: 'end', label: 'Print & Done', detail: '[0, 1]', line: 13, x: 200, y: 562 },
  ],
  edges: [
    { id: 'e-ts-1', source: 'ts-start', target: 'ts-init' },
    { id: 'e-ts-2', source: 'ts-init', target: 'ts-call' },
    { id: 'e-ts-3', source: 'ts-call', target: 'ts-loop', branch: 'call' },
    { id: 'e-ts-4', source: 'ts-loop', target: 'ts-check' },
    { id: 'e-ts-5', source: 'ts-check', target: 'ts-store', label: 'False', branch: 'false' },
    { id: 'e-ts-6', source: 'ts-store', target: 'ts-loop', label: 'next' },
    { id: 'e-ts-7', source: 'ts-check', target: 'ts-return', label: 'True', branch: 'true' },
    { id: 'e-ts-8', source: 'ts-return', target: 'ts-end', branch: 'return' },
  ],
};

export const TWO_SUM_SNAPSHOTS: readonly TraceSnapshot[] = buildSnapshots([
  {
    line: 10,
    event: 'module_start',
    description: 'Allocate list `numbers = [2, 7, 11, 15]` on the heap.',
    activeNodeId: 'ts-init',
    activeEdgeId: 'e-ts-1',
    globals: [
      { name: 'two_sum', type: 'function', value: '<fn two_sum>', change: 'created' },
      { name: 'numbers', type: 'list', value: '[2, 7, 11, 15]', refId: 'heap-nums', change: 'created' },
    ],
    heap: [
      {
        id: 'heap-nums',
        type: 'list',
        label: 'numbers',
        address: '0x1a04',
        mutated: true,
        entries: [
          { key: '0', value: '2', type: 'int', changed: true },
          { key: '1', value: '7', type: 'int', changed: true },
          { key: '2', value: '11', type: 'int', changed: true },
          { key: '3', value: '15', type: 'int', changed: true },
        ],
      },
    ],
    callStack: [
      makeFrame('ts-m1', '<module>', 'two_sum.py', 10, 0, true, [
        { name: 'numbers', type: 'list', value: '[2, 7, 11, 15]', refId: 'heap-nums', change: 'created' },
      ]),
    ],
  },
  {
    line: 12,
    event: 'call',
    description: 'Set `goal = 9` and call `two_sum(numbers, 9)`.',
    activeNodeId: 'ts-call',
    activeEdgeId: 'e-ts-2',
    globals: [
      { name: 'two_sum', type: 'function', value: '<fn two_sum>', change: 'unchanged' },
      { name: 'numbers', type: 'list', value: '[2, 7, 11, 15]', refId: 'heap-nums', change: 'unchanged' },
      { name: 'goal', type: 'int', value: '9', change: 'created' },
    ],
    heap: [
      {
        id: 'heap-nums',
        type: 'list',
        label: 'nums / numbers',
        address: '0x1a04',
        entries: [
          { key: '0', value: '2', type: 'int' },
          { key: '1', value: '7', type: 'int' },
          { key: '2', value: '11', type: 'int' },
          { key: '3', value: '15', type: 'int' },
        ],
      },
      {
        id: 'heap-seen',
        type: 'dict',
        label: 'seen',
        address: '0x2b80',
        mutated: true,
        entries: [],
      },
    ],
    callStack: [
      makeFrame('ts-m2', '<module>', 'two_sum.py', 12, 0, false, [
        { name: 'numbers', type: 'list', value: '[2, 7, 11, 15]', refId: 'heap-nums', change: 'unchanged' },
        { name: 'goal', type: 'int', value: '9', change: 'created' },
      ]),
      makeFrame('ts-f1', 'two_sum', 'two_sum(nums, target=9)', 2, 1, true, [
        { name: 'nums', type: 'list', value: 'ref → 0x1a04', refId: 'heap-nums', change: 'created' },
        { name: 'target', type: 'int', value: '9', change: 'created' },
        { name: 'seen', type: 'dict', value: '{}', refId: 'heap-seen', change: 'created' },
      ]),
    ],
  },
  {
    line: 4,
    event: 'line',
    description: 'Iteration 0: `index = 0`, `num = 2`, compute `need = 9 - 2 = 7`.',
    activeNodeId: 'ts-loop',
    activeEdgeId: 'e-ts-3',
    globals: [
      { name: 'numbers', type: 'list', value: '[2, 7, 11, 15]', refId: 'heap-nums', change: 'unchanged' },
      { name: 'goal', type: 'int', value: '9', change: 'unchanged' },
    ],
    heap: [
      {
        id: 'heap-nums',
        type: 'list',
        label: 'nums / numbers',
        address: '0x1a04',
        entries: [
          { key: '0', value: '2', type: 'int' },
          { key: '1', value: '7', type: 'int' },
          { key: '2', value: '11', type: 'int' },
          { key: '3', value: '15', type: 'int' },
        ],
      },
      { id: 'heap-seen', type: 'dict', label: 'seen', address: '0x2b80', entries: [] },
    ],
    callStack: [
      makeFrame('ts-m3', '<module>', 'two_sum.py', 12, 0, false, [
        { name: 'numbers', type: 'list', value: '[2, 7, 11, 15]', refId: 'heap-nums', change: 'unchanged' },
        { name: 'goal', type: 'int', value: '9', change: 'unchanged' },
      ]),
      makeFrame('ts-f2', 'two_sum', 'two_sum(nums, target=9)', 4, 1, true, [
        { name: 'target', type: 'int', value: '9', change: 'unchanged' },
        { name: 'seen', type: 'dict', value: '{}', refId: 'heap-seen', change: 'unchanged' },
        { name: 'index', type: 'int', value: '0', change: 'created' },
        { name: 'num', type: 'int', value: '2', change: 'created' },
        { name: 'need', type: 'int', value: '7', change: 'created' },
      ]),
    ],
  },
  {
    line: 5,
    event: 'line',
    description: 'Check `7 in seen` → False (dictionary is empty).',
    activeNodeId: 'ts-check',
    activeEdgeId: 'e-ts-4',
    globals: [
      { name: 'numbers', type: 'list', value: '[2, 7, 11, 15]', refId: 'heap-nums', change: 'unchanged' },
      { name: 'goal', type: 'int', value: '9', change: 'unchanged' },
    ],
    heap: [
      {
        id: 'heap-nums',
        type: 'list',
        label: 'nums / numbers',
        address: '0x1a04',
        entries: [
          { key: '0', value: '2', type: 'int' },
          { key: '1', value: '7', type: 'int' },
          { key: '2', value: '11', type: 'int' },
          { key: '3', value: '15', type: 'int' },
        ],
      },
      { id: 'heap-seen', type: 'dict', label: 'seen', address: '0x2b80', entries: [] },
    ],
    callStack: [
      makeFrame('ts-m4', '<module>', 'two_sum.py', 12, 0, false, [
        { name: 'goal', type: 'int', value: '9', change: 'unchanged' },
      ]),
      makeFrame('ts-f3', 'two_sum', 'two_sum(nums, target=9)', 5, 1, true, [
        { name: 'target', type: 'int', value: '9', change: 'unchanged' },
        { name: 'seen', type: 'dict', value: '{}', refId: 'heap-seen', change: 'unchanged' },
        { name: 'index', type: 'int', value: '0', change: 'unchanged' },
        { name: 'num', type: 'int', value: '2', change: 'unchanged' },
        { name: 'need', type: 'int', value: '7', change: 'unchanged' },
      ]),
    ],
  },
  {
    line: 7,
    event: 'mutation',
    description: 'Mutate heap dict: store `seen[2] = 0`.',
    activeNodeId: 'ts-store',
    activeEdgeId: 'e-ts-5',
    globals: [
      { name: 'numbers', type: 'list', value: '[2, 7, 11, 15]', refId: 'heap-nums', change: 'unchanged' },
      { name: 'goal', type: 'int', value: '9', change: 'unchanged' },
    ],
    heap: [
      {
        id: 'heap-nums',
        type: 'list',
        label: 'nums / numbers',
        address: '0x1a04',
        entries: [
          { key: '0', value: '2', type: 'int' },
          { key: '1', value: '7', type: 'int' },
          { key: '2', value: '11', type: 'int' },
          { key: '3', value: '15', type: 'int' },
        ],
      },
      {
        id: 'heap-seen',
        type: 'dict',
        label: 'seen',
        address: '0x2b80',
        mutated: true,
        entries: [{ key: '2', value: '0', type: 'int', changed: true }],
      },
    ],
    callStack: [
      makeFrame('ts-m5', '<module>', 'two_sum.py', 12, 0, false, [
        { name: 'goal', type: 'int', value: '9', change: 'unchanged' },
      ]),
      makeFrame('ts-f4', 'two_sum', 'two_sum(nums, target=9)', 7, 1, true, [
        { name: 'target', type: 'int', value: '9', change: 'unchanged' },
        {
          name: 'seen',
          type: 'dict',
          value: '{2: 0}',
          previousValue: '{}',
          refId: 'heap-seen',
          change: 'updated',
        },
        { name: 'index', type: 'int', value: '0', change: 'unchanged' },
        { name: 'num', type: 'int', value: '2', change: 'unchanged' },
        { name: 'need', type: 'int', value: '7', change: 'unchanged' },
      ]),
    ],
  },
  {
    line: 4,
    event: 'line',
    description: 'Iteration 1: `index = 1`, `num = 7`, compute `need = 9 - 7 = 2`.',
    activeNodeId: 'ts-loop',
    activeEdgeId: 'e-ts-6',
    globals: [
      { name: 'numbers', type: 'list', value: '[2, 7, 11, 15]', refId: 'heap-nums', change: 'unchanged' },
      { name: 'goal', type: 'int', value: '9', change: 'unchanged' },
    ],
    heap: [
      {
        id: 'heap-nums',
        type: 'list',
        label: 'nums / numbers',
        address: '0x1a04',
        entries: [
          { key: '0', value: '2', type: 'int' },
          { key: '1', value: '7', type: 'int' },
          { key: '2', value: '11', type: 'int' },
          { key: '3', value: '15', type: 'int' },
        ],
      },
      {
        id: 'heap-seen',
        type: 'dict',
        label: 'seen',
        address: '0x2b80',
        entries: [{ key: '2', value: '0', type: 'int' }],
      },
    ],
    callStack: [
      makeFrame('ts-m6', '<module>', 'two_sum.py', 12, 0, false, [
        { name: 'goal', type: 'int', value: '9', change: 'unchanged' },
      ]),
      makeFrame('ts-f5', 'two_sum', 'two_sum(nums, target=9)', 4, 1, true, [
        { name: 'target', type: 'int', value: '9', change: 'unchanged' },
        { name: 'seen', type: 'dict', value: '{2: 0}', refId: 'heap-seen', change: 'unchanged' },
        { name: 'index', type: 'int', value: '1', previousValue: '0', change: 'updated' },
        { name: 'num', type: 'int', value: '7', previousValue: '2', change: 'updated' },
        { name: 'need', type: 'int', value: '2', previousValue: '7', change: 'updated' },
      ]),
    ],
  },
  {
    line: 6,
    event: 'return',
    description: '`2 in seen` is True! Return matching indices `[0, 1]`.',
    activeNodeId: 'ts-return',
    activeEdgeId: 'e-ts-7',
    globals: [
      { name: 'numbers', type: 'list', value: '[2, 7, 11, 15]', refId: 'heap-nums', change: 'unchanged' },
      { name: 'goal', type: 'int', value: '9', change: 'unchanged' },
    ],
    heap: [
      {
        id: 'heap-nums',
        type: 'list',
        label: 'nums / numbers',
        address: '0x1a04',
        entries: [
          { key: '0', value: '2', type: 'int' },
          { key: '1', value: '7', type: 'int' },
          { key: '2', value: '11', type: 'int' },
          { key: '3', value: '15', type: 'int' },
        ],
      },
      {
        id: 'heap-seen',
        type: 'dict',
        label: 'seen',
        address: '0x2b80',
        entries: [{ key: '2', value: '0', type: 'int' }],
      },
    ],
    callStack: [
      makeFrame('ts-m7', '<module>', 'two_sum.py', 12, 0, false, [
        { name: 'goal', type: 'int', value: '9', change: 'unchanged' },
      ]),
      makeFrame('ts-f6', 'two_sum', 'two_sum(nums, target=9)', 6, 1, true, [
        { name: 'target', type: 'int', value: '9', change: 'unchanged' },
        { name: 'seen', type: 'dict', value: '{2: 0}', refId: 'heap-seen', change: 'unchanged' },
        { name: 'index', type: 'int', value: '1', change: 'unchanged' },
        { name: 'num', type: 'int', value: '7', change: 'unchanged' },
        { name: 'need', type: 'int', value: '2', change: 'unchanged' },
      ], '[0, 1]'),
    ],
  },
  {
    line: 13,
    event: 'complete',
    description: 'Print `Pair indices: [0, 1]` and finish execution.',
    activeNodeId: 'ts-end',
    activeEdgeId: 'e-ts-8',
    globals: [
      { name: 'numbers', type: 'list', value: '[2, 7, 11, 15]', refId: 'heap-nums', change: 'unchanged' },
      { name: 'goal', type: 'int', value: '9', change: 'unchanged' },
      { name: 'pair', type: 'list', value: '[0, 1]', change: 'created' },
    ],
    callStack: [
      makeFrame('ts-m8', '<module>', 'two_sum.py', 13, 0, true, [
        { name: 'numbers', type: 'list', value: '[2, 7, 11, 15]', refId: 'heap-nums', change: 'unchanged' },
        { name: 'goal', type: 'int', value: '9', change: 'unchanged' },
        { name: 'pair', type: 'list', value: '[0, 1]', change: 'created' },
      ]),
    ],
    consoleAdd: { stream: 'stdout', text: 'Pair indices: [0, 1]', line: 13 },
  },
]);

const DIVIDE_ERROR: ExecutionError = {
  type: 'ZeroDivisionError',
  message: 'division by zero',
  line: 2,
  traceback: [
    'Traceback (most recent call last):',
    '  File "safe_divide.py", line 9, in <module>',
    '    second = compute_ratio(samples[0], samples[1])',
    '  File "safe_divide.py", line 2, in compute_ratio',
    '    ratio = total / count',
    'ZeroDivisionError: division by zero',
  ],
};

export const SAFE_DIVIDE_FLOWCHART: FlowGraphBlueprint = {
  nodes: [
    { id: 'sd-start', kind: 'start', label: 'Start', detail: 'safe_divide.py', line: 1, x: 200, y: 12 },
    { id: 'sd-init', kind: 'step', label: 'samples = [120, 0]', detail: 'log start', line: 5, x: 200, y: 94 },
    { id: 'sd-first', kind: 'call', label: 'compute_ratio(120, 4)', detail: 'returns 30.0', line: 7, x: 200, y: 182 },
    { id: 'sd-print', kind: 'step', label: 'print 30.0', detail: 'stdout', line: 8, x: 200, y: 268 },
    { id: 'sd-second', kind: 'call', label: 'compute_ratio(120, 0)', detail: 'count is 0', line: 9, x: 200, y: 356 },
    { id: 'sd-err', kind: 'error', label: 'ZeroDivisionError', detail: 'line 2: total / count', line: 2, x: 200, y: 454 },
  ],
  edges: [
    { id: 'e-sd-1', source: 'sd-start', target: 'sd-init' },
    { id: 'e-sd-2', source: 'sd-init', target: 'sd-first', branch: 'call' },
    { id: 'e-sd-3', source: 'sd-first', target: 'sd-print', branch: 'return' },
    { id: 'e-sd-4', source: 'sd-print', target: 'sd-second', branch: 'call' },
    { id: 'e-sd-5', source: 'sd-second', target: 'sd-err', label: 'raise', branch: 'error' },
  ],
};

export const SAFE_DIVIDE_SNAPSHOTS: readonly TraceSnapshot[] = buildSnapshots([
  {
    line: 5,
    event: 'module_start',
    description: 'Initialize list `samples = [120, 0]`.',
    activeNodeId: 'sd-init',
    activeEdgeId: 'e-sd-1',
    globals: [
      { name: 'compute_ratio', type: 'function', value: '<fn compute_ratio>', change: 'created' },
      { name: 'samples', type: 'list', value: '[120, 0]', refId: 'heap-samples', change: 'created' },
    ],
    heap: [
      {
        id: 'heap-samples',
        type: 'list',
        label: 'samples',
        address: '0x3f10',
        mutated: true,
        entries: [
          { key: '0', value: '120', type: 'int', changed: true },
          { key: '1', value: '0', type: 'int', changed: true },
        ],
      },
    ],
    callStack: [
      makeFrame('sd-m1', '<module>', 'safe_divide.py', 5, 0, true, [
        { name: 'samples', type: 'list', value: '[120, 0]', refId: 'heap-samples', change: 'created' },
      ]),
    ],
  },
  {
    line: 6,
    event: 'output',
    description: 'Print batch start message to stdout.',
    activeNodeId: 'sd-init',
    globals: [
      { name: 'samples', type: 'list', value: '[120, 0]', refId: 'heap-samples', change: 'unchanged' },
    ],
    heap: [
      {
        id: 'heap-samples',
        type: 'list',
        label: 'samples',
        address: '0x3f10',
        entries: [
          { key: '0', value: '120', type: 'int' },
          { key: '1', value: '0', type: 'int' },
        ],
      },
    ],
    callStack: [
      makeFrame('sd-m2', '<module>', 'safe_divide.py', 6, 0, true, [
        { name: 'samples', type: 'list', value: '[120, 0]', refId: 'heap-samples', change: 'unchanged' },
      ]),
    ],
    consoleAdd: { stream: 'stdout', text: 'Starting ratio batch', line: 6 },
  },
  {
    line: 2,
    event: 'call',
    description: 'Call `compute_ratio(120, 4)` and compute `ratio = 30.0`.',
    activeNodeId: 'sd-first',
    activeEdgeId: 'e-sd-2',
    globals: [
      { name: 'samples', type: 'list', value: '[120, 0]', refId: 'heap-samples', change: 'unchanged' },
    ],
    callStack: [
      makeFrame('sd-m3', '<module>', 'safe_divide.py', 7, 0, false, [
        { name: 'samples', type: 'list', value: '[120, 0]', refId: 'heap-samples', change: 'unchanged' },
      ]),
      makeFrame('sd-f1', 'compute_ratio', 'compute_ratio(total=120, count=4)', 2, 1, true, [
        { name: 'total', type: 'int', value: '120', change: 'created' },
        { name: 'count', type: 'int', value: '4', change: 'created' },
        { name: 'ratio', type: 'float', value: '30.0', change: 'returned' },
      ], '30.0'),
    ],
  },
  {
    line: 8,
    event: 'output',
    description: 'Store `first = 30.0` and print it to stdout.',
    activeNodeId: 'sd-print',
    activeEdgeId: 'e-sd-3',
    globals: [
      { name: 'samples', type: 'list', value: '[120, 0]', refId: 'heap-samples', change: 'unchanged' },
      { name: 'first', type: 'float', value: '30.0', change: 'created' },
    ],
    callStack: [
      makeFrame('sd-m4', '<module>', 'safe_divide.py', 8, 0, true, [
        { name: 'samples', type: 'list', value: '[120, 0]', refId: 'heap-samples', change: 'unchanged' },
        { name: 'first', type: 'float', value: '30.0', change: 'created' },
      ]),
    ],
    consoleAdd: { stream: 'stdout', text: 'First ratio: 30.0', line: 8 },
  },
  {
    line: 9,
    event: 'call',
    description: 'Call `compute_ratio(120, 0)` with zero denominator.',
    activeNodeId: 'sd-second',
    activeEdgeId: 'e-sd-4',
    globals: [
      { name: 'samples', type: 'list', value: '[120, 0]', refId: 'heap-samples', change: 'unchanged' },
      { name: 'first', type: 'float', value: '30.0', change: 'unchanged' },
    ],
    callStack: [
      makeFrame('sd-m5', '<module>', 'safe_divide.py', 9, 0, false, [
        { name: 'samples', type: 'list', value: '[120, 0]', refId: 'heap-samples', change: 'unchanged' },
        { name: 'first', type: 'float', value: '30.0', change: 'unchanged' },
      ]),
      makeFrame('sd-f2', 'compute_ratio', 'compute_ratio(total=120, count=0)', 2, 1, true, [
        { name: 'total', type: 'int', value: '120', change: 'created' },
        { name: 'count', type: 'int', value: '0', change: 'created' },
      ]),
    ],
  },
  {
    line: 2,
    event: 'exception',
    description: 'ZeroDivisionError raised: cannot divide `120` by `0`.',
    activeNodeId: 'sd-err',
    activeEdgeId: 'e-sd-5',
    globals: [
      { name: 'samples', type: 'list', value: '[120, 0]', refId: 'heap-samples', change: 'unchanged' },
      { name: 'first', type: 'float', value: '30.0', change: 'unchanged' },
    ],
    callStack: [
      makeFrame('sd-m6', '<module>', 'safe_divide.py', 9, 0, false, [
        { name: 'samples', type: 'list', value: '[120, 0]', refId: 'heap-samples', change: 'unchanged' },
        { name: 'first', type: 'float', value: '30.0', change: 'unchanged' },
      ]),
      makeFrame('sd-f3', 'compute_ratio', 'compute_ratio(total=120, count=0)', 2, 1, true, [
        { name: 'total', type: 'int', value: '120', change: 'unchanged' },
        { name: 'count', type: 'int', value: '0', change: 'unchanged' },
      ]),
    ],
    consoleAdd: {
      stream: 'stderr',
      text: DIVIDE_ERROR.traceback.join('\n'),
      line: 2,
    },
    error: DIVIDE_ERROR,
  },
]);

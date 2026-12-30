import { useMemo, useState, type CSSProperties } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type {
  ExpressionBreakdown,
  ExpressionNodeKind,
  ExpressionPrecision,
  ExpressionStep,
  ExpressionTreeNode,
  ExpressionValueOrigin,
  PythonValueType,
  TraceSnapshot,
} from '../../types/execution';

interface ExpressionPanelProps {
  readonly snapshot: TraceSnapshot | null;
  readonly sourceLine: string | undefined;
}

const PRECEDENCE_LABELS: readonly { readonly min: number; readonly label: string }[] = [
  { min: 17, label: 'Atoms and displays' },
  { min: 16, label: 'Calls, attributes, subscripts' },
  { min: 15, label: 'Await / yield' },
  { min: 14, label: 'Exponentiation' },
  { min: 13, label: 'Unary +, -, ~' },
  { min: 12, label: 'Multiplication / division' },
  { min: 11, label: 'Addition / subtraction' },
  { min: 10, label: 'Bit shifts' },
  { min: 9, label: 'Bitwise AND' },
  { min: 8, label: 'Bitwise XOR' },
  { min: 7, label: 'Bitwise OR' },
  { min: 6, label: 'Comparisons / membership / identity' },
  { min: 5, label: 'Logical NOT' },
  { min: 4, label: 'Logical AND' },
  { min: 3, label: 'Logical OR' },
  { min: 2, label: 'Conditional expression' },
  { min: 1, label: 'Lambda / assignment expression' },
];

const PRECISION_DESCRIPTIONS: Record<ExpressionPrecision, string> = {
  observed: 'These values come from running the code.',
  partial: 'Execution stopped early. Some parts show only the structure of the code.',
  explanatory: 'This tree shows the structure of the code. Python did not record any values here.',
};

function getPrecedenceLabel(precedence: number): string {
  const match = PRECEDENCE_LABELS.find((entry) => precedence >= entry.min);
  return match?.label ?? 'Expression';
}

function getTypeColor(type: PythonValueType): string {
  switch (type) {
    case 'int':
    case 'float':
      return 'text-select-soft';
    case 'str':
      return 'text-ok';
    case 'bool':
    case 'function':
      return 'text-select';
    case 'list':
    case 'dict':
    case 'tuple':
    case 'set':
    case 'object':
      return 'text-ink-muted';
    default:
      return 'text-ink-subtle';
  }
}

function ordinal(value: number): string {
  const remainder100 = value % 100;
  if (remainder100 >= 11 && remainder100 <= 13) return `${value}th`;
  switch (value % 10) {
    case 1:
      return `${value}st`;
    case 2:
      return `${value}nd`;
    case 3:
      return `${value}rd`;
    default:
      return `${value}th`;
  }
}

function findNode(root: ExpressionTreeNode, nodeId: string): ExpressionTreeNode | null {
  if (root.id === nodeId) return root;
  for (const child of root.children) {
    const found = findNode(child, nodeId);
    if (found) return found;
  }
  return null;
}

function findPath(
  root: ExpressionTreeNode,
  nodeId: string,
): readonly ExpressionTreeNode[] | null {
  if (root.id === nodeId) return [root];
  for (const child of root.children) {
    const childPath = findPath(child, nodeId);
    if (childPath) return [root, ...childPath];
  }
  return null;
}

function collectBranchIds(node: ExpressionTreeNode, out: Set<string>): void {
  if (node.children.length === 0) return;
  out.add(node.id);
  for (const child of node.children) {
    collectBranchIds(child, out);
  }
}

function describeParentRelation(
  node: ExpressionTreeNode,
  parent: ExpressionTreeNode,
): string {
  const stateSuffix =
    node.state === 'short-circuited'
      ? ' Short-circuit logic skipped this operand.'
      : node.state === 'not-captured'
        ? ' Evaluation stopped before this operand completed.'
        : '';

  if (node.precedence > parent.precedence) {
    return `Binds tighter than its parent “${parent.label}” (${node.precedence} > ${parent.precedence}), so it normally evaluates before the parent.${stateSuffix}`;
  }
  if (node.precedence < parent.precedence) {
    return `Binds looser than its parent “${parent.label}” (${node.precedence} < ${parent.precedence}); the parent waits for this value.${stateSuffix}`;
  }
  return `Same precedence as its parent “${parent.label}” (${node.precedence}); grouping and left-to-right evaluation decide the order.${stateSuffix}`;
}

function OriginBadge({ origin }: { readonly origin: ExpressionValueOrigin }) {
  if (origin === 'runtime') {
    return (
      <span
        className="shrink-0 text-xs text-accent-soft"
        title="Observed while the user program ran"
      >
        Observed
      </span>
    );
  }
  return (
    <span
      className="shrink-0 text-xs text-ink-muted"
      title="Inferred from the code; not observed at runtime"
    >
      Inferred
    </span>
  );
}

function NodeValue({ node }: { readonly node: ExpressionTreeNode }) {
  if (node.state === 'short-circuited') {
    return (
      <span className="shrink-0 rounded-xs border border-dashed border-warn/40 bg-warn-dim/30 px-1 py-px text-[9.5px] font-medium text-warn">
        skipped
      </span>
    );
  }

  if (
    node.state === 'evaluated' &&
    node.valueOrigin === 'runtime' &&
    node.value !== undefined
  ) {
    return (
      <span className="shrink-0 flex items-baseline gap-1 max-w-[46%] min-w-0">
        <span
          className="font-mono text-sm text-ok truncate"
          title={node.value}
        >
          {node.value}
        </span>
        {node.valueType !== undefined && (
          <span className={`technical-detail font-mono text-xs shrink-0 ${getTypeColor(node.valueType)}`}>
            {node.valueType}
          </span>
        )}
      </span>
    );
  }

  return (
    <span className="shrink-0 rounded-xs border border-dashed border-line-strong px-1 py-px text-[9.5px] font-medium text-ink-subtle">
      Inferred
    </span>
  );
}

interface TreeNodeRowProps {
  readonly node: ExpressionTreeNode;
  readonly depth: number;
  readonly selectedNodeId: string;
  readonly collapsedIds: ReadonlySet<string>;
  readonly onSelect: (nodeId: string) => void;
  readonly onToggle: (nodeId: string) => void;
}

function TreeNodeRow({
  node,
  depth,
  selectedNodeId,
  collapsedIds,
  onSelect,
  onToggle,
}: TreeNodeRowProps) {
  const hasChildren = node.children.length > 0;
  const isCollapsed = collapsedIds.has(node.id);
  const isSelected = node.id === selectedNodeId;
  const isObservable = node.state === 'evaluated' && node.valueOrigin === 'runtime';

  const rowTone =
    node.state === 'short-circuited'
      ? isSelected
        ? 'bg-warn-dim/45 text-ink shadow-[inset_2px_0_0_var(--color-warn)]'
        : 'text-ink-subtle hover:bg-surface-elevated/60'
      : isObservable
        ? isSelected
          ? 'bg-accent-dim/45 text-ink shadow-[inset_2px_0_0_var(--color-accent)]'
          : 'text-ink hover:bg-surface-elevated/70'
        : isSelected
          ? 'bg-surface-elevated text-ink-muted shadow-[inset_2px_0_0_var(--color-line-strong)]'
          : 'text-ink-muted hover:bg-surface-elevated/60';

  return (
    <div
      className="min-w-0"
    >
      <div
        className="flex items-stretch min-w-0"
        style={{ paddingLeft: `${Math.min(depth, 6) * 14}px` }}
      >
        {hasChildren ? (
          <button
            type="button"
            onClick={() => onToggle(node.id)}
            aria-expanded={!isCollapsed}
            aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${node.label}`}
            className="w-8 shrink-0 flex items-center justify-center text-ink-subtle hover:text-ink cursor-pointer transition-colors duration-100"
          >
            {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
          </button>
        ) : (
          <span className="w-8 shrink-0" aria-hidden="true" />
        )}

        <button
          type="button"
          onClick={() => onSelect(node.id)}
          aria-pressed={isSelected}
          className={[
            'flex-1 min-w-0 flex items-center justify-between gap-2 px-3 py-2.5 rounded text-left cursor-pointer transition-colors duration-100',
            node.state === 'short-circuited' && !isSelected ? 'border-l border-dashed border-line-strong' : 'border-l border-transparent',
            rowTone,
          ].join(' ')}
        >
          <span className="min-w-0 font-mono text-sm break-words">
            {node.label}
          </span>
          <NodeValue node={node} />
        </button>
      </div>

      {hasChildren && !isCollapsed && (
        <div className="expression-branch" style={{ '--tree-indent': `${Math.min(depth, 5) * 14 + 16}px` } as CSSProperties}>
          {node.children.map((child) => (
            <TreeNodeRow
              key={child.id}
              node={child}
              depth={depth + 1}
              selectedNodeId={selectedNodeId}
              collapsedIds={collapsedIds}
              onSelect={onSelect}
              onToggle={onToggle}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function StepRow({
  step,
  displayIndex,
  isSelected,
  onSelectNode,
}: {
  readonly step: ExpressionStep;
  readonly displayIndex: number;
  readonly isSelected: boolean;
  readonly onSelectNode: (nodeId: string) => void;
}) {
  const isShortCircuit = step.kind === 'short-circuit';
  const showEquals = step.kind !== 'short-circuit';
  const resultColor = step.kind === 'assignment' ? 'text-ok' : 'text-accent-soft';

  return (
    <li>
      <button
        type="button"
        disabled={step.nodeId === undefined}
        onClick={() => {
          if (step.nodeId !== undefined) onSelectNode(step.nodeId);
        }}
        className={[
          'w-full text-left px-3 py-1.5 flex items-start gap-2 transition-colors duration-100',
          step.nodeId !== undefined ? 'cursor-pointer' : 'cursor-default',
          isSelected
            ? 'bg-accent-dim/35 shadow-[inset_2px_0_0_var(--color-accent)]'
            : step.nodeId !== undefined
              ? 'hover:bg-surface-elevated/60'
              : '',
        ].join(' ')}
      >
        <span className="mt-px w-4 shrink-0 text-right font-mono text-[10px] tabular-nums text-ink-subtle">
          {displayIndex + 1}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2">
            <span className="min-w-0 break-words text-sm font-medium text-ink">
              {step.title}
            </span>
            <OriginBadge origin={step.origin} />
          </span>
          <span className="mt-0.5 block font-mono text-sm break-words">
            <span className="text-ink-muted">{step.expression}</span>
            {showEquals && (
              <>
                <span className="text-ink-subtle"> = </span>
                {step.result !== undefined ? (
                  <span className={resultColor}>{step.result}</span>
                ) : (
                  <span className="text-ink-subtle">…</span>
                )}
              </>
            )}
            {step.resultType !== undefined && (
              <span className={`ml-1.5 font-mono text-[9.5px] ${getTypeColor(step.resultType)}`}>
                {step.resultType}
              </span>
            )}
          </span>
          {step.note !== undefined && (
            <span
              className={[
                'mt-0.5 block text-[10.5px] leading-snug',
                isShortCircuit ? 'text-warn' : 'text-ink-subtle',
              ].join(' ')}
            >
              {step.note}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

function BreakdownView({ breakdown, sourceLine }: {
  readonly breakdown: ExpressionBreakdown;
  readonly sourceLine: string | undefined;
}) {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(new Set());

  const selectedNode =
    (selectedNodeId !== null ? findNode(breakdown.root, selectedNodeId) : null) ??
    breakdown.root;
  const path = findPath(breakdown.root, selectedNode.id) ?? [breakdown.root];
  const parentNode = path.length > 1 ? path[path.length - 2] ?? null : null;
  const selectedStepIndex = breakdown.steps.findIndex(
    (step) => step.nodeId === selectedNode.id,
  );
  const precision = PRECISION_DESCRIPTIONS[breakdown.precision];
  const rootHasBranches = breakdown.root.children.length > 0;

  const handleSelect = (nodeId: string) => {
    setSelectedNodeId(nodeId);
  };

  const handleToggle = (nodeId: string) => {
    setCollapsedIds((previous) => {
      const next = new Set(previous);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  };

  const collapseAll = () => {
    const next = new Set<string>();
    collectBranchIds(breakdown.root, next);
    setCollapsedIds(next);
  };

  return (
    <div className="min-w-0">
      <section className="expression-source">
        <pre className="whitespace-pre-wrap break-words font-mono text-base" translate="no">{sourceLine || breakdown.source}</pre>
        <p className="text-ink-muted">{precision}</p>
        <div className="technical-detail text-ink-muted">
          {breakdown.statementKind}{breakdown.target !== undefined ? ` · ${breakdown.target}` : ''}
        </div>
        {breakdown.shortCircuit && <p className="text-warn">Python already knew the result, so it skipped part of this expression.</p>}
        {breakdown.error !== undefined && <p className="text-err">{breakdown.error}</p>}
      </section>

      {/* Interactive AST tree */}
      <section className="expression-tree">
        <div className="flex items-center justify-between gap-2">
          <h2>Expression tree</h2>
          {rootHasBranches && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setCollapsedIds(new Set())}
                className="rounded px-2 py-2 text-xs text-ink-subtle hover:text-ink hover:bg-surface-elevated cursor-pointer transition-colors duration-100"
              >
                Expand
              </button>
              <button
                type="button"
                onClick={collapseAll}
                className="rounded px-2 py-2 text-xs text-ink-subtle hover:text-ink hover:bg-surface-elevated cursor-pointer transition-colors duration-100"
              >
                Collapse
              </button>
            </div>
          )}
        </div>
        <div
          role="group"
          aria-label="Expression tree"
          className="py-1"
        >
          <TreeNodeRow
            node={breakdown.root}
            depth={0}
            selectedNodeId={selectedNode.id}
            collapsedIds={collapsedIds}
            onSelect={handleSelect}
            onToggle={handleToggle}
          />
        </div>
      </section>

      <details className="expression-disclosure">
        <summary>Evaluation order</summary>
        {breakdown.steps.length === 0 ? (
          <p className="px-3 py-2 text-sm text-ink-subtle">
            No intermediate operator steps were captured for this statement.
          </p>
        ) : (
          <ol className="divide-y divide-line/50">
            {breakdown.steps.map((step, index) => (
              <StepRow
                key={step.id}
                step={step}
                displayIndex={index}
                isSelected={
                  step.nodeId !== undefined && step.nodeId === selectedNode.id
                }
                onSelectNode={handleSelect}
              />
            ))}
          </ol>
        )}
      </details>

      <details className="expression-disclosure">
        <summary>Selected part</summary>
        <div className="px-4 pb-4">
          <span className="technical-detail text-ink-muted">{selectedNode.kind as ExpressionNodeKind}</span>
          <div className="mt-1 font-mono text-xs break-words text-ink">
            {selectedNode.label}
          </div>

          <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-1 text-sm">
            <dt className="text-ink-subtle">Role</dt>
            <dd className="min-w-0 text-ink-muted break-words">
              {selectedNode.role}
              {selectedNode.operator !== undefined ? ` · operator ${selectedNode.operator}` : ''}
            </dd>

            <dt className="text-ink-subtle">Precedence</dt>
            <dd className="min-w-0 text-ink-muted break-words">
              <span className="font-mono tabular-nums text-ink">{selectedNode.precedence}</span>
              {' — '}
              {getPrecedenceLabel(selectedNode.precedence)}
            </dd>

            {parentNode !== null && (
              <>
                <dt className="text-ink-subtle">Parent</dt>
                <dd className="min-w-0 text-ink-muted break-words">
                  {describeParentRelation(selectedNode, parentNode)}
                </dd>
              </>
            )}

            <dt className="text-ink-subtle">Value</dt>
            <dd className="min-w-0 flex flex-wrap items-center gap-1.5">
              {selectedNode.state === 'evaluated' &&
              selectedNode.valueOrigin === 'runtime' &&
              selectedNode.value !== undefined ? (
                <>
                  <span className="font-mono text-sm text-ok break-all">
                    {selectedNode.value}
                  </span>
                  {selectedNode.valueType !== undefined && (
                    <span
                      className={`font-mono text-[10px] ${getTypeColor(selectedNode.valueType)}`}
                    >
                      {selectedNode.valueType}
                    </span>
                  )}
                  <OriginBadge origin="runtime" />
                </>
              ) : selectedNode.value !== undefined ? (
                <>
                  <span className="font-mono text-sm text-ink-muted break-all">
                    {selectedNode.value}
                  </span>
                  <OriginBadge origin="explanatory" />
                </>
              ) : (
                <OriginBadge origin="explanatory" />
              )}
            </dd>

            <dt className="text-ink-subtle">Order</dt>
            <dd className="min-w-0 text-ink-muted break-words">
              {selectedNode.evaluationOrder !== undefined ? (
                <>
                  {ordinal(selectedNode.evaluationOrder + 1)} value evaluated
                  {selectedStepIndex >= 0
                    ? ` · shown as step ${selectedStepIndex + 1}`
                    : ''}
                </>
              ) : selectedNode.state === 'short-circuited' ? (
                'Not evaluated — skipped by short-circuit logic.'
              ) : selectedNode.state === 'not-captured' ? (
                'Not captured — evaluation stopped before this node completed.'
              ) : (
                'No runtime ordering captured.'
              )}
            </dd>
          </dl>

          {selectedNode.note !== undefined && (
            <p
              className={[
                'mt-2 rounded-xs border px-2 py-1.5 text-[10.5px] leading-snug break-words',
                selectedNode.state === 'short-circuited'
                  ? 'border-warn/30 bg-warn-dim/35 text-warn'
                  : 'border-line bg-surface text-ink-subtle',
              ].join(' ')}
            >
              {selectedNode.note}
            </p>
          )}
        </div>
      </details>
    </div>
  );
}

export function ExpressionPanel({ snapshot, sourceLine }: ExpressionPanelProps) {
  const [selectedBreakdownId, setSelectedBreakdownId] = useState<string | null>(null);

  const expressions = useMemo(
    () => snapshot?.expressions ?? [],
    [snapshot],
  );

  const activeBreakdown = useMemo(
    () =>
      expressions.find((item) => item.id === selectedBreakdownId) ??
      expressions[0] ??
      null,
    [expressions, selectedBreakdownId],
  );

  return (
    <div className="flex flex-col h-full min-h-0 min-w-0 bg-canvas">
      <div className="flex-1 min-h-0 overflow-y-auto trace-scroll">
        {activeBreakdown === null ? (
          <div className="visualization-empty">
            <h2>No expression on this step</h2>
            <p>Step to an assignment, condition, or return to see how Python works out its value.</p>
          </div>
        ) : (
          <>
            {expressions.length > 1 && (
              <div
                role="group"
                aria-label="Captured expressions"
                className="flex items-center gap-1 px-3 py-1.5 border-b border-line/70 bg-surface/40 overflow-x-auto"
              >
                {expressions.map((item, index) => {
                  const isActive = item.id === activeBreakdown.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setSelectedBreakdownId(item.id)}
                      className={[
                        'shrink-0 rounded-xs px-1.5 py-0.5 font-mono text-[10.5px] cursor-pointer transition-colors duration-100',
                        isActive
                          ? 'bg-surface-elevated text-ink'
                          : 'text-ink-subtle hover:text-ink',
                      ].join(' ')}
                    >
                      #{index + 1} {item.statementKind}
                    </button>
                  );
                })}
              </div>
            )}
            <BreakdownView key={activeBreakdown.id} breakdown={activeBreakdown} sourceLine={sourceLine} />
          </>
        )}
      </div>

    </div>
  );
}

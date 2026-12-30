import type { HeapObject, MemoryVariable, StackFrame } from '../../types/execution';

interface VariableMemoryPanelProps {
  readonly selectedFrame: StackFrame | null;
  readonly globals: readonly MemoryVariable[];
  readonly heap: readonly HeapObject[];
}

function getTypeColor(type: MemoryVariable['type']): string {
  switch (type) {
    case 'int':
    case 'float':
      return 'text-warn';
    case 'str':
      return 'text-ok';
    case 'bool':
    case 'function':
      return 'text-accent-soft';
    case 'list':
    case 'dict':
    case 'tuple':
    case 'set':
    case 'object':
      return 'text-mut';
    default:
      return 'text-ink-muted';
  }
}

function getRowAccent(change: MemoryVariable['change']): string {
  switch (change) {
    case 'created':
      return 'bg-ok-dim/45 shadow-[inset_2px_0_0_var(--color-mut)]';
    case 'updated':
      return 'bg-accent-dim/35 shadow-[inset_2px_0_0_var(--color-mut)]';
    case 'returned':
      return 'bg-warn-dim/45 shadow-[inset_2px_0_0_var(--color-warn)]';
    default:
      return '';
  }
}

function getChangeTooltip(change: MemoryVariable['change']): string | undefined {
  switch (change) {
    case 'created':
      return 'Newly created binding on this step';
    case 'updated':
      return 'Reassigned or updated value on this step';
    case 'returned':
      return 'Value involved in the returning step';
    default:
      return undefined;
  }
}

function VariableRow({ variable }: { readonly variable: MemoryVariable }) {
  const tip = getChangeTooltip(variable.change);
  return (
    <div
      title={tip}
      className={[
        'grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-baseline gap-x-2 px-4 py-2.5 border-b border-line/50 last:border-b-0 transition-colors duration-100',
        getRowAccent(variable.change),
      ].join(' ')}
    >
      <div className="flex items-center gap-1.5 min-w-0">
        <span className="font-mono text-sm text-ink truncate" translate="no">
          {variable.name}
        </span>
        <span className={`font-mono text-[10.5px] shrink-0 ${getTypeColor(variable.type)}`}>
          {variable.type}
        </span>
      </div>
      <div className="flex items-baseline gap-1.5 min-w-0 justify-end">
        {variable.previousValue !== undefined && (
          <span
            className="font-mono text-sm text-ink-subtle line-through truncate max-w-[70px]"
            title={`Previous value: ${variable.previousValue}`}
            translate="no"
          >
            {variable.previousValue}
          </span>
        )}
        <span className="font-mono text-sm text-ink text-right break-all" translate="no">
          {variable.value}
        </span>
      </div>
    </div>
  );
}

export function VariableMemoryPanel({
  selectedFrame,
  globals,
  heap,
}: VariableMemoryPanelProps) {
  const locals = selectedFrame?.locals ?? globals;
  const showSeparateGlobals =
    selectedFrame !== null && selectedFrame.functionName !== '<module>' && globals.length > 0;

  return (
    <div className="flex flex-col h-full min-h-0 min-w-0 bg-canvas">
      <div className="flex-1 min-h-0 overflow-y-auto trace-scroll">
        {/* Local scope */}
        <div>
          <div
            className="flex items-center justify-between px-3 py-1 bg-surface/60 border-b border-line/70 text-sm text-ink-muted"
            title="Variables bound in the currently selected stack frame"
          >
            <span>{showSeparateGlobals ? 'Variables in this call' : 'Variables'}</span>
            <span className="font-mono tabular-nums text-ink-subtle">{locals.length}</span>
          </div>
          {locals.length === 0 ? (
            <p className="px-3 py-3 text-[11.5px] leading-snug text-ink-subtle">
              No variables here yet. Press <span className="font-mono text-ink-muted">Next</span> (→) to execute this line.
            </p>
          ) : (
            <div>
              {locals.map((variable) => (
                <VariableRow key={`loc-${variable.name}`} variable={variable} />
              ))}
            </div>
          )}
        </div>

        {/* Module globals when inspecting a nested frame */}
        {showSeparateGlobals && (
          <div className="border-t border-line">
            <div className="flex items-center justify-between px-3 py-1 bg-surface/60 border-b border-line/70 text-sm text-ink-muted">
              <span>Program variables</span>
              <span className="font-mono tabular-nums text-ink-subtle">{globals.length}</span>
            </div>
            <div>
              {globals.map((variable) => (
                <VariableRow key={`glb-${variable.name}`} variable={variable} />
              ))}
            </div>
          </div>
        )}

        {/* Heap objects */}
        {heap.length > 0 && (
          <div className="border-t border-line">
            <div
              className="flex items-center justify-between px-3 py-1 bg-surface/60 border-b border-line/70 text-sm text-ink-muted"
              title="Mutable containers and class instances allocated in Python memory"
            >
              <span>Objects</span>
              <span className="font-mono tabular-nums text-ink-subtle">{heap.length}</span>
            </div>
            <div className="p-2 space-y-2">
              {heap.map((obj) => (
                <div
                  key={obj.id}
                  className={[
                    'rounded-xs border bg-surface overflow-hidden',
                    obj.mutated ? 'border-mut/50' : 'border-line',
                  ].join(' ')}
                >
                  <div className="flex items-center justify-between px-2.5 py-1 border-b border-line/70 bg-surface-elevated/70">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-mono text-sm text-ink truncate">{obj.label}</span>
                      <span className="font-mono text-[10px] text-mut">{obj.type}</span>
                    </div>
                    <span className="technical-detail font-mono text-xs text-ink-muted">
                      {obj.address}
                    </span>
                  </div>
                  {obj.entries.length === 0 ? (
                    <div className="px-2.5 py-1.5 font-mono text-sm text-ink-subtle">
                      empty {obj.type}
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-1 p-2">
                      {obj.entries.map((entry) => (
                        <div
                          key={`${obj.id}-${entry.key}`}
                          className={[
                            'inline-flex items-center gap-1 rounded-xs border px-1.5 py-0.5 font-mono text-sm',
                            entry.changed
                              ? 'border-ok/40 bg-ok-dim/60 text-ink'
                              : 'border-line bg-canvas text-ink-muted',
                          ].join(' ')}
                        >
                          <span className="text-ink-subtle">{entry.key}:</span>
                          <span className="text-ink">{entry.value}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

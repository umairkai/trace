import { memo, useCallback, useMemo, useState } from 'react';
import {
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  getSmoothStepPath,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { TraceGraphGrid } from './TraceGraphGrid';
import { GraphCamera } from './GraphCamera';
import type {
  HeapObject,
  MemoryVariable,
  PythonValueType,
  StackFrame,
  VariableChangeKind,
} from '../../types/execution';

type ScopeKind = 'local' | 'global';

interface VariableNodeData extends Record<string, unknown> {
  readonly name: string;
  readonly scope: ScopeKind;
  readonly valueType: PythonValueType;
  readonly value: string;
  readonly previousValue?: string;
  readonly refAddress?: string;
  readonly isAlias: boolean;
  readonly change: VariableChangeKind;
  readonly highlighted: boolean;
  readonly dimmed: boolean;
}

interface HeapObjectNodeData extends Record<string, unknown> {
  readonly object: HeapObject;
  readonly refCount: number;
  readonly hasCycle: boolean;
  readonly addressByRefId: Readonly<Record<string, string>>;
  readonly highlighted: boolean;
  readonly dimmed: boolean;
}

type VariableFlowNode = Node<VariableNodeData, 'variableNode'>;
type HeapObjectFlowNode = Node<HeapObjectNodeData, 'heapObjectNode'>;
type MemoryFlowNode = VariableFlowNode | HeapObjectFlowNode;

const VariableNodeComponent = memo(function VariableNodeComponent({ data }: NodeProps<VariableFlowNode>) {
  const isReference = data.refAddress !== undefined;
  const changeLabel = data.change === 'created' ? 'New' : data.change === 'updated' ? 'Changed' : data.change === 'returned' ? 'Returning' : '';

  return (
    <div
      className="memory-node memory-variable"
      data-changed={Boolean(changeLabel) || data.highlighted}
      data-dimmed={data.dimmed}
      title={`${data.name} · ${data.scope} ${data.valueType}${changeLabel ? ` · ${changeLabel}` : ''}`}
    >
      <div className="memory-node-heading">
        <strong className="truncate" translate="no">{data.name}</strong>
        {changeLabel && <span>{changeLabel}</span>}
      </div>
      <div className="memory-value">
        <code className="truncate" title={isReference ? data.refAddress : data.value} translate="no">
          {isReference ? (data.isAlias ? 'Shared object' : data.valueType) : data.value}
        </code>
        <span className="technical-detail truncate">{isReference ? data.refAddress : data.previousValue ?? data.scope}</span>
      </div>
      {isReference && <Handle type="source" id="ref" position={Position.Right} />}
    </div>
  );
});

const HeapObjectNodeComponent = memo(function HeapObjectNodeComponent({ data }: NodeProps<HeapObjectFlowNode>) {
  const { object, refCount, hasCycle, addressByRefId } = data;
  const label = object.className ?? object.type;
  const changeLabel = object.created ? 'New' : object.mutated ? 'Changed' : '';

  return (
    <div
      className="memory-node memory-object"
      data-tuple={object.type === 'tuple'}
      data-changed={Boolean(changeLabel) || data.highlighted}
      data-dimmed={data.dimmed}
      title={object.type === 'tuple' ? 'Tuple (an immutable sequence)' : label}
    >
      <Handle type="target" position={Position.Left} />
      <div className="memory-node-heading">
        <strong className="truncate" translate="no">{label}</strong>
        {hasCycle ? <span>Cycle</span> : refCount > 1 ? <span>{refCount} references</span> : <span>{changeLabel}</span>}
      </div>
      <div className="technical-detail memory-address">{object.address}</div>
      {object.entries.length === 0 && <div className="memory-entry text-ink-muted">Empty</div>}
      {object.entries.map((entry) => {
        const target = entry.refId ? addressByRefId[entry.refId] : undefined;
        return (
          <div key={entry.key} className="memory-entry" data-changed={entry.changed}>
            <span className="truncate" title={entry.key}>{entry.key}</span>
            <code className="truncate" title={entry.value} translate="no">
              {entry.refId === object.id ? 'Itself' : entry.refId ? '↗ Object' : entry.value}
            </code>
            {entry.refId && (
              <>
                <span className="technical-detail truncate">{target}</span>
                <Handle type="source" id={`slot-${entry.key}`} position={Position.Right} style={{ top: '50%' }} />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
});

const CycleEdgeComponent = memo(function CycleEdgeComponent({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  label,
  style,
  markerEnd,
  data,
}: EdgeProps) {
  const dataObj = data as { isSelf?: boolean; kind?: 'cycle' | 'shared' } | undefined;
  const isSelf = Boolean(dataObj?.isSelf);
  const isShared = dataObj?.kind === 'shared';

  let edgePath: string;
  let labelX: number;
  let labelY: number;

  if (isSelf) {
    const loopRight = sourceX + 52;
    const loopTop = sourceY - 38;
    edgePath = `M ${sourceX} ${sourceY} C ${loopRight} ${sourceY}, ${loopRight} ${loopTop}, ${targetX - 18} ${loopTop} C ${targetX - 34} ${loopTop}, ${targetX - 24} ${targetY}, ${targetX} ${targetY}`;
    labelX = loopRight - 6;
    labelY = sourceY - 18;
  } else {
    const [path, lx, ly] = getSmoothStepPath({
      sourceX,
      sourceY,
      targetX,
      targetY,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      borderRadius: 12,
      offset: isShared ? 44 : 28,
    });
    edgePath = path;
    labelX = lx;
    labelY = ly;
  }

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        {...(style !== undefined ? { style } : {})}
        {...(markerEnd !== undefined ? { markerEnd } : {})}
      />
      {label !== undefined && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'none',
            }}
            className={[
              'rounded-xs border bg-surface px-1 py-[1px] font-mono text-[9.5px] leading-none',
              isShared
                ? 'border-mut/45 text-mut'
                : 'border-warn/40 text-warn',
            ].join(' ')}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});

const NODE_TYPES = {
  variableNode: VariableNodeComponent,
  heapObjectNode: HeapObjectNodeComponent,
};

const EDGE_TYPES = {
  cycleEdge: CycleEdgeComponent,
};

interface MemoryGraphPanelProps {
  readonly selectedFrame: StackFrame | null;
  readonly globals: readonly MemoryVariable[];
  readonly heap: readonly HeapObject[];
}

export function MemoryGraphPanel({
  selectedFrame,
  globals,
  heap,
}: MemoryGraphPanelProps) {
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  const handleNodeEnter = useCallback((_evt: unknown, node: Node) => {
    setHoveredNodeId(node.id);
  }, []);

  const handleNodeLeave = useCallback(() => {
    setHoveredNodeId(null);
  }, []);

  const { nodes, edges, graphKey } = useMemo(() => {
    const heapById = new Map<string, HeapObject>();
    const addressByRefId: Record<string, string> = {};
    for (const obj of heap) {
      heapById.set(obj.id, obj);
      addressByRefId[obj.id] = obj.address;
    }

    // Collect visible variables scoped to the selected frame (+ globals if nested)
    const visibleVars: { variable: MemoryVariable; scope: ScopeKind; nodeId: string }[] = [];
    const localNames = new Set<string>();
    const locals = selectedFrame?.locals ?? globals;
    const isModuleFrame = !selectedFrame || selectedFrame.functionName === '<module>';

    for (const variable of locals) {
      localNames.add(variable.name);
      visibleVars.push({
        variable,
        scope: isModuleFrame ? 'global' : 'local',
        nodeId: `var:${isModuleFrame ? 'g' : 'l'}:${variable.name}`,
      });
    }

    if (!isModuleFrame) {
      for (const variable of globals) {
        if (localNames.has(variable.name) && variable.refId === undefined) {
          // Keep shadowed global only if helpful; skip exact primitive duplicates to stay crisp
          continue;
        }
        visibleVars.push({
          variable,
          scope: 'global',
          nodeId: `var:g:${variable.name}`,
        });
      }
    }

    // BFS reachable heap objects from visible variables to assign left-to-right columns
    const objDepth = new Map<string, number>();
    const queue: { id: string; depth: number }[] = [];
    for (const item of visibleVars) {
      const refId = item.variable.refId;
      if (refId && heapById.has(refId) && !objDepth.has(refId)) {
        objDepth.set(refId, 0);
        queue.push({ id: refId, depth: 0 });
      }
    }

    let qi = 0;
    while (qi < queue.length) {
      const curr = queue[qi]!;
      qi += 1;
      const obj = heapById.get(curr.id);
      if (!obj) continue;
      for (const entry of obj.entries) {
        if (entry.refId && heapById.has(entry.refId) && !objDepth.has(entry.refId)) {
          objDepth.set(entry.refId, curr.depth + 1);
          queue.push({ id: entry.refId, depth: curr.depth + 1 });
        }
      }
    }

    // Build object-to-object adjacency list so we distinguish true cycles from shared aliases
    const objAdj = new Map<string, string[]>();
    for (const objId of objDepth.keys()) {
      const obj = heapById.get(objId);
      if (!obj) continue;
      const targets: string[] = [];
      for (const entry of obj.entries) {
        if (entry.refId && objDepth.has(entry.refId)) {
          targets.push(entry.refId);
        }
      }
      objAdj.set(objId, targets);
    }

    const canReach = (startId: string, goalId: string): boolean => {
      if (startId === goalId) return true;
      const visited = new Set<string>([startId]);
      const stack = [startId];
      while (stack.length > 0) {
        const curr = stack.pop()!;
        for (const nxt of objAdj.get(curr) ?? []) {
          if (nxt === goalId) return true;
          if (!visited.has(nxt)) {
            visited.add(nxt);
            stack.push(nxt);
          }
        }
      }
      return false;
    };

    // Count incoming references per heap object (for aliasing badges)
    const refCounts = new Map<string, number>();
    const cycleObjects = new Set<string>();
    const bumpRef = (targetId: string) => {
      refCounts.set(targetId, (refCounts.get(targetId) ?? 0) + 1);
    };

    for (const item of visibleVars) {
      if (item.variable.refId && objDepth.has(item.variable.refId)) {
        bumpRef(item.variable.refId);
      }
    }
    for (const objId of objDepth.keys()) {
      const obj = heapById.get(objId);
      if (!obj) continue;
      for (const entry of obj.entries) {
        if (entry.refId && objDepth.has(entry.refId)) {
          bumpRef(entry.refId);
          // True cycle iff target can reach back to source
          if (canReach(entry.refId, objId)) {
            cycleObjects.add(objId);
            cycleObjects.add(entry.refId);
          }
        }
      }
    }

    // Build adjacency set for hover focus highlighting
    const connectedNodes = new Set<string>();
    if (hoveredNodeId) {
      connectedNodes.add(hoveredNodeId);
    }

    const rawEdges: {
      id: string;
      source: string;
      target: string;
      sourceHandle?: string;
      edgeKind: 'normal' | 'shared' | 'cycle';
      isSelf: boolean;
      isHighlighted: boolean;
      isAnimated: boolean;
      color: string;
      label?: string;
    }[] = [];

    for (const item of visibleVars) {
      const refId = item.variable.refId;
      if (!refId || !objDepth.has(refId)) continue;
      const targetNodeId = `obj:${refId}`;
      const isAliased = (refCounts.get(refId) ?? 0) >= 2;
      const isActiveChange =
        item.variable.change === 'created' || item.variable.change === 'updated';
      const touchesHover = hoveredNodeId === item.nodeId || hoveredNodeId === targetNodeId;
      if (touchesHover) {
        connectedNodes.add(item.nodeId);
        connectedNodes.add(targetNodeId);
      }
      const color = isActiveChange ? '#8ae9ea' : isAliased ? '#b08ce6' : '#8a6db7';

      rawEdges.push({
        id: `edge-${item.nodeId}-${refId}`,
        source: item.nodeId,
        target: targetNodeId,
        sourceHandle: 'ref',
        edgeKind: 'normal',
        isSelf: false,
        isHighlighted: touchesHover,
        isAnimated: isActiveChange,
        color,
      });
    }

    for (const objId of objDepth.keys()) {
      const obj = heapById.get(objId);
      if (!obj) continue;
      const srcDepth = objDepth.get(objId) ?? 0;
      const sourceNodeId = `obj:${objId}`;
      for (const entry of obj.entries) {
        if (!entry.refId || !objDepth.has(entry.refId)) continue;
        const targetNodeId = `obj:${entry.refId}`;
        const dstDepth = objDepth.get(entry.refId) ?? 0;
        const isSelf = entry.refId === objId;
        const isCycle = canReach(entry.refId, objId);
        const isBackwardShared = !isCycle && dstDepth <= srcDepth;
        const touchesHover = hoveredNodeId === sourceNodeId || hoveredNodeId === targetNodeId;
        if (touchesHover) {
          connectedNodes.add(sourceNodeId);
          connectedNodes.add(targetNodeId);
        }
        const color = entry.changed ? '#8ae9ea' : isCycle ? '#f381eb' : '#b08ce6';

        rawEdges.push({
          id: `edge-${objId}-${entry.key}-${entry.refId}`,
          source: sourceNodeId,
          target: targetNodeId,
          sourceHandle: `slot-${entry.key}`,
          edgeKind: isCycle ? 'cycle' : isBackwardShared ? 'shared' : 'normal',
          isSelf,
          isHighlighted: touchesHover,
          isAnimated: Boolean(entry.changed || isCycle),
          color,
          ...(isCycle ? { label: isSelf ? 'self' : 'cycle' } : isBackwardShared ? { label: 'ref' } : {}),
        });
      }
    }

    // Layout: Variables in column 0, Heap objects grouped by BFS depth in columns 1+
    const flowNodes: MemoryFlowNode[] = [];
    const varSpacingY = 80;
    let currentVarY = 20;
    for (const item of visibleVars) {
      const refId = item.variable.refId;
      const hasValidRef = refId !== undefined && objDepth.has(refId);
      const isAlias = hasValidRef && (refCounts.get(refId) ?? 0) >= 2;
      const dimmed = hoveredNodeId !== null && !connectedNodes.has(item.nodeId);
      flowNodes.push({
        id: item.nodeId,
        type: 'variableNode',
        position: { x: 20, y: currentVarY },
        draggable: false,
        data: {
          name: item.variable.name,
          scope: item.scope,
          valueType: item.variable.type,
          value: item.variable.value,
          isAlias,
          change: item.variable.change,
          highlighted: hoveredNodeId === item.nodeId,
          dimmed,
          ...(item.variable.previousValue !== undefined
            ? { previousValue: item.variable.previousValue }
            : {}),
          ...(hasValidRef && addressByRefId[refId] !== undefined
            ? { refAddress: addressByRefId[refId] }
            : {}),
        },
      });
      currentVarY += varSpacingY;
    }

    const columns = new Map<number, HeapObject[]>();
    for (const [objId, depth] of objDepth.entries()) {
      const obj = heapById.get(objId);
      if (!obj) continue;
      const col = columns.get(depth) ?? [];
      col.push(obj);
      columns.set(depth, col);
    }

    for (const depth of Array.from(columns.keys()).sort((a, b) => a - b)) {
      const colObjs = columns.get(depth) ?? [];
      let y = 20;
      const x = 225 + depth * 255;
      for (const obj of colObjs) {
        const nodeId = `obj:${obj.id}`;
        const dimmed = hoveredNodeId !== null && !connectedNodes.has(nodeId);
        flowNodes.push({
          id: nodeId,
          type: 'heapObjectNode',
          position: { x, y },
          draggable: false,
          data: {
            object: obj,
            refCount: refCounts.get(obj.id) ?? 0,
            hasCycle: cycleObjects.has(obj.id),
            addressByRefId,
            highlighted: hoveredNodeId === nodeId,
            dimmed,
          },
        });
        y += 36 + Math.max(1, obj.entries.length) * 30 + 25;
      }
    }

    const flowEdges: Edge[] = rawEdges.map((edge) => {
      const dimmed = hoveredNodeId !== null && !edge.isHighlighted;
      const isCycle = edge.edgeKind === 'cycle';
      const isCustomCurve = edge.edgeKind === 'cycle' || edge.edgeKind === 'shared';
      const strokeWidth = edge.isHighlighted ? 2.2 : isCycle ? 1.8 : 1.45;
      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        ...(edge.sourceHandle !== undefined ? { sourceHandle: edge.sourceHandle } : {}),
        type: isCustomCurve ? 'cycleEdge' : 'smoothstep',
        animated: edge.isAnimated,
        ...(edge.label !== undefined ? { label: edge.label } : {}),
        ...(isCustomCurve ? { data: { isSelf: edge.isSelf, kind: edge.edgeKind } } : {}),
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: edge.color,
          width: 13,
          height: 13,
        },
        style: {
          stroke: edge.color,
          strokeWidth,
          opacity: dimmed ? 0.16 : 1,
          ...(isCycle ? { strokeDasharray: '5 3' } : {}),
        },
      };
    });

    return {
      nodes: flowNodes,
      edges: flowEdges,
      graphKey: `${selectedFrame?.id ?? 'program'}:${flowNodes.map((node) =>
        node.type === 'heapObjectNode' ? `${node.id}:${node.data.object.entries.length}` : node.id,
      ).join('|')}`,
    };
  }, [selectedFrame, globals, heap, hoveredNodeId]);

  if (nodes.length === 0) {
    return (
      <div className="visualization-empty">
        <h2>No variables yet</h2>
        <p>Step forward to see values and the objects they point to.</p>
      </div>
    );
  }

  const changedNode = nodes.find((node) =>
    node.type === 'heapObjectNode' ? node.data.object.mutated : node.data.change === 'updated',
  );

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={NODE_TYPES}
      edgeTypes={EDGE_TYPES}
      minZoom={0.02}
      maxZoom={2}
      fitViewOptions={{ padding: '24px' }}
      colorMode="dark"
      zoomOnScroll={false}
      preventScrolling={false}
      panActivationKeyCode={null}
      nodesConnectable={false}
      elementsSelectable={false}
      onNodeMouseEnter={handleNodeEnter}
      onNodeMouseLeave={handleNodeLeave}
      proOptions={{ hideAttribution: true }}
    >
      <TraceGraphGrid id="memory" />
      <Controls showInteractive={false} position="bottom-right" />
      <GraphCamera revision={graphKey} activeNodeId={changedNode?.id ?? null} />
    </ReactFlow>
  );
}

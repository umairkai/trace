import { memo, useMemo } from 'react';
import {
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { TraceGraphGrid } from './TraceGraphGrid';
import { GraphCamera } from './GraphCamera';
import type { FlowGraphBlueprint, FlowNodeKind } from '../../types/execution';

type FlowNodeState = 'active' | 'visited' | 'pending' | 'error';

interface TraceFlowNodeData extends Record<string, unknown> {
  readonly label: string;
  readonly detail?: string;
  readonly kind: FlowNodeKind;
  readonly line: number;
  readonly state: FlowNodeState;
  readonly onSelect: () => void;
}

type TraceFlowNode = Node<TraceFlowNodeData, 'traceNode'>;

const TraceNodeComponent = memo(function TraceNodeComponent({ data }: NodeProps<TraceFlowNode>) {
  return (
    <div className="flow-node" data-state={data.state} data-kind={data.kind}>
      <Handle type="target" position={Position.Top} />
      <button
        type="button"
        className="nodrag"
        onClick={data.onSelect}
        title={`Line ${data.line} · ${data.label}`}
        aria-current={data.state === 'active' || data.state === 'error' ? 'step' : undefined}
        aria-label={`Go to line ${data.line}: ${data.label}`}
      >
        <span className="flow-node-label" translate="no">{data.label}</span>
        <span className="technical-detail flow-node-detail">{data.detail ?? data.kind} · Line {data.line}</span>
      </button>
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
});

const NODE_TYPES = {
  traceNode: TraceNodeComponent,
};

interface FlowchartPanelProps {
  readonly blueprint: FlowGraphBlueprint | null;
  readonly activeNodeId: string | null;
  readonly activeEdgeId: string | null;
  readonly visitedNodeIds: readonly string[];
  readonly visitedEdgeIds: readonly string[];
  readonly hasErrorAtCurrentStep: boolean;
  readonly onSelectNodeLine: (nodeId: string, line: number) => void;
}

export function FlowchartPanel({
  blueprint,
  activeNodeId,
  activeEdgeId,
  visitedNodeIds,
  visitedEdgeIds,
  hasErrorAtCurrentStep,
  onSelectNodeLine,
}: FlowchartPanelProps) {
  const { nodes, edges } = useMemo<{ nodes: TraceFlowNode[]; edges: Edge[] }>(() => {
    if (!blueprint) return { nodes: [], edges: [] };

    const visitedNodesSet = new Set(visitedNodeIds);
    const visitedEdgesSet = new Set(visitedEdgeIds);

    const flowNodes: TraceFlowNode[] = blueprint.nodes.map((node) => {
      const isCurrent = Boolean(activeNodeId) && node.id === activeNodeId;
      const state: FlowNodeState =
        isCurrent && (hasErrorAtCurrentStep || node.kind === 'error')
          ? 'error'
          : isCurrent
            ? 'active'
            : visitedNodesSet.has(node.id)
              ? 'visited'
              : 'pending';

      return {
        id: node.id,
        type: 'traceNode',
        position: { x: node.x * 1.24, y: node.y * 0.83 },
        data: {
          label: node.label,
          kind: node.kind,
          line: node.line,
          state,
          onSelect: () => onSelectNodeLine(node.id, node.line),
          ...(node.detail !== undefined ? { detail: node.detail } : {}),
        },
        draggable: false,
      };
    });

    const flowEdges: Edge[] = blueprint.edges.map((edge) => {
      const isActive = Boolean(activeEdgeId) && edge.id === activeEdgeId;
      const isVisited = visitedEdgesSet.has(edge.id);
      const stroke =
        edge.branch === 'error' && (isActive || isVisited)
          ? '#FF686B'
          : isActive
            ? '#64C9B4'
            : isVisited
              ? '#5B717E'
              : '#304651';

      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        type: 'smoothstep',
        label: edge.label,
        labelStyle: {
          fill: isActive ? '#E5EDF5' : '#91A9B8',
          fontSize: 13,
          fontFamily: '"JetBrains Mono", monospace',
        },
        labelBgStyle: {
          fill: '#101820',
          fillOpacity: 0.94,
        },
        labelBgPadding: [4, 2] as [number, number],
        labelBgBorderRadius: 3,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: stroke,
          width: 14,
          height: 14,
        },
        style: {
          stroke,
          strokeWidth: isActive ? 1.8 : 1.2,
        },
      };
    });

    return { nodes: flowNodes, edges: flowEdges };
  }, [blueprint, activeNodeId, activeEdgeId, visitedNodeIds, visitedEdgeIds, hasErrorAtCurrentStep, onSelectNodeLine]);

  const graphKey = useMemo(() => {
    if (!blueprint) return 'empty';
    return `${blueprint.nodes.length}:${blueprint.edges.length}:${blueprint.nodes
      .map((n) => `${n.id}=${n.label}@${n.line}`)
      .join('|')}`;
  }, [blueprint]);

  if (!blueprint || nodes.length === 0) {
    return <div className="visualization-empty"><p>Run your code to see the paths Python can take.</p></div>;
  }

  return (
    <ReactFlow
      key={graphKey}
      nodes={nodes}
      edges={edges}
      nodeTypes={NODE_TYPES}
      minZoom={0.02}
      maxZoom={2}
      fitViewOptions={{ padding: '24px' }}
      colorMode="dark"
      panActivationKeyCode={null}
      zoomOnScroll={false}
      preventScrolling={false}
      nodesConnectable={false}
      nodesFocusable={false}
      edgesFocusable={false}
      elementsSelectable={false}
      proOptions={{ hideAttribution: true }}
    >
      <TraceGraphGrid id="flow" />
      <Controls showInteractive={false} position="bottom-right" />
      <GraphCamera revision={graphKey} activeNodeId={activeNodeId} />
    </ReactFlow>
  );
}

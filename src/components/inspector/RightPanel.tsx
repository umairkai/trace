import { useState } from 'react';
import { Braces, GitBranch, Layers, Network } from 'lucide-react';
import type { FlowGraphBlueprint, RightPanelMode, TraceSnapshot } from '../../types/execution';
import { PaneExpandButton } from '../common/PaneExpandButton';
import { CallStackPanel } from './CallStackPanel';
import { ExpressionPanel } from './ExpressionPanel';
import { FlowchartPanel } from './FlowchartPanel';
import { MemoryGraphPanel } from './MemoryGraphPanel';
import { VariableMemoryPanel } from './VariableMemoryPanel';

interface RightPanelProps {
  readonly hidden: boolean;
  readonly expanded: boolean;
  readonly onToggleExpand: () => void;
  readonly mode: RightPanelMode;
  readonly onChangeMode: (mode: RightPanelMode) => void;
  readonly snapshot: TraceSnapshot | null;
  readonly sourceLine: string | undefined;
  readonly flowchart: FlowGraphBlueprint | null;
  readonly selectedFrameId: string | null;
  readonly onSelectFrame: (frameId: string) => void;
  readonly onJumpToNode: (nodeId: string) => void;
  readonly isRunning: boolean;
}

const MODES = [
  { id: 'memory', label: 'Memory', Icon: Network },
  { id: 'stack', label: 'Call Stack', Icon: Layers },
  { id: 'flowchart', label: 'Flowchart', Icon: GitBranch },
  { id: 'expressions', label: 'Expressions', Icon: Braces },
] as const;

export function RightPanel({
  hidden, expanded, onToggleExpand, mode, onChangeMode, snapshot, sourceLine, flowchart, selectedFrameId, onSelectFrame, onJumpToNode, isRunning,
}: RightPanelProps) {
  const [memoryView, setMemoryView] = useState<'diagram' | 'table'>('diagram');
  const frames = snapshot?.callStack ?? [];
  const selectedFrame = frames.find((frame) => frame.id === selectedFrameId) ?? frames.at(-1) ?? null;

  function inspectFrame(id: string) {
    onSelectFrame(id);
    onChangeMode('memory');
  }

  return (
    <aside className="visualization-pane" aria-label="Visualization" hidden={hidden}>
      <div className="pane-header visualization-header">
        <div className="visualization-selector" role="group" aria-label="Visualization type">
          {MODES.map(({ id, label, Icon }) => (
            <button type="button" key={id} aria-pressed={id === mode} onClick={() => onChangeMode(id)}>
              <Icon size={15} aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
        <PaneExpandButton pane="visualization" expanded={expanded} onToggle={onToggleExpand} />
      </div>

      <div className="visualization-body" aria-busy={isRunning}>
        {isRunning ? (
          <div className="visualization-empty"><p>Preparing your visualization…</p></div>
        ) : (
          <>
            {mode === 'memory' && (
              <div className="flex h-full min-h-0 flex-col">
                <div className="memory-options">
                  {frames.length > 1 ? (
                    <select aria-label="Function scope" value={selectedFrame?.id ?? ''} onChange={(event) => onSelectFrame(event.target.value)}>
                      {[...frames].reverse().map((frame) => <option key={frame.id} value={frame.id}>{frame.signature}</option>)}
                    </select>
                  ) : <span>{selectedFrame && frames.length === 1 ? 'Program variables' : 'Variables'}</span>}
                  <select aria-label="Memory display" value={memoryView} onChange={(event) => setMemoryView(event.target.value === 'table' ? 'table' : 'diagram')}>
                    <option value="diagram">Diagram</option>
                    <option value="table">Table</option>
                  </select>
                </div>
                <div className="min-h-0 flex-1">
                  {memoryView === 'diagram' ? (
                    <MemoryGraphPanel selectedFrame={selectedFrame} globals={snapshot?.globals ?? []} heap={snapshot?.heap ?? []} />
                  ) : (
                    <VariableMemoryPanel selectedFrame={selectedFrame} globals={snapshot?.globals ?? []} heap={snapshot?.heap ?? []} />
                  )}
                </div>
              </div>
            )}

            {mode === 'expressions' && <ExpressionPanel snapshot={snapshot} sourceLine={sourceLine} />}
            {mode === 'stack' && <CallStackPanel frames={frames} onSelectFrame={inspectFrame} />}
            {mode === 'flowchart' && (
              <FlowchartPanel
                blueprint={flowchart}
                activeNodeId={snapshot?.activeNodeId ?? null}
                activeEdgeId={snapshot?.activeEdgeId ?? null}
                visitedNodeIds={snapshot?.visitedNodeIds ?? []}
                visitedEdgeIds={snapshot?.visitedEdgeIds ?? []}
                hasErrorAtCurrentStep={Boolean(snapshot?.error)}
                onSelectNodeLine={onJumpToNode}
              />
            )}
          </>
        )}
      </div>
    </aside>
  );
}

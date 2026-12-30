import { Maximize2, Minimize2 } from 'lucide-react';

export function PaneExpandButton({
  pane,
  expanded,
  onToggle,
}: {
  readonly pane: 'editor' | 'visualization';
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const label = expanded ? `Restore ${pane}` : `Expand ${pane}`;

  return (
    <button
      id={`${pane}-expand`}
      type="button"
      className="trace-button pane-expand"
      aria-label={label}
      aria-expanded={expanded}
      {...(expanded ? { 'aria-keyshortcuts': 'Escape' } : {})}
      title={expanded ? `${label} (Esc)` : label}
      onClick={onToggle}
    >
      {expanded ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
    </button>
  );
}

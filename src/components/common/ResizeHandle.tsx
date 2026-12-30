import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';

interface ResizeHandleProps {
  readonly orientation: 'vertical' | 'horizontal';
  readonly label: string;
  readonly isDragging: boolean;
  readonly valueNow?: number;
  readonly valueMin?: number;
  readonly valueMax?: number;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onReset: () => void;
  readonly onNudge: (delta: number) => void;
}

/**
 * Accessible IDE pane splitter with subtle visual affordance on hover/drag.
 * `orientation="vertical"` renders a vertical bar (resizing left/right panes).
 * `orientation="horizontal"` renders a horizontal bar (resizing top/bottom panes).
 */
export function ResizeHandle({
  orientation,
  label,
  isDragging,
  valueNow,
  valueMin,
  valueMax,
  onPointerDown,
  onReset,
  onNudge,
}: ResizeHandleProps) {
  const isVertical = orientation === 'vertical';

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.08 : 0.025;
    if (isVertical) {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        onNudge(-step);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        onNudge(step);
      }
    } else {
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        onNudge(-step);
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        onNudge(step);
      }
    }
    if (event.key === 'Home' || event.key === 'Enter') {
      event.preventDefault();
      onReset();
    }
  };

  return (
    <div
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      {...(valueNow !== undefined ? { 'aria-valuenow': Math.round(valueNow * 100) } : {})}
      {...(valueMin !== undefined ? { 'aria-valuemin': Math.round(valueMin * 100) } : {})}
      {...(valueMax !== undefined ? { 'aria-valuemax': Math.round(valueMax * 100) } : {})}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onDoubleClick={onReset}
      onKeyDown={handleKeyDown}
      title={`${label} (double-click to reset)`}
      className={[
        'group relative shrink-0 touch-none select-none focus-visible:outline-none',
        isVertical
          ? 'w-[7px] -mx-[3px] cursor-col-resize z-20 flex items-stretch justify-center'
          : 'h-[7px] -my-[3px] cursor-row-resize z-20 flex items-center justify-stretch',
      ].join(' ')}
    >
      <span
        className={[
          'block transition-colors duration-150',
          isVertical ? 'w-px h-full' : 'h-px w-full',
          isDragging
            ? 'bg-accent'
            : 'bg-line group-hover:bg-accent/70 group-focus-visible:bg-accent',
        ].join(' ')}
      />
    </div>
  );
}

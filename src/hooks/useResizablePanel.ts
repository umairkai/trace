import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';

export interface UseResizableOptions {
  /** Axis the divider moves along */
  readonly direction: 'horizontal' | 'vertical';
  /** Initial fraction (0–1) of the container */
  readonly initialRatio: number;
  /** Minimum fraction (0–1) */
  readonly minRatio: number;
  /** Maximum fraction (0–1) */
  readonly maxRatio: number;
  /** Ref to the flex container enclosing both panes */
  readonly containerRef: RefObject<HTMLElement | null>;
}

export interface UseResizableResult {
  readonly ratio: number;
  readonly isDragging: boolean;
  readonly handlePointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly resetRatio: () => void;
  readonly nudge: (delta: number) => void;
}

export function useResizablePanel({
  direction,
  initialRatio,
  minRatio,
  maxRatio,
  containerRef,
}: UseResizableOptions): UseResizableResult {
  const [ratio, setRatio] = useState<number>(initialRatio);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const dragActiveRef = useRef<boolean>(false);

  const clamp = useCallback(
    (value: number) => Math.max(minRatio, Math.min(maxRatio, value)),
    [minRatio, maxRatio],
  );

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      dragActiveRef.current = true;
      setIsDragging(true);
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [],
  );

  useEffect(() => {
    if (!isDragging) return;

    const handleMove = (event: PointerEvent) => {
      if (!dragActiveRef.current) return;
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      const next =
        direction === 'horizontal'
          ? (event.clientX - rect.left) / rect.width
          : (event.clientY - rect.top) / rect.height;

      setRatio(clamp(next));
    };

    const handleUp = () => {
      dragActiveRef.current = false;
      setIsDragging(false);
    };

    document.body.style.cursor = direction === 'horizontal' ? 'col-resize' : 'row-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);

    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [isDragging, direction, containerRef, clamp]);

  const resetRatio = useCallback(() => setRatio(initialRatio), [initialRatio]);

  const nudge = useCallback((delta: number) => setRatio((prev) => clamp(prev + delta)), [clamp]);

  return {
    ratio,
    isDragging,
    handlePointerDown,
    resetRatio,
    nudge,
  };
}

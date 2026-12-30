import { useEffect, useRef } from 'react';
import { getViewportForBounds, useReactFlow, useStore } from '@xyflow/react';
import { useMediaQuery } from '../../hooks/useMediaQuery';

const MIN_READING_ZOOM = 0.84;
const MAX_AUTO_ZOOM = 1.28;
const FRAME_PADDING = 24;

/** Fit compact diagrams and follow the current node when an overview would shrink the labels. */
export function GraphCamera({
  revision,
  activeNodeId,
}: {
  readonly revision: string;
  readonly activeNodeId?: string | null;
}) {
  const measured = useStore(({ nodeLookup }) =>
    nodeLookup.size > 0 && [...nodeLookup.values()].every((node) =>
      node.measured.width !== undefined && node.measured.height !== undefined,
    ),
  );
  const width = useStore((state) => state.width);
  const height = useStore((state) => state.height);
  const flow = useReactFlow();
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const lastFit = useRef<{ revision: string; width: number; height: number } | null>(null);

  useEffect(() => {
    if (!flow.viewportInitialized || !measured || width < 1 || height < 1) return;
    const previousFit = lastFit.current;
    const containerResized = previousFit?.width !== width || previousFit.height !== height;
    const hasNewBounds = containerResized || previousFit?.revision !== revision;
    const bounds = flow.getNodesBounds(flow.getNodes().map((node) => node.id));
    const overview = getViewportForBounds(bounds, width, height, 0.02, MAX_AUTO_ZOOM, `${FRAME_PADDING}px`);
    const activeNode = activeNodeId ? flow.getNode(activeNodeId) : undefined;
    const active = activeNode ?? (hasNewBounds ? flow.getNodes()[0] : undefined);
    const duration = previousFit && !containerResized && !reducedMotion ? 150 : 0;
    lastFit.current = { revision, width, height };

    if (overview.zoom >= MIN_READING_ZOOM) {
      if (hasNewBounds) void flow.setViewport(overview, { duration });
      return;
    }

    if (!active) return;
    const current = flow.getNodesBounds([active.id]);
    const { x, y, zoom } = flow.getViewport();
    const inView = current.x * zoom + x >= FRAME_PADDING
      && current.y * zoom + y >= FRAME_PADDING
      && (current.x + current.width) * zoom + x <= width - FRAME_PADDING
      && (current.y + current.height) * zoom + y <= height - FRAME_PADDING;
    if (!hasNewBounds && inView && zoom >= MIN_READING_ZOOM) return;

    const nextZoom = hasNewBounds ? MIN_READING_ZOOM : Math.max(zoom, MIN_READING_ZOOM);
    const centerX = (current.x + current.width / 2) * nextZoom;
    const centerY = (current.y + current.height / 2) * nextZoom;
    const top = FRAME_PADDING - bounds.y * nextZoom;
    const bottom = height - FRAME_PADDING - (bounds.y + bounds.height) * nextZoom;
    const nextY = bottom <= top ? Math.max(bottom, Math.min(top, height / 2 - centerY)) : height / 2 - centerY;

    void flow.setViewport({ x: width / 2 - centerX, y: nextY, zoom: nextZoom }, { duration });
  }, [activeNodeId, flow, height, measured, reducedMotion, revision, width]);

  return null;
}

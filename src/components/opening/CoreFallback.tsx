import { CUBE_HALF, LAYERS, type LayerId, PALETTE, PLATE_HALF } from './coreSceneData';

type Point = readonly [number, number, number];

const SIZE = 760;
const CAM: Point = [8.6, 5.4, 10.2];
const HORIZ = Math.hypot(CAM[0], CAM[2]);
const DIST = Math.hypot(CAM[0], CAM[1], CAM[2]);
const SCALE = 8.4;

function project([x, y, z]: Point): string {
  const right = (CAM[2] * x - CAM[0] * z) / HORIZ;
  const up = (HORIZ * y - CAM[1] * (CAM[0] * x + CAM[2] * z) / HORIZ) / DIST;
  return `${(SIZE * (0.5 + right / SCALE)).toFixed(1)},${(SIZE * (0.5 - up / SCALE)).toFixed(1)}`;
}

function plateCorners(y: number, half = PLATE_HALF): Point[] {
  return [
    [-half, y, -half],
    [half, y, -half],
    [half, y, half],
    [-half, y, half],
  ];
}

function cubeEdges(): string[] {
  const h = CUBE_HALF;
  const pairs: [Point, Point][] = [
    [[-h, -h, -h], [h, -h, -h]],
    [[h, -h, -h], [h, -h, h]],
    [[h, -h, h], [-h, -h, h]],
    [[-h, -h, h], [-h, -h, -h]],
    [[-h, h, -h], [h, h, -h]],
    [[h, h, -h], [h, h, h]],
    [[h, h, h], [-h, h, h]],
    [[-h, h, h], [-h, h, -h]],
    [[-h, -h, -h], [-h, h, -h]],
    [[h, -h, -h], [h, h, -h]],
    [[h, -h, h], [h, h, h]],
    [[-h, -h, h], [-h, h, h]],
  ];
  return pairs.map(([a, b]) => `M${project(a)}L${project(b)}`);
}

const CUBE_PATHS = cubeEdges();

export function CoreFallback({ hoveredLayer = null }: { readonly hoveredLayer?: LayerId | null }) {
  return (
    <svg className="core-fallback" viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
      {/* Ground grid */}
      <g stroke={PALETTE.gridMajor} strokeOpacity="0.28" strokeWidth="1">
        {Array.from({ length: 13 }).map((_, i) => {
          const v = -4.2 + i * 0.7;
          return (
            <g key={`g-${i}`}>
              <path d={`M${project([-4.2, -2.86, v])}L${project([4.2, -2.86, v])}`} />
              <path d={`M${project([v, -2.86, -4.2])}L${project([v, -2.86, 4.2])}`} />
            </g>
          );
        })}
      </g>

      {/* Containment cube */}
      <g stroke={PALETTE.cagePrimary} strokeOpacity="0.72" strokeWidth="1.25" fill="none">
        {CUBE_PATHS.map((d, i) => (
          <path key={`c-${i}`} d={d} />
        ))}
      </g>

      {/* 4 Holographic computational layers */}
      {LAYERS.map((layer) => {
        const emphasis = hoveredLayer === null ? 1 : hoveredLayer === layer.id ? 1.4 : 0.35;
        const pts = plateCorners(layer.targetY).map(project).join(' ');
        return (
          <g key={layer.id} opacity={Math.min(1, emphasis)}>
            <polygon
              points={pts}
              fill={layer.color}
              fillOpacity={0.09}
              stroke={layer.color}
              strokeWidth={1.35}
              strokeOpacity={0.86}
            />
          </g>
        );
      })}

      {/* Vertical data conduits */}
      <g fill="none" strokeWidth="1.15" strokeDasharray="4 4">
        <path
          d={`M${project([-0.8, 1.64, -0.3])}L${project([-0.1, 0.56, -0.5])}L${project([0.5, -0.54, 0.1])}L${project([0.2, -1.62, -0.4])}`}
          stroke={PALETTE.yellow}
          strokeOpacity="0.68"
        />
        <path
          d={`M${project([-1.1, 1.64, 0.9])}L${project([-1.1, -1.62, 0.9])}`}
          stroke={PALETTE.teal}
          strokeOpacity="0.68"
        />
      </g>
    </svg>
  );
}

export type LayerId = 'source' | 'ast' | 'stack' | 'memory';

export interface LayerSpec {
  readonly id: LayerId;
  readonly indexLabel: string;
  readonly label: string;
  readonly targetY: number;
  readonly color: string;
  readonly accent: string;
}

export const PALETTE = {
  bg: '#0c141c',
  gridMinor: '#213440',
  gridMajor: '#3e5e70',
  gridPulse: '#64c9b4',
  cagePrimary: '#5d9cec',
  cageDetail: '#3a5464',
  cageCorner: '#e5edf5',
  cageGlass: '#14232e',
  teal: '#64c9b4',
  tealHot: '#c4efe5',
  blue: '#5d9cec',
  blueSoft: '#9ac5f4',
  graphite: '#5b717e',
  yellow: '#f4c95d',
  red: '#ff686b',
  white: '#e5edf5',
} as const;

export const CUBE_HALF = 2.42;
export const PLATE_HALF = 1.66;
export const GRID_Y = -2.86;

export const LAYERS: readonly LayerSpec[] = [
  {
    id: 'memory',
    indexLabel: '01',
    label: 'Object memory',
    targetY: -1.62,
    color: PALETTE.teal,
    accent: PALETTE.tealHot,
  },
  {
    id: 'stack',
    indexLabel: '02',
    label: 'Call stack',
    targetY: -0.54,
    color: PALETTE.blue,
    accent: PALETTE.blueSoft,
  },
  {
    id: 'ast',
    indexLabel: '03',
    label: 'Expression tree',
    targetY: 0.56,
    color: PALETTE.graphite,
    accent: PALETTE.yellow,
  },
  {
    id: 'source',
    indexLabel: '04',
    label: 'Source code',
    targetY: 1.64,
    color: PALETTE.blueSoft,
    accent: PALETTE.teal,
  },
] as const;

export const LAYER_BY_ID: Record<LayerId, LayerSpec> = {
  memory: LAYERS[0]!,
  stack: LAYERS[1]!,
  ast: LAYERS[2]!,
  source: LAYERS[3]!,
};

/** Timeline milestones in seconds */
export const TIMELINE = {
  gridStart: 0.0,
  gridEnd: 1.0,
  cubeStart: 0.42,
  cubeEnd: 1.62,
  layersStart: 1.18,
  layersEnd: 2.38,
  streamsStart: 2.02,
  streamsEnd: 3.1,
  uiRevealAt: 2.35,
  completeAt: 3.6,
} as const;

export const HANDOFF_MS = 780;

export function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - (1 - x) ** 3;
}

export function easeOutQuint(t: number): number {
  const x = clamp01(t);
  return 1 - (1 - x) ** 5;
}

export function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

export function stageProgress(elapsed: number, start: number, end: number): number {
  if (end <= start) return elapsed >= end ? 1 : 0;
  return clamp01((elapsed - start) / (end - start));
}

export interface CodeBarSpec {
  readonly row: number;
  readonly indent: number;
  readonly segments: readonly { readonly width: number; readonly color: string }[];
}

export const SOURCE_CODE_BARS: readonly CodeBarSpec[] = [
  { row: 0, indent: 0, segments: [{ width: 0.36, color: PALETTE.blue }, { width: 0.72, color: PALETTE.teal }, { width: 0.3, color: PALETTE.graphite }] },
  { row: 1, indent: 1, segments: [{ width: 0.24, color: PALETTE.blue }, { width: 0.58, color: PALETTE.blueSoft }, { width: 0.26, color: PALETTE.teal }] },
  { row: 2, indent: 2, segments: [{ width: 0.44, color: PALETTE.teal }, { width: 0.28, color: PALETTE.blueSoft }] },
  { row: 3, indent: 1, segments: [{ width: 0.34, color: PALETTE.blueSoft }, { width: 0.88, color: PALETTE.yellow }] },
  { row: 4, indent: 1, segments: [{ width: 0.42, color: PALETTE.teal }, { width: 0.52, color: PALETTE.graphite }] },
  { row: 5, indent: 1, segments: [{ width: 0.44, color: PALETTE.blue }, { width: 0.48, color: PALETTE.blueSoft }] },
  { row: 6, indent: 0, segments: [{ width: 0.56, color: PALETTE.graphite }, { width: 0.38, color: PALETTE.teal }] },
  { row: 7, indent: 0, segments: [{ width: 0.38, color: PALETTE.blue }, { width: 0.94, color: PALETTE.teal }] },
];

export interface ConduitSpec {
  readonly id: string;
  readonly color: string;
  readonly points: readonly (readonly [number, number, number])[];
  readonly speed: number;
  readonly phase: number;
  readonly direction: 1 | -1;
}

export const DATA_CONDUITS: readonly ConduitSpec[] = [
  // Source code cursor -> Expression tree root (calm active teal)
  {
    id: 'src-ast',
    color: PALETTE.teal,
    points: [
      [-0.78, 1.62, -0.35],
      [-0.54, 1.24, -0.45],
      [-0.12, 0.98, -0.48],
    ],
    speed: 0.42,
    phase: 0.0,
    direction: 1,
  },
  // Expression tree -> Call stack active frame (rare red diagnostic signal)
  {
    id: 'ast-stack',
    color: PALETTE.red,
    points: [
      [0.86, 0.56, 0.25],
      [0.98, 0.08, 0.14],
      [0.62, -0.22, -0.05],
    ],
    speed: 0.32,
    phase: 0.28,
    direction: 1,
  },
  // Expression tree left branch -> Object memory (occasional yellow data pulse)
  {
    id: 'ast-mem',
    color: PALETTE.yellow,
    points: [
      [-0.96, 0.56, 0.68],
      [-1.18, -0.35, 0.92],
      [-1.08, -1.05, 0.85],
      [-0.74, -1.56, 0.54],
    ],
    speed: 0.29,
    phase: 0.55,
    direction: 1,
  },
  // Call stack -> Object memory heap cells (calm teal)
  {
    id: 'stack-mem',
    color: PALETTE.teal,
    points: [
      [-0.18, -0.56, -0.58],
      [-0.36, -0.98, -0.78],
      [-0.22, -1.42, -0.62],
      [0.24, -1.58, -0.42],
    ],
    speed: 0.46,
    phase: 0.14,
    direction: 1,
  },
  // Object memory -> Source code feedback column (deep ocean blue)
  {
    id: 'mem-src-return',
    color: PALETTE.blue,
    points: [
      [1.18, -1.58, -0.82],
      [1.46, -0.5, -1.16],
      [1.46, 0.65, -1.16],
      [1.06, 1.62, -0.76],
    ],
    speed: 0.26,
    phase: 0.72,
    direction: 1,
  },
  // Source code -> Memory direct teal rail
  {
    id: 'src-mem-rail',
    color: PALETTE.teal,
    points: [
      [-1.16, 1.62, 0.94],
      [-1.42, 0.54, 1.24],
      [-1.42, -0.54, 1.24],
      [-1.12, -1.58, 0.94],
    ],
    speed: 0.29,
    phase: 0.41,
    direction: -1,
  },
];

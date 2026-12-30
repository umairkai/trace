export type Point = readonly [x: number, y: number, z: number];
type Segment = readonly [Point, Point];

interface Stroke {
  readonly color: string;
  readonly opacity: number;
  readonly segments: Segment[];
  readonly fixed: boolean;
}

interface Surface {
  readonly corners: readonly [Point, Point, Point, Point];
  readonly color: string;
  readonly opacity: number;
}

export const CORE_CAMERA: Point = [7.1, 5.6, 8.6];
export const CORE_SIZE = 8.7;
export const SIGNAL_TEAL = '#64c9b4';
export const SIGNAL_BLUE = '#5d9cec';
export const SIGNAL_YELLOW = '#f4c95d';
export const SIGNAL_RED = '#ff686b';

export const coreStrokes: Stroke[] = [];
export const coreSurfaces: Surface[] = [];
export const coreStreams: { points: Point[]; color: string }[] = [];

function stroke(color: string, opacity: number, fixed = false) {
  const segments: Segment[] = [];
  coreStrokes.push({ color, opacity, segments, fixed });
  return (points: readonly Point[]) => {
    for (let index = 1; index < points.length; index += 1) {
      const start = points[index - 1];
      const end = points[index];
      if (start && end) segments.push([start, end]);
    }
  };
}

function corners(x: number, y: number, z: number, w: number, d: number): Surface['corners'] {
  return [[x, y, z], [x + w, y, z], [x + w, y, z + d], [x, y, z + d]];
}

function plate(line: ReturnType<typeof stroke>, x: number, y: number, z: number, w: number, d: number, color?: string, opacity = 0.08) {
  const face = corners(x, y, z, w, d);
  line([...face, face[0]]);
  if (color) coreSurfaces.push({ corners: face, color, opacity });
}

// Survey grid and the cage's three visible axes.
const floor = stroke('#304651', 0.34, true);
const datum = stroke('#4d7082', 0.52, true);
for (let i = -8; i <= 8; i += 1) {
  const offset = i * 0.52;
  const gridLine = i === 0 ? datum : floor;
  gridLine([[-4.16, -2.68, offset], [4.16, -2.68, offset]]);
  gridLine([[offset, -2.68, -4.16], [offset, -2.68, 4.16]]);
}

const cage = stroke('#5d9cec', 0.78);
const cageDetail = stroke('#3a5464', 0.45);
const footing = stroke(SIGNAL_TEAL, 0.48);
const cornerLight = stroke('#e5edf5', 0.9);
const extent = 2.32;
const low = -2.32;
const high = 2.32;
plate(cage, -extent, low, -extent, extent * 2, extent * 2);
plate(cage, -extent, high, -extent, extent * 2, extent * 2);
plate(footing, -2.46, -2.48, -2.46, 4.92, 4.92, '#14232e', 0.22);
plate(cageDetail, -2.2, high - 0.13, -2.2, 4.4, 4.4);
for (const x of [-extent, extent]) {
  for (const z of [-extent, extent]) {
    cage([[x, low, z], [x, high, z]]);
    cageDetail([[x, low, z], [x, -2.68, z]]);
    for (const y of [low, high]) {
      cornerLight([[x, y + (y < 0 ? 0.26 : -0.26), z], [x, y, z], [x - Math.sign(x) * 0.25, y, z]]);
      cornerLight([[x, y, z], [x, y, z - Math.sign(z) * 0.25]]);
    }
  }
}
for (let i = 1; i <= 14; i += 1) {
  const x = -extent + i * (extent * 2 / 15);
  const tick = i % 3 === 0 ? 0.2 : 0.1;
  cageDetail([[x, low, extent], [x, low + tick, extent]]);
  cageDetail([[extent, high, x], [extent - tick, high, x]]);
}

const levels = [-1.55, -0.54, 0.49, 1.53] as const;
const colors = [SIGNAL_TEAL, SIGNAL_BLUE, '#5b717e', SIGNAL_TEAL] as const;
levels.forEach((y, index) => {
  const color = colors[index] ?? SIGNAL_TEAL;
  const rim = stroke(color, 0.87);
  const guides = stroke(color, 0.24);
  plate(rim, -1.68, y, -1.68, 3.36, 3.36, color, 0.075);
  plate(guides, -1.61, y - 0.055, -1.61, 3.22, 3.22);
  for (let tick = -1.2; tick <= 1.25; tick += 0.48) {
    guides([[-1.61, y, tick], [1.61, y, tick]]);
    guides([[tick, y, -1.61], [tick, y, 1.61]]);
  }
});

// Flowchart routing, call frames, expression branches, then memory cells.
const flow = stroke(SIGNAL_TEAL, 0.86);
const flowY = levels[0] + 0.03;
flow([[-1.16, flowY, -0.9], [0, flowY, -0.9], [0, flowY, 1.0], [1.12, flowY, 1.0]]);
flow([[0, flowY, -0.12], [1.12, flowY, -0.12], [1.12, flowY, 1.0]]);
for (const [x, z] of [[-1.16, -0.9], [0, -0.12], [1.12, -0.12], [0, 1.0], [1.12, 1.0]] as const) {
  plate(flow, x - 0.19, flowY, z - 0.14, 0.38, 0.28, SIGNAL_TEAL, 0.2);
}

const stack = stroke(SIGNAL_BLUE, 0.9);
for (let i = 0; i < 4; i += 1) {
  const y = levels[1] + 0.08 + i * 0.105;
  const x = -1.15 + i * 0.19;
  const z = -0.94 + i * 0.12;
  plate(stack, x, y, z, 1.92, 1.22, '#2d5776', 0.16);
  stack([[x + 0.19, y, z + 0.22], [x + 0.6, y, z + 0.22]]);
}

const expression = stroke(SIGNAL_BLUE, 0.88);
const expressionY = levels[2] + 0.075;
const root: Point = [0, expressionY + 0.34, -0.69];
for (const [x, z] of [[-0.94, 0.18], [0.07, 0.38], [1.02, 0.72]] as const) {
  expression([root, [x * 0.55, expressionY + 0.16, -0.1], [x, expressionY, z]]);
  const isDiag = x > 0.5;
  plate(expression, x - 0.19, expressionY, z - 0.17, 0.38, 0.34, isDiag ? SIGNAL_RED : SIGNAL_BLUE, isDiag ? 0.3 : 0.2);
}
plate(expression, -0.21, root[1], -0.91, 0.42, 0.42, SIGNAL_TEAL, 0.26);

const cell = stroke(SIGNAL_TEAL, 0.62);
const hotCell = stroke(SIGNAL_YELLOW, 0.95);
for (let row = 0; row < 3; row += 1) {
  for (let column = 0; column < 5; column += 1) {
    const hot = (row + column * 2) % 7 === 0;
    plate(hot ? hotCell : cell, -1.25 + column * 0.51, levels[3] + (hot ? 0.11 : 0.026), -0.94 + row * 0.61,
      0.34, 0.32, hot ? SIGNAL_YELLOW : SIGNAL_TEAL, hot ? 0.26 : 0.08);
  }
}

const streamOrigins = [[-1.18, 0.81], [1.21, 0.86], [0.68, -1.07], [-0.64, -1.08], [0.16, 0.12]] as const;
streamOrigins.forEach(([x, z], index) => {
  const color = index === 1 ? SIGNAL_YELLOW : index === 3 ? SIGNAL_RED : index % 2 === 0 ? SIGNAL_TEAL : SIGNAL_BLUE;
  const points: Point[] = [];
  for (let i = 0; i <= 40; i += 1) {
    const t = i / 40;
    const wave = Math.sin(t * Math.PI * 3 + index) * 0.2;
    points.push([x + wave, -1.57 + t * 3.17, z + Math.sin(t * Math.PI * 2) * 0.21]);
  }
  coreStreams.push({ color, points });
  stroke(color, 0.48)(points);
});

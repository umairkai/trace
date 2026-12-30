import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  Points,
  PointsMaterial,
  Scene,
  WebGLRenderer,
} from 'three';
import { CORE_CAMERA, CORE_SIZE, coreStrokes, coreStreams, coreSurfaces } from './coreModel';

const FRAME_INTERVAL = 1000 / 30;
const PACKETS_PER_STREAM = 5;

export function mountCore(host: HTMLElement, onFallback: () => void) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    powerPreference: 'low-power',
  });
  if (!context) return null;

  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  const scene = new Scene();
  const core = new Group();
  scene.add(core);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 50);

  // Batch line segments by color. Flat materials need neither lighting nor post-processing.
  coreStrokes.forEach(({ segments, color, opacity, fixed }) => {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(segments.flat(2), 3));
    (fixed ? scene : core).add(new LineSegments(geometry, new LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false })));
  });
  const surfaceBatches = new Map<string, { color: string; opacity: number; vertices: number[]; indices: number[] }>();
  for (const { corners, color, opacity } of coreSurfaces) {
    const key = `${color}:${opacity}`;
    const batch = surfaceBatches.get(key) ?? { color, opacity, vertices: [], indices: [] };
    const start = batch.vertices.length / 3;
    batch.vertices.push(...corners.flat());
    batch.indices.push(start, start + 2, start + 1, start, start + 3, start + 2);
    surfaceBatches.set(key, batch);
  }
  for (const { color, opacity, vertices, indices } of surfaceBatches.values()) {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
    geometry.setIndex(indices);
    core.add(new Mesh(geometry, new MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false })));
  }

  const packets = coreStreams.map(({ color }) => {
    const positions = new Float32BufferAttribute(new Float32Array(PACKETS_PER_STREAM * 3), 3);
    const geometry = new BufferGeometry().setAttribute('position', positions);
    const points = new Points(geometry, new PointsMaterial({ color, size: 3.2, sizeAttenuation: false, transparent: true, opacity: 0.93, depthWrite: false }));
    points.frustumCulled = false;
    points.renderOrder = 1;
    core.add(points);
    return positions;
  });

  let pointerX = 0;
  let pointerY = 0;
  let easedX = 0;
  let easedY = 0;
  let elapsed = 0;
  let lastFrame = 0;
  let lastRender = 0;
  let slowFrames = 0;
  let frame = 0;
  let playing = false;
  let failed = false;

  function draw() {
    const time = elapsed / 1000;
    const [x, y, z] = CORE_CAMERA;
    const orbit = Math.atan2(x, z) + Math.sin(time * 0.25) * 0.105 + easedX * 0.13;
    const radius = Math.hypot(x, z);
    camera.position.set(Math.sin(orbit) * radius, y + Math.sin(time * 0.32) * 0.37 + easedY * 0.55, Math.cos(orbit) * radius);
    camera.lookAt(0, 0, 0);

    core.position.y = Math.sin(time * 0.65) * 0.09;

    const cycle = time * 0.33;
    coreStreams.forEach(({ points }, stream) => {
      const positions = packets[stream];
      if (!positions) return;
      for (let i = 0; i < PACKETS_PER_STREAM; i += 1) {
        const progress = (cycle + i / PACKETS_PER_STREAM + stream * 0.115) % 1;
        const offset = progress * (points.length - 1);
        const index = Math.floor(offset);
        const start = points[index];
        const end = points[index + 1] ?? start;
        if (!start || !end) continue;
        const mix = offset - index;
        positions.setXYZ(i, start[0] + (end[0] - start[0]) * mix, start[1] + (end[1] - start[1]) * mix, start[2] + (end[2] - start[2]) * mix);
      }
      positions.needsUpdate = true;
    });
    renderer.render(scene, camera);
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = host;
    if (failed || !width || !height) return;
    const aspect = width / height;
    const half = CORE_SIZE / 2;
    camera.left = -half * Math.max(aspect, 1);
    camera.right = -camera.left;
    camera.bottom = -half * Math.max(1 / aspect, 1);
    camera.top = -camera.bottom;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5, Math.sqrt(850_000 / (width * height))));
    renderer.setSize(width, height, false);
    draw();
  }

  function fail() {
    failed = true;
    cancelAnimationFrame(frame);
    frame = 0;
    onFallback();
  }

  function tick(now: number) {
    const frameGap = lastFrame ? now - lastFrame : 0;
    elapsed += Math.min(frameGap, 100);
    lastFrame = now;
    if (now - lastRender >= FRAME_INTERVAL - 1) {
      const start = performance.now();
      easedX += (pointerX - easedX) * 0.09;
      easedY += (pointerY - easedY) * 0.09;
      draw();
      lastRender = now;
      if (elapsed > 1000) {
        const slow = frameGap > 65 || performance.now() - start > 25;
        slowFrames = slow ? slowFrames + 1 : 0;
        if (slowFrames >= 24) {
          fail();
          return;
        }
      }
    }
    frame = requestAnimationFrame(tick);
  }

  function syncPlayback() {
    if (!playing || document.hidden || failed) {
      cancelAnimationFrame(frame);
      frame = 0;
      lastFrame = 0;
    } else if (!frame) {
      frame = requestAnimationFrame(tick);
    }
  }

  function aim(event: PointerEvent) {
    if (event.pointerType !== 'mouse' || !playing) return;
    pointerX = event.clientX / window.innerWidth * 2 - 1;
    pointerY = 1 - event.clientY / window.innerHeight * 2;
  }

  host.append(canvas);
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  canvas.addEventListener('webglcontextlost', fail);
  document.addEventListener('visibilitychange', syncPlayback);
  window.addEventListener('pointermove', aim, { passive: true });

  return {
    setPlaying(value: boolean) {
      playing = value;
      syncPlayback();
    },
    dispose() {
      playing = false;
      syncPlayback();
      observer.disconnect();
      document.removeEventListener('visibilitychange', syncPlayback);
      window.removeEventListener('pointermove', aim);
      canvas.removeEventListener('webglcontextlost', fail);
      scene.traverse((item) => {
        if (item instanceof Mesh || item instanceof LineSegments || item instanceof Points) {
          item.geometry.dispose();
          item.material.dispose();
        }
      });
      renderer.dispose();
      if (!context.isContextLost()) renderer.forceContextLoss();
      canvas.remove();
    },
  };
}

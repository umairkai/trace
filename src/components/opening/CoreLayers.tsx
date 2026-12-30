import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  AdditiveBlending,
  BufferGeometry,
  CatmullRomCurve3,
  DoubleSide,
  EdgesGeometry,
  Float32BufferAttribute,
  type Group,
  LineBasicMaterial,
  type Mesh,
  type MeshBasicMaterial,
  Quaternion,
  ShaderMaterial,
  TubeGeometry,
  Vector3,
  BoxGeometry,
} from 'three';
import {
  CUBE_HALF,
  DATA_CONDUITS,
  GRID_Y,
  LAYER_BY_ID,
  type LayerId,
  PALETTE,
  PLATE_HALF,
  SOURCE_CODE_BARS,
  easeOutCubic,
  easeOutQuint,
  stageProgress,
  TIMELINE,
} from './coreSceneData';

interface SharedAnimProps {
  readonly elapsedRef: { current: number };
  readonly hoveredLayer: LayerId | null;
}

function getLayerEmphasis(id: LayerId, hoveredLayer: LayerId | null): number {
  if (hoveredLayer === null) return 1;
  return hoveredLayer === id ? 1.6 : 0.16;
}

/* -------------------------------------------------------------------------- */
/*  Technical Ground Grid (Custom Shader for crisp lines + radial fade)       */
/* -------------------------------------------------------------------------- */

export function TechnicalGrid({ elapsedRef }: { readonly elapsedRef: { current: number } }) {
  const matRef = useRef<ShaderMaterial | null>(null);

  const shader = useMemo(
    () =>
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: {
          uTime: { value: 0 },
          uReveal: { value: 0 },
          uMinorColor: { value: new Vector3(0.14, 0.24, 0.30) },
          uMajorColor: { value: new Vector3(0.26, 0.48, 0.68) },
          uAccentColor: { value: new Vector3(0.39, 0.79, 0.71) },
        },
        vertexShader: /* glsl */ `
          varying vec2 vWorldXZ;
          void main() {
            vec4 world = modelMatrix * vec4(position, 1.0);
            vWorldXZ = world.xz;
            gl_Position = projectionMatrix * viewMatrix * world;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uReveal;
          uniform vec3 uMinorColor;
          uniform vec3 uMajorColor;
          uniform vec3 uAccentColor;
          varying vec2 vWorldXZ;

          float gridLine(vec2 p, float stepSize, float width) {
            vec2 g = abs(fract(p / stepSize - 0.5) - 0.5) / fwidth(p / stepSize);
            float line = min(g.x, g.y);
            return 1.0 - min(line / width, 1.0);
          }

          void main() {
            float dist = length(vWorldXZ);
            float minor = gridLine(vWorldXZ, 0.72, 1.05);
            float major = gridLine(vWorldXZ, 2.88, 1.25);

            // Central datum crosshairs
            vec2 axisDist = abs(vWorldXZ) / max(fwidth(vWorldXZ), 0.0005);
            float axis = 1.0 - min(min(axisDist.x, axisDist.y) / 1.35, 1.0);

            // Expanding emergence reveal from center
            float maxRadius = mix(0.2, 19.0, uReveal);
            float revealMask = smoothstep(maxRadius + 1.4, maxRadius - 2.2, dist);
            float radialFade = smoothstep(18.5, 2.6, dist);

            // Subtle sonar calibration pulse traveling outward
            float pulseRadius = mod(uTime * 1.9, 14.0);
            float pulse = smoothstep(0.65, 0.0, abs(dist - pulseRadius)) * (1.0 - pulseRadius / 14.0) * 0.45 * uReveal;

            // Core footprint halo right under cube
            float halo = smoothstep(4.6, 0.6, dist) * 0.28 * uReveal;

            vec3 color = uMinorColor * minor * 0.55
                       + uMajorColor * major * 0.85
                       + uAccentColor * axis * 0.55
                       + uAccentColor * pulse * (0.28 + major * 0.7 + minor * 0.4)
                       + vec3(0.06, 0.20, 0.28) * halo;

            float alpha = (minor * 0.34 + major * 0.52 + axis * 0.5 + pulse * 0.42 + halo * 0.45)
                          * revealMask * radialFade;

            gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.92));
          }
        `,
      }),
    [],
  );

  useFrame(() => {
    const t = elapsedRef.current;
    const reveal = easeOutQuint(stageProgress(t, TIMELINE.gridStart, TIMELINE.gridEnd));
    if (matRef.current) {
      matRef.current.uniforms.uTime!.value = t;
      matRef.current.uniforms.uReveal!.value = reveal;
    }
  });

  return (
    <mesh position={[0, GRID_Y, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={-2}>
      <planeGeometry args={[42, 42, 1, 1]} />
      <primitive object={shader} ref={matRef} attach="material" />
    </mesh>
  );
}

/* -------------------------------------------------------------------------- */
/*  Wireframe Containment Cube + Corner Brackets + Base Calibration Ring      */
/* -------------------------------------------------------------------------- */

export function ContainmentCube({ elapsedRef }: { readonly elapsedRef: { current: number } }) {
  const railRefs = useRef<(Mesh | null)[]>([]);
  const bracketGroupRef = useRef<Group | null>(null);
  const ringRef = useRef<Group | null>(null);
  const glassMatRef = useRef<MeshBasicMaterial | null>(null);
  const tickMatRef = useRef<LineBasicMaterial | null>(null);

  const edgeSpecs = useMemo(() => {
    const h = CUBE_HALF;
    const len = h * 2;
    const thickness = 0.022;
    const specs: {
      pos: [number, number, number];
      scale: [number, number, number];
      axis: 'x' | 'y' | 'z';
      delay: number;
    }[] = [];

    // 4 vertical pillars
    let i = 0;
    for (const x of [-h, h]) {
      for (const z of [-h, h]) {
        specs.push({ pos: [x, 0, z], scale: [thickness, len, thickness], axis: 'y', delay: i * 0.04 });
        i += 1;
      }
    }
    // 4 horizontal X rails
    for (const y of [-h, h]) {
      for (const z of [-h, h]) {
        specs.push({ pos: [0, y, z], scale: [len, thickness, thickness], axis: 'x', delay: 0.14 + (y > 0 ? 0.08 : 0) });
      }
    }
    // 4 horizontal Z rails
    for (const y of [-h, h]) {
      for (const x of [-h, h]) {
        specs.push({ pos: [x, y, 0], scale: [thickness, thickness, len], axis: 'z', delay: 0.22 + (y > 0 ? 0.08 : 0) });
      }
    }
    return specs;
  }, []);

  const cornerBrackets = useMemo(() => {
    const h = CUBE_HALF + 0.04;
    const arm = 0.34;
    const t = 0.036;
    const items: { pos: [number, number, number]; size: [number, number, number] }[] = [];
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          items.push({ pos: [sx * (h - arm / 2), sy * h, sz * h], size: [arm, t, t] });
          items.push({ pos: [sx * h, sy * (h - arm / 2), sz * h], size: [t, arm, t] });
          items.push({ pos: [sx * h, sy * h, sz * (h - arm / 2)], size: [t, t, arm] });
        }
      }
    }
    return items;
  }, []);

  const scaleTickGeometry = useMemo(() => {
    const verts: number[] = [];
    const h = CUBE_HALF;
    const count = 16;
    for (let i = 1; i < count; i += 1) {
      const f = -h + (i / count) * h * 2;
      const tick = i % 4 === 0 ? 0.18 : 0.09;
      // Front-bottom ruler ticks
      verts.push(f, -h, h + 0.01, f, -h + tick, h + 0.01);
      // Right-top ruler ticks
      verts.push(h + 0.01, h, f, h + 0.01, h - tick, f);
      // Left-vertical ruler ticks
      verts.push(-h - 0.01, f, h, -h - 0.01 + tick, f, h);
    }
    // Vertical anchor struts down to technical grid
    for (const x of [-h, h]) {
      for (const z of [-h, h]) {
        verts.push(x, -h, z, x, GRID_Y + 0.02, z);
      }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(verts, 3));
    return geo;
  }, []);

  const outerRingGeo = useMemo(() => {
    const verts: number[] = [];
    const r = 3.56;
    const segs = 48;
    for (let i = 0; i < segs; i += 1) {
      if (i % 6 === 5) continue; // dashed precision reticle
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 0.72) / segs) * Math.PI * 2;
      verts.push(Math.cos(a0) * r, 0, Math.sin(a0) * r, Math.cos(a1) * r, 0, Math.sin(a1) * r);
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(verts, 3));
    return geo;
  }, []);

  useFrame(() => {
    const t = elapsedRef.current;
    edgeSpecs.forEach((spec, idx) => {
      const mesh = railRefs.current[idx];
      if (!mesh) return;
      const p = easeOutQuint(stageProgress(t, TIMELINE.cubeStart + spec.delay, TIMELINE.cubeEnd - 0.25 + spec.delay));
      mesh.visible = p > 0.005;
      if (spec.axis === 'x') mesh.scale.set(spec.scale[0] * p, spec.scale[1], spec.scale[2]);
      else if (spec.axis === 'y') mesh.scale.set(spec.scale[0], spec.scale[1] * p, spec.scale[2]);
      else mesh.scale.set(spec.scale[0], spec.scale[1], spec.scale[2] * p);
    });

    const bracketP = easeOutCubic(stageProgress(t, TIMELINE.cubeStart + 0.35, TIMELINE.cubeEnd + 0.1));
    if (bracketGroupRef.current) {
      const spread = 1.14 - bracketP * 0.14;
      bracketGroupRef.current.scale.setScalar(spread);
      bracketGroupRef.current.visible = bracketP > 0.01;
    }

    if (glassMatRef.current) {
      glassMatRef.current.opacity = 0.045 * easeOutCubic(stageProgress(t, TIMELINE.cubeStart + 0.4, TIMELINE.cubeEnd + 0.2));
    }

    if (tickMatRef.current) {
      tickMatRef.current.opacity = 0.42 * easeOutCubic(stageProgress(t, TIMELINE.cubeStart + 0.5, TIMELINE.cubeEnd + 0.2));
    }

    if (ringRef.current) {
      const rp = easeOutCubic(stageProgress(t, TIMELINE.gridStart + 0.35, TIMELINE.cubeEnd));
      ringRef.current.scale.setScalar(0.75 + 0.25 * rp);
      ringRef.current.rotation.y = t * 0.06;
    }
  });

  return (
    <group>
      {/* 12 assembling structural wireframe rails */}
      {edgeSpecs.map((spec, idx) => (
        <mesh
          key={`rail-${idx}`}
          ref={(el) => {
            railRefs.current[idx] = el;
          }}
          position={spec.pos}
          scale={spec.scale}
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshBasicMaterial
            color={PALETTE.cagePrimary}
            transparent
            opacity={0.78}
            depthWrite={false}
          />
        </mesh>
      ))}

      {/* Subtle holographic glass shell */}
      <mesh>
        <boxGeometry args={[CUBE_HALF * 2 - 0.02, CUBE_HALF * 2 - 0.02, CUBE_HALF * 2 - 0.02]} />
        <meshBasicMaterial
          ref={glassMatRef}
          color={PALETTE.cageGlass}
          transparent
          opacity={0}
          depthWrite={false}
          side={DoubleSide}
        />
      </mesh>

      {/* Luminous corner lock brackets */}
      <group ref={bracketGroupRef}>
        {cornerBrackets.map((b, idx) => (
          <mesh key={`brk-${idx}`} position={b.pos}>
            <boxGeometry args={b.size} />
            <meshBasicMaterial color={PALETTE.cageCorner} transparent opacity={0.94} />
          </mesh>
        ))}
      </group>

      {/* Calibration ticks & anchor struts */}
      <lineSegments geometry={scaleTickGeometry}>
        <lineBasicMaterial
          ref={tickMatRef}
          color={PALETTE.cageDetail}
          transparent
          opacity={0}
          depthWrite={false}
        />
      </lineSegments>

      {/* Hovering base precision calibration reticle */}
      <group ref={ringRef} position={[0, GRID_Y + 0.06, 0]}>
        <lineSegments geometry={outerRingGeo}>
          <lineBasicMaterial
            color={PALETTE.teal}
            transparent
            opacity={0.34}
            depthWrite={false}
          />
        </lineSegments>
      </group>
    </group>
  );
}

/* -------------------------------------------------------------------------- */
/*  Shared Holographic Plate Frame                                            */
/* -------------------------------------------------------------------------- */

function LayerPlate({
  color,
  fillOpacity,
  emphasis,
}: {
  readonly color: string;
  readonly fillOpacity: number;
  readonly emphasis: number;
}) {
  const borderGeo = useMemo(() => {
    const b = new BoxGeometry(PLATE_HALF * 2, 0.032, PLATE_HALF * 2);
    const e = new EdgesGeometry(b);
    b.dispose();
    return e;
  }, []);

  const gridGeo = useMemo(() => {
    const verts: number[] = [];
    const inner = PLATE_HALF - 0.08;
    const step = (inner * 2) / 6;
    for (let i = 1; i < 6; i += 1) {
      const p = -inner + i * step;
      verts.push(p, 0, -inner, p, 0, inner);
      verts.push(-inner, 0, p, inner, 0, p);
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(verts, 3));
    return geo;
  }, []);

  return (
    <group>
      <mesh>
        <boxGeometry args={[PLATE_HALF * 2, 0.022, PLATE_HALF * 2]} />
        <meshBasicMaterial
          color={color}
          transparent
          opacity={Math.min(0.24, fillOpacity * emphasis)}
          depthWrite={false}
        />
      </mesh>
      <lineSegments geometry={borderGeo}>
        <lineBasicMaterial
          color={color}
          transparent
          opacity={Math.min(1, 0.85 * emphasis)}
          depthWrite={false}
        />
      </lineSegments>
      <lineSegments geometry={gridGeo} position={[0, 0.014, 0]}>
        <lineBasicMaterial
          color={color}
          transparent
          opacity={Math.min(0.55, 0.2 * emphasis)}
          depthWrite={false}
        />
      </lineSegments>
    </group>
  );
}

/* -------------------------------------------------------------------------- */
/*  Layer 04: Source Code                                                     */
/* -------------------------------------------------------------------------- */

function SourceCodeLayer({ elapsedRef, hoveredLayer }: SharedAnimProps) {
  const groupRef = useRef<Group | null>(null);
  const cursorRef = useRef<Mesh | null>(null);
  const spec = LAYER_BY_ID.source;
  const emphasis = getLayerEmphasis('source', hoveredLayer);

  useFrame(() => {
    const t = elapsedRef.current;
    const sep = easeOutCubic(stageProgress(t, TIMELINE.layersStart + 0.16, TIMELINE.layersEnd));
    if (groupRef.current) {
      groupRef.current.position.y = sep * spec.targetY + Math.sin(t * 0.85 + 1.2) * 0.022 * sep;
      groupRef.current.scale.setScalar(0.84 + 0.16 * sep);
      groupRef.current.visible = sep > 0.01;
    }
    if (cursorRef.current) {
      // Glide execution cursor line-by-line across the 8 code rows
      const rowFloat = (t * 0.82) % SOURCE_CODE_BARS.length;
      const rowIndex = Math.floor(rowFloat);
      cursorRef.current.position.z = -1.16 + rowIndex * 0.33;
    }
  });

  return (
    <group ref={groupRef}>
      <LayerPlate color={spec.color} fillOpacity={0.08} emphasis={emphasis} />

      {/* Faint gutter divider */}
      <mesh position={[-1.08, 0.024, 0]}>
        <boxGeometry args={[0.014, 0.01, 2.75]} />
        <meshBasicMaterial color={PALETTE.teal} transparent opacity={0.34 * emphasis} />
      </mesh>

      {/* Active sweeping execution cursor bar */}
      <mesh ref={cursorRef} position={[0.04, 0.032, -1.16]}>
        <boxGeometry args={[2.86, 0.018, 0.24]} />
        <meshBasicMaterial
          color={PALETTE.teal}
          transparent
          opacity={Math.min(0.42, 0.24 * emphasis)}
          blending={AdditiveBlending}
          depthWrite={false}
        />
      </mesh>

      {/* Indented abstract Python syntax bars */}
      {SOURCE_CODE_BARS.map((bar) => {
        const z = -1.16 + bar.row * 0.33;
        let xCursor = -0.92 + bar.indent * 0.34;
        return (
          <group key={`row-${bar.row}`}>
            {/* Gutter line-number tick */}
            <mesh position={[-1.26, 0.03, z]}>
              <boxGeometry args={[0.14, 0.018, 0.06]} />
              <meshBasicMaterial color={PALETTE.blueSoft} transparent opacity={0.48 * emphasis} />
            </mesh>
            {bar.segments.map((seg, sIdx) => {
              const cx = xCursor + seg.width / 2;
              xCursor += seg.width + 0.1;
              return (
                <mesh key={`seg-${bar.row}-${sIdx}`} position={[cx, 0.038, z]}>
                  <boxGeometry args={[seg.width, 0.028, 0.095]} />
                  <meshBasicMaterial
                    color={seg.color}
                    transparent
                    opacity={Math.min(0.98, 0.8 * emphasis)}
                  />
                </mesh>
              );
            })}
          </group>
        );
      })}
    </group>
  );
}

/* -------------------------------------------------------------------------- */
/*  Layer 03: Expression Tree (Elevated 3D AST)                               */
/* -------------------------------------------------------------------------- */

function ExpressionTreeLayer({ elapsedRef, hoveredLayer }: SharedAnimProps) {
  const groupRef = useRef<Group | null>(null);
  const pulseRingRef = useRef<Mesh | null>(null);
  const rootNodeRef = useRef<Mesh | null>(null);
  const spec = LAYER_BY_ID.ast;
  const emphasis = getLayerEmphasis('ast', hoveredLayer);

  const tree = useMemo(() => {
    const root = new Vector3(0, 0.56, -0.52);
    const leftOp = new Vector3(-0.78, 0.3, 0.08);
    const rightOp = new Vector3(0.76, 0.3, 0.08);
    const leaves = [
      new Vector3(-1.18, 0.08, 0.86),
      new Vector3(-0.38, 0.08, 0.92),
      new Vector3(0.42, 0.08, 0.92),
      new Vector3(1.16, 0.08, 0.84),
    ];
    const up = new Vector3(0, 1, 0);
    const rawLinks: [Vector3, Vector3, string][] = [
      [root, leftOp, PALETTE.teal],
      [root, rightOp, PALETTE.blue],
      [leftOp, leaves[0]!, PALETTE.teal],
      [leftOp, leaves[1]!, PALETTE.blueSoft],
      [rightOp, leaves[2]!, PALETTE.graphite],
      [rightOp, leaves[3]!, PALETTE.yellow],
    ];
    const links = rawLinks.map(([a, b, color]) => {
      const mid = new Vector3().addVectors(a, b).multiplyScalar(0.5);
      const dir = new Vector3().subVectors(b, a);
      const len = dir.length();
      const quat = new Quaternion().setFromUnitVectors(up, dir.clone().normalize());
      return { mid, len, quat, color };
    });
    return { root, leftOp, rightOp, leaves, links };
  }, []);

  useFrame(() => {
    const t = elapsedRef.current;
    const sep = easeOutCubic(stageProgress(t, TIMELINE.layersStart + 0.08, TIMELINE.layersEnd - 0.08));
    if (groupRef.current) {
      groupRef.current.position.y = sep * spec.targetY + Math.sin(t * 0.95 + 0.4) * 0.024 * sep;
      groupRef.current.scale.setScalar(0.84 + 0.16 * sep);
      groupRef.current.visible = sep > 0.01;
    }
    if (rootNodeRef.current) {
      rootNodeRef.current.rotation.y = t * 0.65;
      rootNodeRef.current.rotation.x = t * 0.32;
    }
    if (pulseRingRef.current) {
      const p = (t * 0.72) % 1;
      pulseRingRef.current.scale.setScalar(0.6 + p * 1.45);
      const mat = pulseRingRef.current.material as MeshBasicMaterial;
      mat.opacity = (1 - p) * 0.55 * emphasis;
    }
  });

  return (
    <group ref={groupRef}>
      <LayerPlate color={spec.color} fillOpacity={0.075} emphasis={emphasis} />

      {/* Connecting AST branches */}
      {tree.links.map((link, idx) => (
        <mesh key={`link-${idx}`} position={link.mid} quaternion={link.quat}>
          <cylinderGeometry args={[0.019, 0.019, link.len, 6]} />
          <meshBasicMaterial color={link.color} transparent opacity={Math.min(1, 0.88 * emphasis)} />
        </mesh>
      ))}

      {/* Root operator node + expanding evaluation pulse ring */}
      <mesh ref={rootNodeRef} position={tree.root}>
        <octahedronGeometry args={[0.21, 0]} />
        <meshBasicMaterial color={PALETTE.tealHot} transparent opacity={Math.min(1, 0.94 * emphasis)} />
      </mesh>
      <mesh ref={pulseRingRef} position={tree.root} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.24, 0.29, 28]} />
        <meshBasicMaterial
          color={PALETTE.yellow}
          transparent
          opacity={0.45}
          side={DoubleSide}
          blending={AdditiveBlending}
          depthWrite={false}
        />
      </mesh>

      {/* Intermediate operator nodes */}
      {[tree.leftOp, tree.rightOp].map((pos, idx) => (
        <mesh key={`op-${idx}`} position={pos} rotation={[0, Math.PI / 4, 0]}>
          <boxGeometry args={[0.26, 0.14, 0.26]} />
          <meshBasicMaterial color={PALETTE.red} transparent opacity={Math.min(1, 0.88 * emphasis)} />
        </mesh>
      ))}

      {/* Leaf operand nodes sitting on plate pedestals */}
      {tree.leaves.map((pos, idx) => (
        <group key={`leaf-${idx}`} position={pos}>
          <mesh>
            <boxGeometry args={[0.28, 0.12, 0.28]} />
            <meshBasicMaterial
              color={idx % 3 === 0 ? PALETTE.teal : PALETTE.blueSoft}
              transparent
              opacity={Math.min(1, 0.85 * emphasis)}
            />
          </mesh>
          <mesh position={[0, -0.055, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.19, 0.24, 4]} />
            <meshBasicMaterial
              color={idx === 2 ? PALETTE.yellow : idx % 3 === 0 ? PALETTE.teal : PALETTE.blue}
              transparent
              opacity={0.45 * emphasis}
              side={DoubleSide}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
}

/* -------------------------------------------------------------------------- */
/*  Layer 02: Call Stack Cascade                                              */
/* -------------------------------------------------------------------------- */

function CallStackLayer({ elapsedRef, hoveredLayer }: SharedAnimProps) {
  const groupRef = useRef<Group | null>(null);
  const topFrameRef = useRef<Group | null>(null);
  const spec = LAYER_BY_ID.stack;
  const emphasis = getLayerEmphasis('stack', hoveredLayer);

  const frameBorderGeo = useMemo(() => {
    const b = new BoxGeometry(1.96, 0.055, 1.24);
    const e = new EdgesGeometry(b);
    b.dispose();
    return e;
  }, []);

  useFrame(() => {
    const t = elapsedRef.current;
    const sep = easeOutCubic(stageProgress(t, TIMELINE.layersStart + 0.04, TIMELINE.layersEnd - 0.14));
    if (groupRef.current) {
      groupRef.current.position.y = sep * spec.targetY + Math.sin(t * 0.78 + 2.1) * 0.02 * sep;
      groupRef.current.scale.setScalar(0.84 + 0.16 * sep);
      groupRef.current.visible = sep > 0.01;
    }
    if (topFrameRef.current) {
      topFrameRef.current.position.y = 0.44 + Math.sin(t * 1.9) * 0.045;
    }
  });

  const frames = [0, 1, 2, 3];

  return (
    <group ref={groupRef}>
      <LayerPlate color={spec.color} fillOpacity={0.075} emphasis={emphasis} />

      {frames.map((i) => {
        const isTop = i === frames.length - 1;
        const x = -0.34 + i * 0.22;
        const y = 0.11 + i * 0.11;
        const z = -0.22 + i * 0.15;
        const frameColor = isTop ? PALETTE.teal : PALETTE.blue;
        return (
          <group
            key={`frame-${i}`}
            ref={isTop ? topFrameRef : null}
            position={[x, y, z]}
          >
            <mesh>
              <boxGeometry args={[1.96, 0.048, 1.24]} />
              <meshBasicMaterial
                color={frameColor}
                transparent
                opacity={Math.min(0.32, (isTop ? 0.2 : 0.11) * emphasis)}
                depthWrite={false}
              />
            </mesh>
            <lineSegments geometry={frameBorderGeo}>
              <lineBasicMaterial
                color={isTop ? PALETTE.tealHot : PALETTE.blueSoft}
                transparent
                opacity={Math.min(1, (isTop ? 0.96 : 0.68) * emphasis)}
                depthWrite={false}
              />
            </lineSegments>
            {/* Miniature signature & parameter slots on each frame */}
            <mesh position={[-0.48, 0.032, -0.36]}>
              <boxGeometry args={[0.66, 0.016, 0.11]} />
              <meshBasicMaterial
                color={isTop ? PALETTE.tealHot : PALETTE.blueSoft}
                transparent
                opacity={0.78 * emphasis}
              />
            </mesh>
            <mesh position={[0.48, 0.032, -0.36]}>
              <boxGeometry args={[0.42, 0.016, 0.1]} />
              <meshBasicMaterial
                color={PALETTE.teal}
                transparent
                opacity={(isTop ? 0.92 : 0.52) * emphasis}
              />
            </mesh>
            <mesh position={[-0.25, 0.032, 0.1]}>
              <boxGeometry args={[1.08, 0.014, 0.06]} />
              <meshBasicMaterial
                color={PALETTE.blue}
                transparent
                opacity={0.4 * emphasis}
              />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

/* -------------------------------------------------------------------------- */
/*  Layer 01: Object Memory (Heap List, Tuple, Dict, Object Cycle)            */
/* -------------------------------------------------------------------------- */

function ObjectMemoryLayer({ elapsedRef, hoveredLayer }: SharedAnimProps) {
  const groupRef = useRef<Group | null>(null);
  const hotCellRef = useRef<Mesh | null>(null);
  const spec = LAYER_BY_ID.memory;
  const emphasis = getLayerEmphasis('memory', hoveredLayer);

  const cycleTubeGeo = useMemo(() => {
    const curve = new CatmullRomCurve3(
      [
        new Vector3(0.42, 0.17, 0.72),
        new Vector3(1.06, 0.25, 1.12),
        new Vector3(1.32, 0.17, 0.62),
        new Vector3(0.95, 0.17, 0.22),
        new Vector3(0.46, 0.17, 0.62),
      ],
      false,
    );
    return new TubeGeometry(curve, 36, 0.018, 6, false);
  }, []);

  useFrame(() => {
    const t = elapsedRef.current;
    const sep = easeOutCubic(stageProgress(t, TIMELINE.layersStart, TIMELINE.layersEnd - 0.2));
    if (groupRef.current) {
      groupRef.current.position.y = sep * spec.targetY + Math.sin(t * 0.72) * 0.018 * sep;
      groupRef.current.scale.setScalar(0.84 + 0.16 * sep);
      groupRef.current.visible = sep > 0.01;
    }
    if (hotCellRef.current) {
      hotCellRef.current.position.y = 0.14 + Math.sin(t * 2.4) * 0.035;
    }
  });

  return (
    <group ref={groupRef}>
      <LayerPlate color={spec.color} fillOpacity={0.075} emphasis={emphasis} />

      {/* Indexed mutable list array */}
      {[0, 1, 2, 3].map((i) => {
        const isHot = i === 2;
        return (
          <mesh
            key={`list-cell-${i}`}
            ref={isHot ? hotCellRef : null}
            position={[-1.08 + i * 0.44, isHot ? 0.14 : 0.08, -0.78]}
          >
            <boxGeometry args={[0.36, isHot ? 0.22 : 0.13, 0.44]} />
            <meshBasicMaterial
              color={isHot ? PALETTE.yellow : PALETTE.teal}
              transparent
              opacity={Math.min(1, (isHot ? 0.88 : 0.42) * emphasis)}
            />
          </mesh>
        );
      })}

      {/* Dict key-value pairs */}
      {[0, 1].map((row) => (
        <group key={`dict-row-${row}`} position={[-0.78, 0.09, 0.26 + row * 0.56]}>
          <mesh position={[-0.28, 0, 0]}>
            <boxGeometry args={[0.42, 0.12, 0.34]} />
            <meshBasicMaterial color={PALETTE.blue} transparent opacity={0.62 * emphasis} />
          </mesh>
          <mesh position={[0.26, 0, 0]}>
            <boxGeometry args={[0.42, 0.12, 0.34]} />
            <meshBasicMaterial color={PALETTE.teal} transparent opacity={0.55 * emphasis} />
          </mesh>
          <mesh position={[-0.01, 0.02, 0]}>
            <boxGeometry args={[0.14, 0.02, 0.04]} />
            <meshBasicMaterial color={PALETTE.yellow} transparent opacity={0.9 * emphasis} />
          </mesh>
        </group>
      ))}

      {/* Object instance nodes + circular reference loop */}
      <mesh position={[0.42, 0.16, 0.68]}>
        <cylinderGeometry args={[0.24, 0.24, 0.24, 6]} />
        <meshBasicMaterial color={PALETTE.teal} transparent opacity={0.68 * emphasis} />
      </mesh>
      <mesh position={[0.92, 0.16, 0.18]}>
        <cylinderGeometry args={[0.2, 0.2, 0.22, 6]} />
        <meshBasicMaterial color={PALETTE.blue} transparent opacity={0.62 * emphasis} />
      </mesh>
      <mesh geometry={cycleTubeGeo}>
        <meshBasicMaterial
          color={PALETTE.blue}
          transparent
          opacity={Math.min(1, 0.88 * emphasis)}
          depthWrite={false}
          blending={AdditiveBlending}
        />
      </mesh>

      {/* Pair of immutable tuple blocks */}
      {[0, 1].map((i) => (
        <mesh key={`tuple-${i}`} position={[0.74 + i * 0.42, 0.08, -0.78]}>
          <boxGeometry args={[0.32, 0.1, 0.32]} />
          <meshBasicMaterial
            color={PALETTE.blueSoft}
            wireframe
            transparent
            opacity={0.78 * emphasis}
          />
        </mesh>
      ))}
    </group>
  );
}

/* -------------------------------------------------------------------------- */
/*  Data Streams & Luminous Signal Packets                                    */
/* -------------------------------------------------------------------------- */

export function DataStreams({ elapsedRef }: { readonly elapsedRef: { current: number } }) {
  const pulseRefs = useRef<(Mesh | null)[][]>([]);
  const railMats = useRef<(MeshBasicMaterial | null)[]>([]);

  const curves = useMemo(
    () =>
      DATA_CONDUITS.map((conduit) => ({
        ...conduit,
        curve: new CatmullRomCurve3(
          conduit.points.map(([x, y, z]) => new Vector3(x, y, z)),
        ),
      })),
    [],
  );

  const PACKETS_PER_CONDUIT = 3;

  useFrame(() => {
    const t = elapsedRef.current;
    const activeP = easeOutCubic(stageProgress(t, TIMELINE.streamsStart, TIMELINE.streamsEnd));

    curves.forEach((item, cIdx) => {
      const mat = railMats.current[cIdx];
      if (mat) {
        mat.opacity = 0.22 * activeP;
      }

      const row = pulseRefs.current[cIdx];
      if (!row) return;
      for (let pIdx = 0; pIdx < PACKETS_PER_CONDUIT; pIdx += 1) {
        const mesh = row[pIdx];
        if (!mesh) continue;
        if (activeP < 0.05) {
          mesh.visible = false;
          continue;
        }
        mesh.visible = true;
        const raw = (t * item.speed + item.phase + pIdx / PACKETS_PER_CONDUIT) % 1;
        const u = item.direction === 1 ? raw : 1 - raw;
        const pos = item.curve.getPointAt(u);
        mesh.position.copy(pos);
        const tangent = item.curve.getTangentAt(u);
        mesh.lookAt(pos.clone().add(tangent));
        const edgeFade = Math.sin(raw * Math.PI);
        mesh.scale.set(0.9, 0.9, 0.8 + edgeFade * 1.4);
      }
    });
  });

  return (
    <group>
      {curves.map((item, cIdx) => (
        <group key={item.id}>
          <mesh>
            <tubeGeometry args={[item.curve, 36, 0.011, 5, false]} />
            <meshBasicMaterial
              ref={(el) => {
                railMats.current[cIdx] = el;
              }}
              color={item.color}
              transparent
              opacity={0}
              depthWrite={false}
              blending={AdditiveBlending}
            />
          </mesh>

          {Array.from({ length: PACKETS_PER_CONDUIT }).map((_, pIdx) => (
            <mesh
              key={`pkt-${item.id}-${pIdx}`}
              ref={(el) => {
                if (!pulseRefs.current[cIdx]) pulseRefs.current[cIdx] = [];
                pulseRefs.current[cIdx]![pIdx] = el;
              }}
              visible={false}
            >
              <sphereGeometry args={[0.052, 8, 8]} />
              <meshBasicMaterial
                color={item.color}
                transparent
                opacity={0.95}
                depthWrite={false}
                blending={AdditiveBlending}
              />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  );
}

/* -------------------------------------------------------------------------- */
/*  Subtle Atmospheric Dust / Telemetry Motes                                 */
/* -------------------------------------------------------------------------- */

export function AmbientMotes({ elapsedRef }: { readonly elapsedRef: { current: number } }) {
  const groupRef = useRef<Group | null>(null);

  const { tealGeo, yellowGeo } = useMemo(() => {
    const teal: number[] = [];
    const yellow: number[] = [];
    const count = 96;
    for (let i = 0; i < count; i += 1) {
      // Deterministic golden-ratio spiral distribution
      const angle = i * 2.3999632;
      const radius = 3.9 + ((i * 37) % 100) / 14;
      const y = -2.5 + ((i * 53) % 100) / 17.5;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      if (i % 5 === 0) yellow.push(x, y, z);
      else teal.push(x, y, z);
    }
    const cGeo = new BufferGeometry();
    cGeo.setAttribute('position', new Float32BufferAttribute(teal, 3));
    const pGeo = new BufferGeometry();
    pGeo.setAttribute('position', new Float32BufferAttribute(yellow, 3));
    return { tealGeo: cGeo, yellowGeo: pGeo };
  }, []);

  useFrame(() => {
    if (groupRef.current) {
      groupRef.current.rotation.y = elapsedRef.current * 0.018;
    }
  });

  return (
    <group ref={groupRef}>
      <points geometry={tealGeo}>
        <pointsMaterial
          color={PALETTE.teal}
          size={0.055}
          sizeAttenuation
          transparent
          opacity={0.42}
          depthWrite={false}
          blending={AdditiveBlending}
        />
      </points>
      <points geometry={yellowGeo}>
        <pointsMaterial
          color={PALETTE.yellow}
          size={0.05}
          sizeAttenuation
          transparent
          opacity={0.34}
          depthWrite={false}
          blending={AdditiveBlending}
        />
      </points>
    </group>
  );
}

/* -------------------------------------------------------------------------- */
/*  Complete Layered Core Assembly                                            */
/* -------------------------------------------------------------------------- */

export function CoreAssembly({ elapsedRef, hoveredLayer }: SharedAnimProps) {
  return (
    <group>
      <ContainmentCube elapsedRef={elapsedRef} />
      <ObjectMemoryLayer elapsedRef={elapsedRef} hoveredLayer={hoveredLayer} />
      <CallStackLayer elapsedRef={elapsedRef} hoveredLayer={hoveredLayer} />
      <ExpressionTreeLayer elapsedRef={elapsedRef} hoveredLayer={hoveredLayer} />
      <SourceCodeLayer elapsedRef={elapsedRef} hoveredLayer={hoveredLayer} />
      <DataStreams elapsedRef={elapsedRef} />
      <AmbientMotes elapsedRef={elapsedRef} />
    </group>
  );
}

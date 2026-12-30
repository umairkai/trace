import { Component, type ReactNode, useEffect, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { PerspectiveCamera, Vector3 } from 'three';
import { CoreAssembly, TechnicalGrid } from './CoreLayers';
import {
  HANDOFF_MS,
  type LayerId,
  PALETTE,
  TIMELINE,
  easeInOutCubic,
} from './coreSceneData';

interface ErrorBoundaryState {
  readonly hasError: boolean;
}

class CanvasErrorBoundary extends Component<
  { readonly children: ReactNode; readonly onError: () => void },
  ErrorBoundaryState
> {
  public override state: ErrorBoundaryState = { hasError: false };

  public static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  public override componentDidCatch(): void {
    this.props.onError();
  }

  public override render(): ReactNode {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

interface SceneControllerProps {
  readonly elapsedRef: { current: number };
  readonly playing: boolean;
  readonly leaving: boolean;
  readonly reducedMotion: boolean;
  readonly hoveredLayer: LayerId | null;
  readonly isDesktop: boolean;
  readonly onUiReveal: () => void;
}

function SceneRig({
  elapsedRef,
  playing,
  leaving,
  reducedMotion,
  hoveredLayer,
  isDesktop,
  onUiReveal,
}: SceneControllerProps) {
  const { camera, size, gl } = useThree();
  const pointerRef = useRef({ x: 0, y: 0 });
  const easedRef = useRef({ x: 0, y: 0 });
  const leaveProgressRef = useRef(0);
  const revealedRef = useRef(reducedMotion);
  const lookTargetRef = useRef(new Vector3());

  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || reducedMotion) return;
      pointerRef.current.x = (event.clientX / window.innerWidth) * 2 - 1;
      pointerRef.current.y = 1 - (event.clientY / window.innerHeight) * 2;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => window.removeEventListener('pointermove', onPointerMove);
  }, [reducedMotion]);

  // Trigger instant reveal under reduced motion
  useEffect(() => {
    if (reducedMotion) {
      elapsedRef.current = TIMELINE.completeAt + 2;
      if (!revealedRef.current) {
        revealedRef.current = true;
        onUiReveal();
      }
    }
  }, [reducedMotion, elapsedRef, onUiReveal]);

  // Keep camera framed nicely across desktop and mobile portrait viewports
  useEffect(() => {
    if (camera instanceof PerspectiveCamera) {
      camera.aspect = size.width / Math.max(1, size.height);
      camera.updateProjectionMatrix();
    }
  }, [camera, size.width, size.height]);

  useFrame((_state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);

    if (playing && !reducedMotion && !leaving) {
      elapsedRef.current += dt;
    }

    if (!revealedRef.current && elapsedRef.current >= TIMELINE.uiRevealAt) {
      revealedRef.current = true;
      onUiReveal();
    }

    if (leaving && !reducedMotion) {
      leaveProgressRef.current = Math.min(1, leaveProgressRef.current + dt / (HANDOFF_MS / 1000));
    } else if (!leaving) {
      leaveProgressRef.current = 0;
    }

    // Damp pointer parallax smoothly
    const damp = 1 - Math.exp(-dt * 4.2);
    easedRef.current.x += (pointerRef.current.x - easedRef.current.x) * damp;
    easedRef.current.y += (pointerRef.current.y - easedRef.current.y) * damp;

    const t = elapsedRef.current;
    const baseAngle = Math.PI * 0.22; // crisp isometric-inspired 3/4 view
    const drift = reducedMotion ? 0 : Math.sin(t * 0.21) * 0.14;
    const orbitAngle = baseAngle + drift + easedRef.current.x * (reducedMotion ? 0 : 0.15);

    // Responsive distance & horizontal framing so the full cube dominates without clipping
    const baseDist = isDesktop ? 15.6 : 23.5;
    const baseHeight = isDesktop ? 6.6 : 8.2;
    const baseTargetX = isDesktop ? -1.45 : 0;
    const baseTargetY = isDesktop ? -0.18 : -1.85;

    const restX = Math.sin(orbitAngle) * baseDist;
    const restY = baseHeight + (reducedMotion ? 0 : Math.sin(t * 0.28) * 0.28) + easedRef.current.y * (reducedMotion ? 0 : 0.65);
    const restZ = Math.cos(orbitAngle) * baseDist;

    // Dramatic dive into the computational core on "Initialize workspace"
    const dive = easeInOutCubic(leaveProgressRef.current);
    const diveX = 0.0;
    const diveY = 0.3;
    const diveZ = 0.85;

    camera.position.set(
      restX + (diveX - restX) * dive,
      restY + (diveY - restY) * dive,
      restZ + (diveZ - restZ) * dive,
    );

    lookTargetRef.current.set(
      baseTargetX * (1 - dive),
      baseTargetY + (0.15 - baseTargetY) * dive,
      0,
    );
    camera.lookAt(lookTargetRef.current);

    if (camera instanceof PerspectiveCamera) {
      const targetFov = (isDesktop ? 28 : 32) + dive * 24;
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov = targetFov;
        camera.updateProjectionMatrix();
      }
    }

    // Silence unused gl lint cleanly while verifying context health
    void gl;
  });

  return (
    <>
      <color attach="background" args={[PALETTE.bg]} />
      <fog attach="fog" args={[PALETTE.bg, 14, 34]} />
      <TechnicalGrid elapsedRef={elapsedRef} />
      <CoreAssembly elapsedRef={elapsedRef} hoveredLayer={hoveredLayer} />
    </>
  );
}

export interface ComputationalCoreProps {
  readonly playing: boolean;
  readonly leaving: boolean;
  readonly reducedMotion: boolean;
  readonly replaySignal: number;
  readonly hoveredLayer: LayerId | null;
  readonly isDesktop: boolean;
  readonly onReady: () => void;
  readonly onFallback: () => void;
  readonly onUiReveal: () => void;
}

export function ComputationalCore({
  playing,
  leaving,
  reducedMotion,
  replaySignal,
  hoveredLayer,
  isDesktop,
  onReady,
  onFallback,
  onUiReveal,
}: ComputationalCoreProps) {
  const elapsedRef = useRef<number>(reducedMotion ? TIMELINE.completeAt + 2 : 0);
  const [pageHidden, setPageHidden] = useState<boolean>(
    typeof document !== 'undefined' ? document.hidden : false,
  );
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const onVisibility = () => setPageHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    if (replaySignal === 0) return;
    elapsedRef.current = reducedMotion ? TIMELINE.completeAt + 2 : 0;
  }, [replaySignal, reducedMotion]);

  useEffect(() => () => {
    cleanupRef.current?.();
    cleanupRef.current = null;
  }, []);

  const activeLoop = (playing || leaving) && !pageHidden && !reducedMotion;

  return (
    <CanvasErrorBoundary onError={onFallback}>
      <Canvas
        role="presentation"
        dpr={[1, 1.5]}
        frameloop={activeLoop ? 'always' : 'demand'}
        camera={{ fov: isDesktop ? 29 : 34, near: 0.1, far: 60, position: [9.2, 6.2, 10.6] }}
        gl={{
          antialias: true,
          alpha: false,
          powerPreference: 'default',
          stencil: false,
          depth: true,
        }}
        onCreated={({ gl }) => {
          const canvas = gl.domElement;
          const handleContextLost = (event: Event) => {
            event.preventDefault();
            onFallback();
          };
          canvas.addEventListener('webglcontextlost', handleContextLost, false);
          cleanupRef.current = () => {
            canvas.removeEventListener('webglcontextlost', handleContextLost, false);
          };
          onReady();
        }}
      >
        <SceneRig
          elapsedRef={elapsedRef}
          playing={activeLoop}
          leaving={leaving}
          reducedMotion={reducedMotion}
          hoveredLayer={hoveredLayer}
          isDesktop={isDesktop}
          onUiReveal={onUiReveal}
        />
      </Canvas>
    </CanvasErrorBoundary>
  );
}

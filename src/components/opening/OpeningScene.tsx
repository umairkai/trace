import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Pause, Play, RotateCcw } from 'lucide-react';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { CoreFallback } from './CoreFallback';
import { LAYERS, type LayerId } from './coreSceneData';
import './opening.css';

type CoreComponentType = typeof import('./ComputationalCore').ComputationalCore;

function canUseWebGL(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2') ??
      canvas.getContext('webgl') ??
      canvas.getContext('experimental-webgl');
    return Boolean(gl);
  } catch {
    return false;
  }
}

export function OpeningScene({
  leaving,
  focusInitialize,
  initializing,
  loadFailed,
  onInitialize,
}: {
  readonly leaving: boolean;
  readonly focusInitialize: boolean;
  readonly initializing: boolean;
  readonly loadFailed: boolean;
  readonly onInitialize: () => void;
}) {
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const isDesktop = useMediaQuery('(min-width: 900px)');

  const [CoreComponent, setCoreComponent] = useState<CoreComponentType | null>(null);
  const [webglReady, setWebglReady] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [replaySignal, setReplaySignal] = useState(0);
  const [uiVisible, setUiVisible] = useState(false);
  const [hoveredLayer, setHoveredLayer] = useState<LayerId | null>(null);

  const initializeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!canUseWebGL()) {
      setWebglFailed(true);
      setUiVisible(true);
      return;
    }

    let cancelled = false;
    void import('./ComputationalCore')
      .then((mod) => {
        if (!cancelled) setCoreComponent(() => mod.ComputationalCore);
      })
      .catch(() => {
        if (!cancelled) {
          setWebglFailed(true);
          setUiVisible(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Guarantee the wordmark and primary button always appear promptly even if frames throttle
  useEffect(() => {
    if (reducedMotion || webglFailed) {
      setUiVisible(true);
      return;
    }
    const timer = window.setTimeout(() => setUiVisible(true), 2900);
    return () => window.clearTimeout(timer);
  }, [reducedMotion, webglFailed, replaySignal]);

  useEffect(() => {
    if (focusInitialize) {
      initializeRef.current?.focus({ preventScroll: true });
    }
  }, [focusInitialize]);

  const handleReady = useCallback(() => {
    setWebglReady(true);
  }, []);

  const handleFallback = useCallback(() => {
    setWebglFailed(true);
    setWebglReady(false);
    setUiVisible(true);
  }, []);

  const handleUiReveal = useCallback(() => {
    setUiVisible(true);
  }, []);

  const handleReplay = () => {
    setUiVisible(false);
    setPlaying(true);
    setReplaySignal((count) => count + 1);
  };

  // Display top-to-bottom matching the spatial layer stack
  const orderedLayers = [...LAYERS].reverse();

  return (
    <section
      className="opening"
      data-leaving={leaving}
      data-revealed={uiVisible || leaving}
      aria-labelledby="opening-title"
      inert={leaving}
    >
      {/* Full-viewport 3D computational core canvas */}
      <div className="opening-viewport" aria-hidden="true">
        {(!webglReady || webglFailed) && (
          <div className="opening-fallback-wrap">
            <CoreFallback hoveredLayer={hoveredLayer} />
          </div>
        )}

        {CoreComponent && !webglFailed && (
          <div className="opening-canvas-wrap" data-ready={webglReady}>
            <CoreComponent
              playing={playing}
              leaving={leaving}
              reducedMotion={reducedMotion}
              replaySignal={replaySignal}
              hoveredLayer={hoveredLayer}
              isDesktop={isDesktop}
              onReady={handleReady}
              onFallback={handleFallback}
              onUiReveal={handleUiReveal}
            />
          </div>
        )}
      </div>

      {/* Subtle directional vignette for legibility behind typography */}
      <div className="opening-scrim" aria-hidden="true" />

      {/* Instrument registration corner brackets */}
      <div className="opening-corners" aria-hidden="true">
        <span className="corner tl" />
        <span className="corner tr" />
        <span className="corner bl" />
        <span className="corner br" />
      </div>

      {/* Top telemetry rail */}
      <div className="opening-telemetry" aria-hidden="true">
        <span className="telemetry-dot" />
        <span translate="no">CORE://PYTHON-3.12 · SYS.SETTRACE</span>
      </div>

      {/* Hero wordmark & primary action */}
      <div className="opening-copy">
        <h1 id="opening-title" className="opening-wordmark" translate="no">
          TRACE
        </h1>
        <p className="opening-tagline">See how your code thinks.</p>
        <button
          ref={initializeRef}
          type="button"
          className="trace-button opening-initialize"
          aria-disabled={initializing || leaving}
          onClick={() => {
            if (!initializing && !leaving) onInitialize();
          }}
        >
          <span>{initializing ? 'Opening workspace…' : 'Initialize workspace'}</span>
          <ArrowRight size={17} aria-hidden="true" />
        </button>
        {loadFailed && (
          <p className="opening-error" role="alert">
            The workspace couldn’t load. Try again.
          </p>
        )}
      </div>

      {/* Interactive holographic layer legend */}
      <nav className="opening-layers" aria-label="Computational core layers">
        {orderedLayers.map((layer) => {
          const active = hoveredLayer === layer.id;
          return (
            <button
              key={layer.id}
              type="button"
              className="opening-layer-item"
              data-active={active}
              style={{ '--layer-color': layer.color } as React.CSSProperties}
              onPointerEnter={() => setHoveredLayer(layer.id)}
              onPointerLeave={() => setHoveredLayer(null)}
              onFocus={() => setHoveredLayer(layer.id)}
              onBlur={() => setHoveredLayer(null)}
            >
              <span className="layer-swatch" aria-hidden="true" />
              <span className="layer-idx">{layer.indexLabel}</span>
              <span className="layer-name">{layer.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Motion controls */}
      {webglReady && !webglFailed && !reducedMotion && (
        <div className="opening-controls">
          <button
            type="button"
            className="trace-button opening-ctrl-btn"
            aria-label="Replay opening sequence"
            title="Replay opening sequence"
            onClick={handleReplay}
          >
            <RotateCcw size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="trace-button opening-ctrl-btn"
            aria-label={playing ? 'Pause opening animation' : 'Resume opening animation'}
            title={playing ? 'Pause opening animation' : 'Resume opening animation'}
            onClick={() => setPlaying((value) => !value)}
          >
            {playing ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
          </button>
        </div>
      )}
    </section>
  );
}

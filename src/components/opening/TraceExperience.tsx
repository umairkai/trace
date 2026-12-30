import { useEffect, useState } from 'react';
import type App from '../../App';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { HANDOFF_MS } from './coreSceneData';
import { OpeningScene } from './OpeningScene';

const INITIALIZED_KEY = 'trace.workspace-initialized';

function hasInitialized() {
  try {
    return sessionStorage.getItem(INITIALIZED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function TraceExperience() {
  const [phase, setPhase] = useState<'opening' | 'handoff' | 'workspace'>(() => hasInitialized() ? 'workspace' : 'opening');
  const [Workspace, setWorkspace] = useState<typeof App | null>(null);
  const [openingWorkspace, setOpeningWorkspace] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');

  useEffect(() => {
    if (phase !== 'workspace' || Workspace) return;
    let cancelled = false;
    void import('../../App').then(({ default: App }) => {
      if (!cancelled) setWorkspace(() => App);
    }).catch(() => {
      if (cancelled) return;
      setLoadFailed(true);
      setPhase('opening');
    });
    return () => { cancelled = true; };
  }, [phase, Workspace]);

  useEffect(() => {
    if (phase !== 'handoff') return;
    const timer = window.setTimeout(() => setPhase('workspace'), reducedMotion ? 0 : HANDOFF_MS);
    return () => window.clearTimeout(timer);
  }, [phase, reducedMotion]);

  async function initialize() {
    if (Workspace) {
      setPhase('handoff');
      return;
    }
    setLoadFailed(false);
    setOpeningWorkspace(true);
    try {
      const { default: App } = await import('../../App');
      setWorkspace(() => App);
      try {
        sessionStorage.setItem(INITIALIZED_KEY, 'true');
      } catch {
        // The workspace is still available when session storage is disabled.
      }
      setPhase('handoff');
    } catch {
      setLoadFailed(true);
    } finally {
      setOpeningWorkspace(false);
    }
  }

  const interactive = phase === 'workspace';
  useEffect(() => {
    if (interactive && Workspace && document.activeElement === document.body) {
      document.getElementById('workspace')?.focus({ preventScroll: true });
    }
  }, [interactive, Workspace]);

  return (
    <>
      {Workspace && <div inert={!interactive}><Workspace active={interactive} onOpenScene={() => setPhase('opening')} /></div>}
      {phase !== 'workspace' && (
        <OpeningScene
          leaving={phase === 'handoff'}
          focusInitialize={Workspace !== null && phase === 'opening'}
          initializing={openingWorkspace}
          loadFailed={loadFailed}
          onInitialize={() => void initialize()}
        />
      )}
      {interactive && !Workspace && (
        <div className="grid h-dvh place-items-center text-ink-muted" role="status">Loading workspace…</div>
      )}
    </>
  );
}

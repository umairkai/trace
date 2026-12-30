import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { TraceExperience } from './components/opening/TraceExperience';
import './index.css';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found in document.');
}

createRoot(rootEl).render(
  <StrictMode>
    <TraceExperience />
  </StrictMode>,
);

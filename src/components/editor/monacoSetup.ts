import { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';

// Trace edits Python only, so the standard editor worker is sufficient.
// Use our locally bundled, security-patched editor instead of the loader's CDN default.
globalThis.MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};

loader.config({ monaco });

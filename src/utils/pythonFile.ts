export const DEFAULT_FILENAME = 'main.py';
export const STORAGE_KEY = 'trace.editor-file';
const MAX_FILENAME_LENGTH = 64;

export interface StoredEditorFile {
  readonly filename: string;
  readonly code: string;
  readonly sampleId: string | null;
}

/**
 * Sanitizes a user-supplied filename and guarantees a lowercase `.py` extension.
 */
export function normalizePythonFilename(raw: string): string {
  // Strip path separators, control chars, and surrounding whitespace
  const cleaned = raw
    .trim()
    .replaceAll(/[/\\]/g, '')
    .replaceAll(/[\x00-\x1f\x7f<>:"|?*]/g, '')
    .replaceAll(/\s+/g, '_')
    .replace(/^\.+/, '')
    .replace(/\.+$/, '');

  if (!cleaned) return DEFAULT_FILENAME;

  const hasPyExt = /\.py$/i.test(cleaned);
  const stemRaw = hasPyExt ? cleaned.slice(0, -3).replace(/\.+$/, '') : cleaned;
  if (!stemRaw) return DEFAULT_FILENAME;

  const maxStemLength = MAX_FILENAME_LENGTH - 3;
  const stem = stemRaw.slice(0, maxStemLength);
  return `${stem}.py`;
}

export function loadStoredEditorFile(): StoredEditorFile | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.code !== 'string' || typeof record.filename !== 'string') {
      return null;
    }
    const sampleId = typeof record.sampleId === 'string' ? record.sampleId : null;
    return {
      filename: normalizePythonFilename(record.filename),
      code: record.code,
      sampleId,
    };
  } catch {
    return null;
  }
}

export function saveStoredEditorFile(file: StoredEditorFile): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(file));
  } catch {
    // Ignore storage errors (private mode, quota limits, disabled storage)
  }
}

export function downloadPythonFile(filename: string, code: string): void {
  const safeName = normalizePythonFilename(filename);
  const blob = new Blob([code], { type: 'text/x-python;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

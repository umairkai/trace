import { useCallback, useEffect, useRef, useState } from 'react';
import Editor, { type Monaco, type OnMount } from '@monaco-editor/react';
import './monacoSetup';
import type { editor } from 'monaco-editor';
import { CodeXml, Download, FilePlus2, Upload } from 'lucide-react';
import { PaneExpandButton } from '../common/PaneExpandButton';
import type { ExecutionError } from '../../types/execution';

interface CodeEditorProps {
  readonly expanded: boolean;
  readonly onToggleExpand: () => void;
  readonly filename: string;
  readonly code: string;
  readonly isDirty: boolean;
  readonly activeLine: number | null;
  readonly executedLines: readonly number[];
  readonly error: ExecutionError | null;
  readonly stepDescription: string | null;
  readonly focusSignal?: number;
  readonly onChange: (value: string) => void;
  readonly onRename: (nextName: string) => string;
  readonly onNewFile: () => void;
  readonly onImportFile: (rawFilename: string, content: string) => void;
  readonly onDownloadFile: () => void;
  readonly onRunShortcut: () => void;
}

const TRACE_THEME_NAME = 'trace-dark';

function defineTraceTheme(monaco: Monaco): void {
  monaco.editor.defineTheme(TRACE_THEME_NAME, {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: '', foreground: 'f8efff', background: '0e092f' },
      { token: 'comment', foreground: 'b5a1ce', fontStyle: 'italic' },
      { token: 'keyword', foreground: 'f381eb' },
      { token: 'string', foreground: '97e7ec' },
      { token: 'number', foreground: 'd7b7fa' },
      { token: 'delimiter', foreground: 'c6b6d9' },
      { token: 'operator', foreground: 'c6b6d9' },
      { token: 'identifier', foreground: 'f8efff' },
      { token: 'type.identifier', foreground: 'e7a9ff' },
    ],
    colors: {
      'editor.background': '#0e092f',
      'editor.foreground': '#f8efff',
      'editor.lineHighlightBackground': '#18103e',
      'editor.selectionBackground': '#4c2264',
      'editor.inactiveSelectionBackground': '#321a50',
      'editorCursor.foreground': '#f381eb',
      'editorLineNumber.foreground': '#a692c3',
      'editorLineNumber.activeForeground': '#f381eb',
      'editorGutter.background': '#0e092f',
      'editorBracketHighlight.foreground1': '#dda6fb',
      'editorBracketHighlight.foreground2': '#8ae9ea',
      'editorBracketHighlight.foreground3': '#f381eb',
      'editorWidget.background': '#18103e',
      'editorWidget.border': '#5c4080',
      'editorSuggestWidget.selectedBackground': '#36134e',
      'editorIndentGuide.background1': '#2d2058',
      'editorIndentGuide.activeBackground1': '#5c4080',
      'scrollbarSlider.background': '#3c285faa',
      'scrollbarSlider.hoverBackground': '#5c4080cc',
    },
  });
}

export function CodeEditor({
  expanded,
  onToggleExpand,
  filename,
  code,
  isDirty,
  activeLine,
  executedLines,
  error,
  stepDescription,
  focusSignal = 0,
  onChange,
  onRename,
  onNewFile,
  onImportFile,
  onDownloadFile,
  onRunShortcut,
}: CodeEditorProps) {
  const [mounted, setMounted] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [draftName, setDraftName] = useState(filename);
  const [contentLeft, setContentLeft] = useState(60);

  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<Monaco | null>(null);
  const decorationsRef = useRef<editor.IEditorDecorationsCollection | null>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cancelledRenameRef = useRef(false);
  const onRunShortcutRef = useRef(onRunShortcut);
  onRunShortcutRef.current = onRunShortcut;

  useEffect(() => {
    if (!isRenaming) setDraftName(filename);
  }, [filename, isRenaming]);

  useEffect(() => {
    if (!isRenaming) return;
    const input = renameInputRef.current;
    if (!input) return;
    input.focus();
    const dotIndex = draftName.lastIndexOf('.');
    const end = dotIndex > 0 ? dotIndex : draftName.length;
    input.setSelectionRange(0, end);
    // Only select stem when entering rename mode
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRenaming]);

  useEffect(() => {
    if (focusSignal === 0) return;
    editorRef.current?.focus();
  }, [focusSignal]);

  const handleBeforeMount = useCallback((monaco: Monaco) => {
    defineTraceTheme(monaco);
  }, []);

  const handleMount: OnMount = useCallback((editorInstance, monaco) => {
    editorRef.current = editorInstance;
    monacoRef.current = monaco;
    decorationsRef.current = editorInstance.createDecorationsCollection();
    setContentLeft(editorInstance.getLayoutInfo().contentLeft);
    setMounted(true);

    editorInstance.onDidLayoutChange((info) => {
      setContentLeft(info.contentLeft);
    });

    editorInstance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      onRunShortcutRef.current();
    });
  }, []);

  // Synchronize execution highlights with active trace snapshot
  useEffect(() => {
    const editorInstance = editorRef.current;
    const monaco = monacoRef.current;
    const collection = decorationsRef.current;
    if (!editorInstance || !monaco || !collection) return;

    const model = editorInstance.getModel();
    const maxLine = model?.getLineCount() ?? 1;
    const decorations: editor.IModelDeltaDecoration[] = [];

    for (const lineNum of executedLines) {
      if (lineNum < 1 || lineNum > maxLine) continue;
      if (lineNum === activeLine || lineNum === error?.line) continue;
      decorations.push({
        range: new monaco.Range(lineNum, 1, lineNum, 1),
        options: {
          isWholeLine: true,
          className: 'trace-executed-line',
        },
      });
    }

    if (activeLine !== null && activeLine >= 1 && activeLine <= maxLine && !error) {
      decorations.push({
        range: new monaco.Range(activeLine, 1, activeLine, 1),
        options: {
          isWholeLine: true,
          className: 'trace-active-line',
          glyphMarginClassName: 'trace-active-glyph',
          glyphMarginHoverMessage: stepDescription
            ? { value: stepDescription }
            : { value: `Executing line ${activeLine}` },
        },
      });
      editorInstance.revealLineInCenterIfOutsideViewport(activeLine);
    }

    if (error && error.line >= 1 && error.line <= maxLine) {
      decorations.push({
        range: new monaco.Range(error.line, 1, error.line, 1),
        options: {
          isWholeLine: true,
          className: 'trace-error-line',
          glyphMarginClassName: 'trace-error-glyph',
          glyphMarginHoverMessage: { value: `**${error.type}**: ${error.message}` },
        },
      });
      editorInstance.revealLineInCenterIfOutsideViewport(error.line);
    }

    collection.set(decorations);
  }, [mounted, activeLine, executedLines, error, stepDescription]);

  const startRename = () => {
    cancelledRenameRef.current = false;
    setDraftName(filename);
    setIsRenaming(true);
  };

  const commitRename = () => {
    if (cancelledRenameRef.current) {
      cancelledRenameRef.current = false;
      setIsRenaming(false);
      return;
    }
    const next = onRename(draftName);
    setDraftName(next);
    setIsRenaming(false);
  };

  const cancelRename = () => {
    cancelledRenameRef.current = true;
    setDraftName(filename);
    setIsRenaming(false);
  };

  const handleFileInputChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const content = await file.text();
      onImportFile(file.name, content);
    } catch {
      // Ignore unreadable file selections cleanly
    }
  };

  return (
    <section aria-label="Python code editor" className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="pane-header editor-header">
        <CodeXml size={17} aria-hidden="true" />

        {isRenaming ? (
          <input
            ref={renameInputRef}
            type="text"
            aria-label="Rename Python file"
            spellCheck={false}
            autoComplete="off"
            value={draftName}
            onChange={(event) => setDraftName(event.target.value)}
            onBlur={commitRename}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commitRename();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                cancelRename();
              }
            }}
            className="filename-input font-mono"
          />
        ) : (
          <button
            type="button"
            className="filename-button font-mono"
            title="Click to rename file (.py is preserved)"
            aria-label={`Rename file ${filename}`}
            translate="no"
            onClick={startRename}
          >
            <span className="truncate">{filename}</span>
          </button>
        )}

        {isDirty && (
          <span
            className="editor-edited-dot"
            title="Custom or edited code (auto-saved in browser)"
            aria-label="Edited"
          />
        )}

        <div className="editor-file-actions" role="group" aria-label="File actions">
          <button
            type="button"
            className="trace-button icon-control file-action-btn"
            aria-label="New file"
            title="New file (main.py)"
            onClick={onNewFile}
          >
            <FilePlus2 size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="trace-button icon-control file-action-btn"
            aria-label="Import Python file"
            title="Import local .py file"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="trace-button icon-control file-action-btn"
            aria-label="Download Python file"
            title={`Download ${filename}`}
            onClick={onDownloadFile}
          >
            <Download size={15} aria-hidden="true" />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".py,text/x-python,text/plain"
            className="sr-only"
            aria-hidden="true"
            tabIndex={-1}
            onChange={(event) => void handleFileInputChange(event)}
          />
        </div>

        <PaneExpandButton pane="editor" expanded={expanded} onToggle={onToggleExpand} />
      </div>

      {/* Monaco canvas */}
      <div className="relative flex-1 min-h-0">
        {mounted && code.length === 0 && (
          <div
            className="editor-placeholder font-mono"
            style={{ left: `${contentLeft}px` }}
            aria-hidden="true"
          >
            # Write Python code here, or open an example from Examples…
          </div>
        )}
        <Editor
          defaultLanguage="python"
          language="python"
          value={code}
          theme={TRACE_THEME_NAME}
          beforeMount={handleBeforeMount}
          onMount={handleMount}
          onChange={(val) => onChange(val ?? '')}
          loading={
            <div className="flex h-full items-center justify-center bg-canvas text-xs text-ink-muted font-mono">
              Loading editor…
            </div>
          }
          options={{
            fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: 14,
            lineHeight: 26,
            fontLigatures: true,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            automaticLayout: true,
            glyphMargin: true,
            lineNumbersMinChars: 3,
            folding: false,
            renderLineHighlight: 'line',
            padding: { top: 20, bottom: 16 },
            wordWrap: 'on',
            accessibilitySupport: 'auto',
            ariaLabel: 'Python source code',
            tabSize: 4,
            overviewRulerBorder: false,
            hideCursorInOverviewRuler: true,
            scrollbar: {
              verticalScrollbarSize: 8,
              horizontalScrollbarSize: 8,
            },
          }}
        />
      </div>
    </section>
  );
}

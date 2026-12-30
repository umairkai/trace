import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Check, Copy, Trash2 } from 'lucide-react';
import type {
  ConsoleEntry,
  ConsoleFilter,
  ExecutionError,
  InputRequest,
} from '../../types/execution';
import { IconButton } from '../common/IconButton';

interface ConsolePanelProps {
  readonly entries: readonly ConsoleEntry[];
  readonly activeError: ExecutionError | null;
  readonly onClear: () => void;
  readonly onJumpToStep: (stepIndex: number) => void;
  readonly pendingInput: InputRequest | null;
  readonly onSubmitInput: (value: string) => void;
  readonly isOpen: boolean;
}

export function ConsolePanel({
  entries,
  activeError,
  onClear,
  onJumpToStep,
  pendingInput,
  onSubmitInput,
  isOpen,
}: ConsolePanelProps) {
  const [filter, setFilter] = useState<ConsoleFilter>('all');
  const [copied, setCopied] = useState<boolean>(false);
  const [draft, setDraft] = useState<string>('');
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingInputId = pendingInput?.id ?? null;

  const visibleEntries = useMemo(() => {
    if (filter === 'output') {
      return entries.filter((entry) => entry.stream === 'stdout' || entry.stream === 'input');
    }
    if (filter === 'errors') return entries.filter((entry) => entry.stream === 'stderr');
    return entries;
  }, [entries, filter]);

  useEffect(() => {
    if (!isOpen || pendingInputId === null) return;
    setDraft('');
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen, pendingInputId]);

  const handleCopy = async () => {
    if (visibleEntries.length === 0) return;
    const text = visibleEntries.map((entry) => entry.text).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!pendingInput) return;
    onSubmitInput(draft);
    setDraft('');
  };

  return (
    <section
      aria-label="Console output and errors"
      className="flex flex-col h-full min-h-0 min-w-0 bg-canvas"
    >
      <div className="console-actions">
        <select aria-label="Console filter" value={filter} onChange={(event) => setFilter(event.target.value as ConsoleFilter)}>
          <option value="all">All messages</option>
          <option value="output">Output</option>
          <option value="errors">Errors</option>
        </select>
        <div className="flex items-center gap-1 shrink-0">
          <IconButton
            label={copied ? 'Copied' : 'Copy console output'}
            disabled={visibleEntries.length === 0}
            onClick={() => void handleCopy()}
            className="h-8 w-8"
          >
            {copied ? <Check size={12.5} className="text-ok" /> : <Copy size={12.5} />}
          </IconButton>
          <IconButton
            label="Clear console"
            disabled={entries.length === 0}
            onClick={onClear}
            className="h-8 w-8"
          >
            <Trash2 size={12.5} />
          </IconButton>
        </div>
      </div>

      {/* Console stream */}
      <div className="flex-1 min-h-0 overflow-y-auto trace-scroll px-3 py-2 font-mono text-xs leading-relaxed">
        {visibleEntries.length === 0 && !pendingInput ? (
          <p className="text-ink-subtle font-sans text-[11.5px]">
            {filter === 'errors'
              ? 'No errors recorded up to the current step.'
              : filter === 'output'
                ? 'No print output yet. Step forward or press Play to execute.'
                : 'Output appears here as you step through the program.'}
          </p>
        ) : visibleEntries.length > 0 ? (
          <ul className="space-y-1">
            {visibleEntries.map((entry) => {
              const isErr = entry.stream === 'stderr';
              const isInput = entry.stream === 'input';
              return (
                <li
                  key={entry.id}
                  className={[
                    'rounded-[4px] px-2 py-1 flex items-start gap-2.5',
                    isErr
                      ? 'bg-err-dim/55 border border-err/25 text-err'
                      : isInput
                        ? 'bg-accent-dim/40 border border-accent/25 text-ink'
                        : 'text-ink',
                  ].join(' ')}
                >
                  {entry.stepIndex >= 0 ? (
                    <button
                      type="button"
                      onClick={() => onJumpToStep(entry.stepIndex)}
                      aria-label={`Jump to step ${entry.stepIndex + 1}`}
                      className="shrink-0 font-mono text-[10.5px] tabular-nums text-ink-subtle hover:text-accent-soft cursor-pointer mt-[1px] rounded-[3px] px-1 min-h-6 transition-colors duration-100"
                      title={`Jump to step ${entry.stepIndex + 1}`}
                    >
                      #{String(entry.stepIndex + 1).padStart(2, '0')}
                    </button>
                  ) : (
                    <span
                      aria-hidden="true"
                      className="shrink-0 font-mono text-[10.5px] text-accent-soft/80 px-1 min-h-6 flex items-center mt-[1px]"
                    >
                      ›_
                    </span>
                  )}
                  {isInput ? (
                    <pre
                      className="m-0 whitespace-pre-wrap break-words min-w-0 flex-1 font-mono text-sm"
                      translate="no"
                    >
                      {entry.inputPrompt ? (
                        <span className="text-ink-muted">{entry.inputPrompt}</span>
                      ) : null}
                      <span className="text-accent-soft">{entry.inputValue ?? entry.text}</span>
                    </pre>
                  ) : (
                    <pre
                      className="m-0 whitespace-pre-wrap break-words min-w-0 flex-1 font-mono text-sm"
                      translate="no"
                    >
                      {entry.text}
                    </pre>
                  )}
                  {entry.line !== undefined && (
                    <span className="technical-detail shrink-0 text-xs tabular-nums text-ink-subtle">
                      Ln {entry.line}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        ) : null}

        {pendingInput && (
          <form
            onSubmit={handleSubmit}
            aria-label={pendingInput.prompt ? `Input prompt: ${pendingInput.prompt}` : 'Python input'}
            className="mt-2 flex flex-wrap items-center gap-2 rounded-[4px] border border-accent/35 bg-surface px-2 py-1.5"
          >
            {pendingInput.prompt && (
              <span className="min-w-0 max-w-full whitespace-pre-wrap break-words font-mono text-sm text-ink-muted">
                {pendingInput.prompt}
              </span>
            )}
            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              aria-label={
                pendingInput.prompt ? `Input for prompt ${pendingInput.prompt}` : 'Python input'
              }
              placeholder="Type input and press Enter"
              className="min-w-[8rem] flex-1 bg-transparent font-mono text-sm text-ink outline-none placeholder:text-ink-subtle"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            <button
              type="submit"
              className="trace-press shrink-0 rounded-[3px] border border-accent/40 bg-accent-dim px-2 py-1 font-mono text-[11px] text-accent-soft hover:bg-surface-hover cursor-pointer"
              title="Submit input (Enter)"
            >
              Send
            </button>
          </form>
        )}

        {activeError && filter !== 'output' && (
          <div className="mt-2 rounded-[4px] border border-err/30 bg-err-dim/40 px-2.5 py-1.5 text-[11.5px] text-err">
            <span className="font-semibold">{activeError.type}:</span> {activeError.message}{' '}
            <span className="text-ink-muted">(line {activeError.line})</span>
          </div>
        )}
      </div>
    </section>
  );
}

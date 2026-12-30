# AGENTS.md — Trace Architecture & Conventions

Trace is an interactive Python code execution visualizer built with React, TypeScript, Vite, Tailwind CSS v4, Monaco Editor, React Flow (`@xyflow/react`), and Pyodide.

This repository is at **Phase 2 (Browser-Based Pyodide Web Worker Engine)**. The execution engine boundary remains strictly decoupled so `PyodideExecutionEngine` runs by default while `MockExecutionEngine` stays available for development and testing. Interactive Python `input()` is supported by suspending the running Pyodide worker over a `SharedArrayBuffer` + `Atomics` bridge and resuming the exact same execution when the user submits a response. A **Run Function** mode detects top-level Python functions with AST analysis, accepts Python-literal arguments, runs the module and then calls the selected function in the same traced session.

---

## Architecture Overview

```text
src/
├── main.tsx                     # React entry point
├── index.css                    # Tailwind v4 theme tokens, Monaco & React Flow overrides
├── App.tsx                      # Root IDE shell, resizable layout, keyboard shortcuts
├── types/
│   └── execution.ts             # Canonical immutable trace & UI state types
├── engine/                      # Decoupled execution layer
│   ├── index.ts                 # Factory (`createExecutionEngine(kind = 'pyodide')`) + exports
│   ├── ExecutionEngine.ts       # Execution engine interface contract
│   ├── inputProtocol.ts         # Shared-memory layout/status constants for interactive input
│   ├── pyodideEngine.ts         # Main-thread Web Worker client, timeout/cancellation guard, input watchdog
│   ├── pyodideWorker.ts         # Dedicated ES module Web Worker bootstrapping Pyodide + Atomics input bridge
│   ├── pythonTracer.ts          # Python AST + sys.settrace() runtime, input override & flowchart generator
│   ├── mockEngine.ts            # Deterministic mock engine (preserved for dev/tests)
│   ├── mockData.ts              # Hand-authored snapshots & flowcharts for sample programs
│   └── samples.ts               # Curated 9-program library across 7 Python categories
├── hooks/
│   ├── useExecution.ts          # Playback state machine, pending input/live history, cancellation, timer
│   ├── useResizablePanel.ts     # Pointer-captured accessible splitter state
│   └── useMediaQuery.ts         # Responsive breakpoint hook
└── components/
    ├── common/
    │   ├── IconButton.tsx       # Tactile button with press feedback & shortcuts
    │   └── ResizeHandle.tsx     # Vertical/horizontal keyboard-accessible pane divider
    ├── toolbar/
    │   ├── ExecutionToolbar.tsx # Brand, grouped selector, Examples & Shortcuts popovers, RunControl, playback, scrubber
    │   ├── RunControl.tsx       # Split Run/Stop + Run options popover (Run Program / Run Function, selector, args, warnings)
    │   └── FunctionResultBanner.tsx # Return value/type + changed mutable arguments under the lesson heading
    ├── editor/
    │   └── CodeEditor.tsx       # Monaco Python editor with active/executed/error line highlights
    ├── inspector/
    │   ├── RightPanel.tsx       # Mode switcher (All/Memory/Memory Graph/Expressions/Call Stack/Flowchart)
    │   ├── CallStackPanel.tsx   # Top-down stack frames with selectable scope inspection
    │   ├── VariableMemoryPanel.tsx # Tabular frame locals, module globals, and heap containers
    │   ├── MemoryGraphPanel.tsx # React Flow variable-to-object reference, alias, and cycle graph
    │   ├── ExpressionPanel.tsx  # Step-synced expression breakdown: steps, interactive AST, node detail
    │   └── FlowchartPanel.tsx   # React Flow control-flow graph synced to active/visited steps
    └── console/
        └── ConsolePanel.tsx     # Filterable stdout/stderr/input console, interactive prompt form, step jump links
```

Root config: `vite.config.ts` mounts bundled Pyodide at `/pyodide/*` and adds COOP/COEP headers for dev + preview; `vercel.json` declares the production headers; `index.html` loads Google Fonts with `crossorigin="anonymous"` so COEP does not block them.

---

## Key Architectural Boundary: UI vs. Execution Engine

UI components and hooks must **never** import `mockData.ts`, `mockEngine.ts`, `pyodideEngine.ts`, or `pyodide` directly.

All execution goes through:
1. `src/types/execution.ts` — defines `ExecutionEngine`, `ExecutionOptions`, `InputRequest`, `TraceResult`, `TraceSnapshot`, `StackFrame`, `MemoryVariable`, `HeapObject`, `FlowGraphBlueprint`, `ConsoleEntry` (`stdout` / `stderr` / `system` / `input`), `ExecutionError`, expression breakdown types (`ExpressionBreakdown`, `ExpressionTreeNode`, `ExpressionStep`, etc.), and Run Function types (`ExecutionMode`, `FunctionParameter`, `FunctionDefinition`, `TopLevelStatementSummary`, `FunctionAnalysis`, `FunctionCallArgument`, `FunctionCallRequest`, `FunctionRunChangedArgument`, `FunctionRunSummary`, `FunctionAnalysisOptions`).
2. `src/engine/index.ts` — exposes `createExecutionEngine(kind: 'pyodide' | 'mock' = 'pyodide'): ExecutionEngine`.

### How Pyodide Execution Works

1. **`vite.config.ts` (`pyodideAssetsPlugin`)** serves the installed `node_modules/pyodide` runtime files at `/pyodide/*` in `dev` and `preview`, and copies the 5 core runtime files into `dist/pyodide/` on build so Trace runs offline without CDN requests.
2. **`pyodideWorker.ts`** dynamically imports `/pyodide/pyodide.mjs` with `/* @vite-ignore */`, registers the JS `__trace_input_bridge__` callback, runs `PYTHON_TRACER_SOURCE` once during initialization, and handles `init`, `execute`, and `analyze` requests returning JSON-serialized `TraceResult` or `FunctionAnalysis` payloads.
   - **Run Function worker protocol**: `analyze` requests call `_analyze_functions(source, filename)` and return `{ functions, topLevelStatements, syntaxError? }` from the same code used for execution; `execute` requests include an optional `functionCall` (`functionName` + `arguments` with unparsed `valueSource`) handed to `_trace_user_code(..., function_call_json=...)`. Both request types share the single worker and are processed in arrival order.
   - **Interactive input bridge (`inputProtocol.ts`, `pyodideWorker.ts`, `pyodideEngine.ts`)**:
     - The shared buffer layout is a 16-byte header of four `Int32` control words followed by a 64 KiB UTF-8 data region. Word 0 holds status (`pending` / `submitted`), word 1 holds the submitted byte length.
     - When Python calls `input()`, `_trace_input` sends an `input-request` message from the worker (prompt + source line), then blocks synchronously inside `Atomics.wait()` on the shared control word. The worker stays alive with Pyodide state intact.
     - On submit, the main thread writes UTF-8 bytes into the data region, stores status/length, and calls `Atomics.notify()`. The worker wakes, copies/decodes the bytes, and returns the string to the Python expression. No prior code or side effects are replayed.
     - The main thread emits `InputRequest` via `ExecutionOptions.onInputRequest`; `useExecution` exposes `pendingInput`, `liveInputEntries`, and `submitInput`. Multiple sequential `input()` calls (loops, functions, recursion) each pause and resume the same run.
     - `ConsolePanel` displays the pending prompt with an auto-focused text field; Enter/submit resumes execution. Submitted prompts/values appear in console history (`stream: 'input'`, `inputPrompt`, `inputValue`, `text = prompt + value`) and in each subsequent trace snapshot's `consoleEntries`.
     - While waiting for input, the engine pauses the hard watchdog and shifts remaining timeout budget; Python adds the wait duration to its cooperative deadline and subtracts it from reported duration/timestamps. Cancellation (`Stop` / `Escape`) terminates the waiting worker, clears pending UI state, and the worker lazily reboots on the next run.
     - If `window.crossOriginIsolated` is false or `SharedArrayBuffer` is unavailable, no input channel is allocated and calling `input()` raises a clear `RuntimeError` explaining the COOP/COEP requirement.
- **`pythonTracer.ts`**:
  - Compiles user AST first to report `SyntaxError` / `IndentationError` cleanly with line numbers and caret tracebacks.
  - **Run Function analysis & invocation**:
    - `_analyze_functions` parses the current source, lists top-level `FunctionDef` / `AsyncFunctionDef` definitions in source order with `name`, `line`, `endLine`, rendered `signature` (annotations, defaults, `*args`, `**kwargs`, return annotation), and structured `parameters` (`kind`: positional-only / positional / var-positional / keyword-only / var-keyword, `hasDefault`, `defaultSource`, `annotation`, `isAsync`). It also lists top-level executable statements (excluding imports, function definitions, and the module docstring) with line spans and truncated source summaries for side-effect warnings. Parse failures return a structured `syntaxError`.
    - `_prepare_function_call` validates the selected call **before module execution**: finds the top-level definition, checks unknown/duplicate/required arguments, and parses each supplied `valueSource` with Python's `ast.literal_eval` only (never `eval`). Supports ints, floats, strings, booleans, `None`, lists, dicts, tuples, sets, and nested literals. `*args` accepts a tuple or list literal (normalized to tuple); `**kwargs` requires a dict literal with string keys. Invalid/missing arguments return a single `ArgumentError` trace at the function's line without running module code. Async functions are rejected pre-execution with `UnsupportedFunctionError` because Pyodide executes user code synchronously.
    - After normal module `exec` in the same `user_globals`, `_trace_user_code` calls the selected function using `inspect.signature` binding so positional-only, positional, keyword-only, defaults, `*args`, and `**kwargs` all resolve correctly. The call and every nested call/loop/mutation/expression are captured by the existing `sys.settrace()` tracer and expression instrumenter; no generated call is appended to the source, so all snapshot/error line numbers map to the original user code.
    - On success, `TraceResult.functionRun` records `functionName`, rendered `invocation` with bound arguments, `returnValue` / `returnType`, and `changedArguments` (before/after `_safe_repr` + type for mutable heap arguments whose representation changed during the call). If the function raises, the usual user-line runtime error snapshot is produced and no `functionRun` is emitted.
  - Injects a minimal re-raise guard into bare `except:` / `except BaseException:` handlers so infinite loops cannot swallow `_TraceAbort` after CPython disables `sys.settrace` on callback exceptions.
  - Hooks `sys.settrace()` to capture `line`, `call`, `return`, and `exception` events strictly for user frames, preserving the origin frame stack on uncaught exceptions.
  - Uses BFS traversal over `list`, `dict`, `tuple`, `set`, and user class instances (`__dict__`/`__slots__`) to serialize nested and circular heap objects with stable hex addresses, `entry.refId` child links, `className`, `created`, and `mutated` flags.
  - Diffs frame locals (using monotonically assigned logical frame IDs to avoid `id(frame)` reuse collisions) and module globals with circular-reference guards.
  - Captures `stdout`/`stderr` incrementally via line-buffered `_StreamCapture` writers mapped to `stepIndex`. Interactive `input()` calls are captured as `input` console entries with prompt, value, line, and timestamp.
  - Overrides `builtins.input` during execution with `_trace_input(prompt=None, /)` (matching Python's positional-only prompt, keyword rejection, and string return semantics), restores `builtins.input` in `finally`, flushes buffered stdout before prompting, and strips the bridge function from user-visible globals.
  - Builds a layered `FlowGraphBlueprint` from AST node kinds and executed control-flow transitions (deduplicating unwinding exception nodes and capping at 26 nodes).
  - **Expression Breakdown instrumentation**: analyzes the original AST into expression metadata (`_build_expression_metadata`), then rewrites trackable subexpressions to evaluate exactly once through side-effect-free `__trace_expr_record__(node_id, value)` calls that return the original value unchanged. `BoolOp` nodes are rewritten to conditional expressions with hidden `NamedExpr` temporaries (`__trace_expr_tmp_*`) to preserve lazy short-circuit order; hidden names are filtered from variables. Unsafe/generator/async/docstring regions are skipped, and any instrumentation compile failure falls back to the guarded original code so user behavior is never altered.
  - **Expression capture & serialization**: per-frame expression sessions open on line events and flush to the previous line snapshot at the next event/return/exception/end; return, exception, and completion snapshots also receive breakdowns. Values rendered in breakdowns use side-effect-safe `_observed_repr` (exact built-ins only; user `__repr__` and container-subclass iteration are never triggered). Breakdowns distinguish `runtime` observations from AST-only `explanatory` nodes (`observed` / `partial` / `explanatory` precision, `shortCircuit`, `error`, and evaluation order).
  - **Inspection side-effect hygiene**: `_read_frame_locals` and a temporary targeted warnings filter prevent CPython 3.12's internal unbound-comprehension `RuntimeWarning` from leaking into user stderr/console, while user warnings still pass through normally. `__warningregistry__` is filtered from snapshots.
  - Hardens timeout/cancellation handling: user-facing `input()` wait time does not count toward execution timeouts, and cancellation while blocked at a prompt terminates the worker cleanly.
4. **`pyodideEngine.ts`**:
   - Manages worker lifecycle lazily and safely recovers from `dispose()` (including React `StrictMode` double-mount).
   - Enforces two-layer limits: cooperative step cap (`defaultMaxSteps = 500`) + cooperative timer (`defaultTimeoutMs = 5000`), and a hard watchdog (`timeoutMs + 1200ms`) that terminates blocked workers.
   - Allocates a per-execution `SharedArrayBuffer` input channel only when the page is cross-origin isolated; tracks the active input request, exposes `submitInput(inputId, value)`, pauses/resumes the hard watchdog around input waits, and excludes wait time from reported timeout durations.
   - Implements `analyzeFunctions(code, { filename?, signal? })` through the same worker (`analyze` request / `analysis` response), with lazy initialization and abort handling that drops stale responses without terminating the worker. `execute()` forwards optional `options.functionCall` to the worker.
   - Supports cancellation via `options.signal` (`AbortSignal`) and `engine.cancel()`; terminating a worker while waiting for input clears active input state and worker state is recreated on the next run.

---

## Responsibilities by Module

- **`useExecution`**: Owns the active sample, editor source buffer, `TraceResult`, `currentStepIndex`, playback speed/interval, `selectedFrameId`, non-destructive console clearing (`consoleClearedAtStep`), stale-run guarding (`runSequenceRef`), pending interactive input (`pendingInput` / `pendingInputRef`), optimistic live input history (`liveInputEntries`, `stepIndex: -1` until the trace arrives), `submitInput`, and `AbortController` cancellation (`Escape` cancels while loading or waiting for input). Also owns Run Function state: `runMode` (`'program'` / `'function'`), debounced AST `functionAnalysis` (260 ms; paused while an execution is loading, stale responses aborted via sequence + `AbortSignal`), `isAnalyzingFunctions`, `functionAnalysisError`, `selectedFunctionName` (auto-selects the first function and resets args when definitions change), `functionArgumentValues`, and actions `setRunMode`, `selectFunction`, `setFunctionArgumentValue`, `resetFunctionArguments`, `runFunction`, and mode-aware `run`. Validation failures (`rejectFunctionRun`) clear stale trace/banner state and set `errorBanner`; selecting a sample/new/import resets mode to program and clears function selection/args.
- **`RunControl`**: Compact split Run/Stop button plus chevron opening the `Run options` popover. Contains `Run Program` / `Run Function` tabs, selected function dropdown with rendered signature, generated argument fields (required marker, annotation/default placeholders, hints, inline missing-argument validation, literal-safety note), top-level side-effect warning with line numbers/snippets, async unsupported notice, loading/syntax/no-function states, Reset, and submit. Closes on outside pointer/focus, `Escape` (capture, without cancelling a run), or when execution starts. Exposes accessible labels/dialog semantics.
- **`FunctionResultBanner`**: Displays `trace.functionRun` under the lesson heading in function mode: invocation, return value/type, and changed mutable arguments with before → after values; otherwise reports no mutable changes. Hidden while running, on program-mode results, and on argument/runtime errors.
- **`CallStackPanel` & `VariableMemoryPanel`**: Render immutable snapshots. Selecting a frame in the Call Stack changes which frame's `locals` are shown in Variable Memory.
- **`MemoryGraphPanel`**: Interactive React Flow reference graph rendering named variable nodes and separate Python heap object nodes (`list`, immutable dashed `tuple`, `dict`, `set`, and class instances), slot-originating reference arrows, shared-reference aliasing (`alias` / `N refs`), BFS-layered nested structures, reachability-verified cycle edges (`self` / `cycle`), hover edge tracing, and step-synced creation/reassignment/mutation animations.
- **`ExpressionPanel`**: Renders `snapshot.expressions` for the Expressions inspector tab. Shows statement source, statement kind/target, precision and error/short-circuit banners, an ordered evaluation-step timeline (clickable to select AST nodes, with runtime vs AST-only origin badges), a collapsible interactive AST tree showing evaluated/short-circuited/not-captured states and values, a selected-node detail card (role, precedence, parent precedence comparison, value origin, evaluation order, note), and a legend separating observed runtime values from AST-only representations. Handles snapshots without expressions (e.g. mock engine) with an empty state.
- **`FlowchartPanel`**: Maps `FlowGraphBlueprint` + visited/active IDs into React Flow nodes and edges with structural `graphKey` remounting so `fitView` runs cleanly on program changes. Clicking a node calls `onSelectNodeLine(nodeId, line)` to jump to the first snapshot executing that node.
- **`ExecutionToolbar`**: Owns the brand header, `<optgroup>` sample selector, curated **Examples library** popover (auto-selecting `sample.recommendedView` when present), **Keyboard shortcuts** popover, `RunControl`, speed selector, `Pyodide` loading phase banner, and timeline scrubber with visible thumb and contextual focus hint.
- **`CodeEditor`**: Owns Monaco configuration, the `trace-dark` theme, whole-line/glyph decorations (`trace-active-line`, `trace-executed-line`, `trace-error-line`), and the step-event caption bar (`Start`, `Step`, `Call`, `Return`, `Mutate`, `Output`, `Error`, `Done`). Clears stale execution/error highlights immediately while `status === 'loading'`.
- **`ConsolePanel`**: Filters `stdout`, `stderr`, and `input` entries produced up to the current step, copies visible logs, and lets users jump to the step that emitted each line. While Python is suspended on `input()`, renders the pending prompt with an auto-focused text field (Enter or Send resumes execution), resets the field for each new prompt, and distinguishes input history rows with prompt + submitted value styling. Live pending-run input rows have no step jump link.
- **`App`**: Owns desktop/mobile layout, console open state, `⌘/Ctrl+Enter` / `Escape` / playback shortcuts, auto-opens the console when output or an input prompt arrives, wires all Run Function props (both primary Run and popover submit use the same mode-aware run path), renders `FunctionResultBanner` in function mode, and explains when execution is waiting for user input or running a function after module setup.
- **`ResizeHandle` / `useResizablePanel`**: Handles pointer capture, min/max ratios, double-click reset, and arrow-key adjustments for all desktop split panes.

---

## Run Function Mode (Design, Scope & Limitations)

**Flow**: editing pauses while execution loads; otherwise `useExecution` debounces ~260 ms and calls `engine.analyzeFunctions(code, { filename, signal })` in the Pyodide worker. `RunControl` opens from the Run chevron with `Run Program` / `Run Function` tabs. In function mode the user selects one top-level `def`, enters values parsed as Python literals, optionally sees top-level side-effect warnings, and runs. The engine sends `{ functionName, arguments }` with the execute request. Python validates arguments, executes the module, then invokes the selected function in the same globals/tracer session. The timeline, Editor highlight, Memory/Memory Graph, Call Stack, Expressions, Flowchart, and Console behave exactly as for normal traces, plus `FunctionResultBanner` reports the invocation, return value/type, and mutated arguments.

**Supported argument literals** (via `ast.literal_eval`, never `eval`): integers, floats, strings (including Unicode/escapes), booleans, `None`, lists, dicts, tuples, sets, and nested combinations. Defaults may be left blank; `*args` takes a tuple or list literal; `**kwargs` takes a dict literal with string keys; keyword-only parameters use their own fields with defaults. Invalid syntax, arbitrary expressions, names/calls, missing required args, unknown/duplicate args, and wrong varargs/kwargs shapes produce clear `ArgumentError` traces/validation messages without executing module code. `input()` inside a called function still suspends/resumes the same worker and captures history.

**Limitations / invariants**:
- **Top-level code is not skipped.** The module runs normally before the selected function, so existing calls, prints, `input()`, or state changes still happen and may consume step/time limits or request input first. `RunControl` warns with line numbers/snippets whenever top-level executable statements exist; it excludes imports/definitions/docstrings.
- **Only top-level `def` / `async def` definitions are listed**; nested/local functions are reachable only by calling their enclosing function. Duplicate names resolve to the last definition (matching Python).
- **Async functions are detected but not invokable**: Pyodide runs user Python through a synchronous worker entrypoint, so awaiting coroutines fails (no stack switching). The selector shows `(async)`, `RunControl` explains/disables submit, and both hook and tracer reject with a clear error instead of hanging/crashing. Keep async functions out of Run Function exercises unless stack-switching support is added.
- **No generated source**: the call is made by the tracer runtime after `exec`; the editor buffer and line numbers remain untouched.
- **Mutable argument diffs** compare `_safe_repr` snapshots before/after the call for heap-candidate arguments; rebinding a parameter to a new object does not count as mutating the original argument, and truncated representations limit visible detail for very large values.
- **Mock engine**: `MockExecutionEngine.analyzeFunctions` returns an empty analysis, so Run Function has no functions under mock mode by design.

---

## Coding Conventions

- **Strict TypeScript**: `tsconfig.app.json` enforces `strict`, `noUnusedLocals`, `noUnusedParameters`, `noUncheckedIndexedAccess`, and `exactOptionalPropertyTypes`.
  - When constructing objects with optional properties, conditionally spread them (`...(x !== undefined ? { x } : {})`) rather than passing `x: undefined`.
  - Treat snapshot and trace properties as `readonly` and never mutate trace state in place.
- **Modular Components**: Keep components focused on one panel or interaction. Prefer composition and typed props over shared mutable singletons or global contexts until state complexity warrants it.
- **Design Tokens & Visual Restraint (Deep Focus Theme)**:
  - Trace uses the **Deep Focus** palette — a calm, deep-ocean scientific workspace defined centrally in `src/index.css` `@theme`:
    - Surfaces & neutral foundation: `--color-bg` (`#101820`, main background), `--color-editor` (`#141F28`, Monaco editor), `--color-surface` (`#192D38`, visualization surface), `--color-line` (`#304651`, borders & grids), `--color-ink` (`#E5EDF5`, primary text), `--color-ink-muted` (`#91A9B8`, secondary text), `--color-neutral` (`#5B717E`, inactive/visited elements).
    - Semantic accents: `--color-blue` / `--color-select` (`#5D9CEC`, navigation, selection, secondary interactions), `--color-teal` / `--color-accent` / `--color-ok` (`#64C9B4`, active execution, primary buttons, successful progress), `--color-yellow` / `--color-mut` / `--color-warn` (`#F4C95D`, rare — new variables, mutations, discovery, important intermediate results), `--color-red` / `--color-err` (`#FF686B`, rare — exceptions, errors, critical warnings).
  - Reserve yellow and red strictly for meaningful events (never as dominant background washes), and pair every state color with labels, borders, or shapes (e.g., dashed tuple/decision nodes, `aria-current="step"`, change tooltips) for accessibility.
  - Keep WCAG AA contrast across all surfaces (e.g., `#101820` ink on `#64C9B4` primary controls; `#E5EDF5` / `#91A9B8` on `#101820`, `#141F28`, and `#192D38`).
  - Use `IBM Plex Sans` for UI chrome, `Silkscreen` for the TRACE wordmark and headings, and `JetBrains Mono` (with `tabular-nums` for counters/line numbers) for code, values, addresses, and console output.
  - Keep surfaces flat with 1px hairline borders; avoid decorative gradients or nested rounded cards.
  - Opening 3D scene (`src/components/opening/*`) shares the Deep Focus palette: deep ocean blue, teal, and graphite wireframes/layers with occasional yellow data pulses and rare red diagnostic signals.
  - Respect `prefers-reduced-motion`, keep interactive press/color transitions snappy, and keep paused states visually calm (no looping glow pulses). The one-shot `discover-flash` animation subtly highlights newly created or mutated variables in yellow.
- **Curated Examples (`src/engine/samples.ts`)**: 9 Pyodide-verified programs spanning `Loops` (`fizzbuzz.py`), `Recursion` (`factorial.py`, `fibonacci.py`), `References` (`aliasing.py`, `linked_cycle.py`), `Hash Map` (`two_sum.py`), `Sorting` (`insertion_sort.py`), `OOP` (`bank_account.py`), and `Exceptions` (`safe_divide.py`). Keep `focusHint` strings plain English (no markdown backticks).
- **Keyboard Shortcuts**: Global shortcuts (`Space`, `←`, `→`, `R`) must always ignore events originating inside `.monaco-editor`, inputs, textareas, or selects. `⌘/Ctrl+Enter` triggers Run everywhere; `Escape` cancels an in-flight execution (even while the console input field is focused) or closes open popovers.
- **Interactive Input**: `ExecutionEngine.submitInput?(inputId, value)` is optional; `MockExecutionEngine` does not implement it. Any new engine must either implement the same input contract or leave it undefined. Keep pending-input prompt/value capture in immutable `ConsoleEntry` fields (`inputPrompt`, `inputValue`, `stream: 'input'`), never as ad-hoc DOM-only state.
- **Run Function**: Keep function analysis/invocation behind `ExecutionEngine.analyzeFunctions` + `ExecutionOptions.functionCall`; UI/hooks must not import Python tracer internals. Never synthesize/append calls into editor source. Never use `eval` for arguments—only Python `ast.literal_eval` inside the tracer. Keep top-level side-effect warnings honest (code still executes). Keep async rejection explicit in both UI and tracer. `MockExecutionEngine` may stub analysis.
- **Responsive Layout**: Desktop (`>= 900px`) uses resizable split panes. Narrower viewports switch cleanly to tabbed `Editor` / `Inspect` / `Console` views via `useMediaQuery`.

---

## Deployment & Cross-Origin Isolation (Required for `input()`)

Interactive `input()` uses `SharedArrayBuffer` and `Atomics.wait()` so the Pyodide worker can block synchronously mid-execution without losing Python state. Browsers expose `SharedArrayBuffer` only on cross-origin isolated documents, so both headers below are **required on the HTML document response (and should be applied site-wide to all routes/assets)**:

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Verify with `curl -sI <url> | grep -i cross-origin` and in the browser console: `crossOriginIsolated === true` and `typeof SharedArrayBuffer === 'function'`.

- **Local dev & preview**: `vite.config.ts` sets `server.headers` and `preview.headers` with both headers. Both `npm run dev` and `npm run preview` are therefore isolated out of the box.
- **Vercel**: `vercel.json` applies both headers globally (`source: "/(.*)"`), builds with `npm run build`, and serves `dist` (including `dist/pyodide/`). No extra Vercel dashboard headers are needed when `vercel.json` is deployed.
- **Other static hosts / CDNs / proxies**: Replicate both response headers at the host/CDN/reverse-proxy layer (applying them globally to HTML, JS modules, the worker bundle, WASM, and other assets is simplest and matches Vercel). Do not cache HTML without these headers.
- **Cross-origin resources under COEP**: Every cross-origin subresource must opt in via CORS or `Cross-Origin-Resource-Policy`. `index.html` loads the Google Fonts stylesheet with `crossorigin="anonymous"` (and font files from `fonts.gstatic.com` via the existing `crossorigin` preconnect) so fonts remain compatible with `require-corp`. Self-host fonts if a stricter deployment blocks them. Any future cross-origin asset (analytics, images, CDN scripts) must send CORS/CORP headers or be self-hosted.
- **Fallback behavior**: Without isolation, the rest of Trace still runs, but calling Python `input()` raises a `RuntimeError` telling the user that cross-origin isolation with `SharedArrayBuffer` support is required.

---

## Execution limits & compact traces

The Settings menu offers 500, 2,000 and 10,000 steps, persisted in `trace.step-limit`. The engine clamps requests to the hard 10,000-step cap and scales timeouts to 5/10/20 seconds for the presets. TraceLimitError preserves the recorded timeline and reports the stopping line. Compact traces store console entries once at the result level and reconstruct cumulative views in useExecution. The flowchart shows up to 96 ordinary nodes (plus terminal nodes); overflow steps have no active node rather than highlighting an unrelated one. The console retains up to 2,000 entries plus a truncation notice and any terminal error.

---

## Editor dependency security

Monaco is bundled locally through `src/components/editor/monacoSetup.ts` instead of using the CDN default in @monaco-editor/loader. Monaco 0.58.0 embeds DOMPurify 3.4.17; the npm override and Vite alias intentionally force the patched DOMPurify 3.5.2 dependency, including the sanitizer actually shipped in the browser bundle. When upgrading Monaco, reassess this alias and override against the upstream package. Verify with `npm audit` and inspect the built assets for the sanitizer version.

---

## Commands & Verification

```bash
npm run dev        # Start local Vite dev server (http://localhost:5173, COOP/COEP enabled)
npm run typecheck  # Run strict TypeScript check (tsc --noEmit)
npm run build      # Type-check project references and produce production bundle + dist/pyodide/
npm run preview    # Serve production build locally (with /pyodide/* middleware + COOP/COEP headers)
```

Before submitting changes:
1. Run `npm run typecheck` and fix all errors without weakening `tsconfig.app.json`.
2. Run `npm run build` and verify `dist/` and `dist/pyodide/` compile cleanly.
3. Confirm UI components and hooks import only from `src/engine` and `src/types/execution` (never engine internals, `inputProtocol.ts`, or Pyodide directly).
4. Verify COOP/COEP headers on dev and preview (`curl -sI`), and confirm `crossOriginIsolated === true` in the browser.
5. When touching the input path, smoke-test: string `input()` with and without prompt, `int(input())`, multiple inputs inside loops/functions/recursion, invalid numeric input (`ValueError`), empty/Unicode input, Stop/`Escape` cancellation while waiting, worker recovery on the next run, and waiting longer than the 5s timeout without triggering a timeout. Confirm console history captures prompts and submitted values and the Expressions panel still captures surrounding breakdowns.
6. When touching Run Function, smoke-test in the browser plus host Python (extracting `PYTHON_TRACER_SOURCE`): automatic function detection/signatures/defaults/keyword-only/`*args`/`**kwargs`; bubble sort mutation + return; binary search; recursive factorial; Fibonacci; multi-arg/default/no-arg functions; missing/invalid argument errors (including code-injection attempts rejected as non-literals); async rejection; top-level side-effect warning and actual ordering; unchanged editor source and original line mapping; result banner return + changed mutable arguments; function-mode `input()` suspension; error banner state; and regression checks for Run Program, interactive input, expressions, examples, and worker recovery. Verify the mobile popover fits within the viewport.
7. Visit `AGENTS.md` / engine docs when changing shared memory layout, timeout accounting, deployment headers, or the worker analyze/execute protocol.

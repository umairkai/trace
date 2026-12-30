# Trace

**See how your code thinks.**

Trace is a browser-based Python execution visualizer that makes program execution easier to understand, one step at a time.

## Features

- Write, rename, import, and download Python files.
- Execute Python in a dedicated Web Worker using Pyodide.
- Step through code or control playback with an interactive timeline.
- Choose a saved execution limit of 500, 2,000, or 10,000 steps in Settings.
- Explore variables, object references, mutations, call stacks, control flow, and expression evaluation.
- Provide interactive console input with Python's `input()`.
- Run complete programs or individual functions with Python-literal arguments.
- Explore curated examples for loops, recursion, sorting, references, and object-oriented programming.
- Enter an immersive, retro-futuristic computational workspace with the Deep Focus theme.

## Getting started

Install a recent Node.js LTS release and run:

```bash
git clone https://github.com/umairkai/trace.git
cd trace
npm ci
npm run dev
```

Open the local URL printed by Vite.

## Technology

React, TypeScript, Vite, Tailwind CSS, Monaco Editor, React Flow, Three.js, React Three Fiber, and Pyodide.

Python executes locally in the browser; no backend or AI API is required.

## Build and deploy

```bash
npm run typecheck
npm run build
npm run preview
```

Deploy the `dist` folder to a static host. Vercel configuration is included. Interactive input requires cross-origin isolation (COOP: `same-origin`, COEP: `require-corp`); these headers are configured for Vite and Vercel.

## Limitations

Trace focuses on learning and small programs. Execution time and trace size are bounded, with a hard cap of 10,000 execution steps. Recorded steps remain available after the limit is reached. The flowchart shows up to 96 regular nodes; overflow steps remain navigable in the timeline without highlighting an unrelated node. Third-party Python packages are not installed automatically, and asynchronous functions cannot be invoked through Run Function mode.

## Architecture

See [AGENTS.md](AGENTS.md) for the execution engine, UI architecture, input protocol, and development conventions.

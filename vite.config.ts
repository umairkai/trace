import { createReadStream, existsSync, mkdirSync, copyFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const PYODIDE_RUNTIME_FILES = [
  'pyodide.mjs',
  'pyodide.asm.js',
  'pyodide.asm.wasm',
  'pyodide-lock.json',
  'python_stdlib.zip',
] as const;

const MIME_TYPES: Record<string, string> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.zip': 'application/zip',
};

/**
 * Interactive Python `input()` suspends the Pyodide worker synchronously via
 * SharedArrayBuffer + Atomics. Browsers only expose SharedArrayBuffer to
 * cross-origin isolated pages, so dev, preview, and production hosts must send
 * both COOP and COEP headers on every document and asset response.
 */
const CROSS_ORIGIN_ISOLATION_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

/**
 * Serves the locally installed Pyodide runtime assets at `/pyodide/*` during
 * `vite dev` / `vite preview` and copies the runtime files into `dist/pyodide/`
 * on production builds so Pyodide works offline with zero CDN dependency.
 */
function pyodideAssetsPlugin(): Plugin {
  const sourceDir = resolve(process.cwd(), 'node_modules/pyodide');

  const attachMiddleware = (middlewares: {
    use: (
      path: string,
      handler: (
        req: { url?: string | undefined },
        res: {
          statusCode: number;
          setHeader: (name: string, value: string) => void;
          end: (body?: string) => void;
        },
        next: () => void,
      ) => void,
    ) => unknown;
  }) => {
    middlewares.use('/pyodide', (req, res, next) => {
      const cleanUrl = (req.url ?? '').split('?')[0] ?? '';
      const filename = cleanUrl.replace(/^\/+/, '');
      if (!filename || filename.includes('..') || filename.includes('/')) {
        next();
        return;
      }
      const filePath = join(sourceDir, filename);
      if (!existsSync(filePath) || !statSync(filePath).isFile()) {
        next();
        return;
      }
      const dotIndex = filename.lastIndexOf('.');
      const ext = dotIndex >= 0 ? filename.slice(dotIndex) : '';
      const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
      res.statusCode = 200;
      res.setHeader('Content-Type', mime);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      for (const [name, value] of Object.entries(CROSS_ORIGIN_ISOLATION_HEADERS)) {
        res.setHeader(name, value);
      }
      createReadStream(filePath).pipe(res as unknown as NodeJS.WritableStream);
    });
  };

  return {
    name: 'trace-pyodide-assets',
    configureServer(server) {
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares);
    },
    closeBundle() {
      const outDir = resolve(process.cwd(), 'dist/pyodide');
      if (!existsSync(outDir)) {
        mkdirSync(outDir, { recursive: true });
      }
      for (const file of PYODIDE_RUNTIME_FILES) {
        const src = join(sourceDir, file);
        const dest = join(outDir, file);
        if (existsSync(src)) {
          copyFileSync(src, dest);
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), pyodideAssetsPlugin()],
  resolve: {
    alias: [
      // Monaco 0.58 embeds DOMPurify 3.4.17 as an ESM module. Redirect
      // that import to the patched npm dependency, not just its lockfile.
      { find: /^\.\/dompurify\/dompurify\.js$/, replacement: 'dompurify' },
    ],
  },
  optimizeDeps: {
    exclude: ['pyodide'],
  },
  worker: {
    format: 'es',
  },
  server: {
    port: 5173,
    headers: CROSS_ORIGIN_ISOLATION_HEADERS,
  },
  preview: {
    headers: CROSS_ORIGIN_ISOLATION_HEADERS,
  },
});

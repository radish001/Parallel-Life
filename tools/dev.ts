import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { launch } from '../app/src/server.ts';
import type { buildApp } from '../app/src/http.ts';

// Only these files are public. In particular, the workspace and app/data are never served.
export function preview(app: Awaited<ReturnType<typeof buildApp>>) {
  function asset(url: string, path: string, mime: string) {
    app.get(url, async (_req, reply) => {
      const file = await readFile(new URL(`../${path}`, import.meta.url));
      return reply.type(mime).send(file);
    });
  }
  asset('/', 'client/preview/index.html', 'text/html; charset=utf-8');
  asset('/style.css', 'client/preview/style.css', 'text/css; charset=utf-8');
  for (const name of ['bookshop', 'keeper']) {
    asset(`/${name}.png`, `client/assets/resources/${name}.png`, 'image/png');
  }
  for (const name of ['menu', 'x', 'arrow-left', 'arrow-right', 'notebook-pen', 'contact-round',
    'book-open', 'chevron-right', 'leaf', 'plus', 'map-pin', 'pencil', 'rotate-cw']) {
    asset(`/icons/${name}.svg`, `node_modules/lucide-static/icons/${name}.svg`, 'image/svg+xml');
  }
  for (const module of ['preview/main', 'assets/scripts/Session']) {
    app.get(`/${module}.js`, async (_req, reply) => {
      const source = await readFile(new URL(`../client/${module}.ts`, import.meta.url), 'utf8');
      const result = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } });
      return reply.type('text/javascript; charset=utf-8').send(result.outputText);
    });
  }
}

if (import.meta.main) await launch(preview);

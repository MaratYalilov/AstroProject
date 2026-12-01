import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import ts from 'typescript';

// Transpile individual TS modules in memory without starting Astro.
const require = createRequire(import.meta.url);
const cache = new Map();

export function load(relative) {
  const raw = relative.endsWith('?raw');
  let file = path.resolve(raw ? relative.slice(0, -4) : relative);
  if (!path.extname(file)) file += fs.existsSync(file + '.ts') ? '.ts' : '.tsx';
  const key = file + (raw ? '?raw' : '');
  if (cache.has(key)) return cache.get(key).exports;
  const module = { exports: {} };
  cache.set(key, module);
  const source = fs.readFileSync(file, 'utf8');
  if (raw) module.exports = source;
  else if (file.endsWith('.json')) module.exports = JSON.parse(source);
  else {
    const result = ts.transpileModule(source, {
      fileName: file,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
        jsx: ts.JsxEmit.ReactJSX,
      },
    });
    new Function('module', 'exports', 'require', result.outputText)(module, module.exports,
      specifier => specifier.startsWith('.') ? load(path.resolve(path.dirname(file), specifier)) : require(specifier));
  }
  return module.exports;
}

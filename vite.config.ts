import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// React JSX is compiled by Vite's built-in transformer (no extra plugin dependency).
// ATLAS_BASE is the path the app is served from: '/' locally and in the Codespace, '/ATLAS-PROJECT/' on GitHub Pages.
export default defineConfig({
  base: process.env.ATLAS_BASE ?? '/',
  plugins: [{
    name: 'atlas-precache',
    apply: 'build',
    writeBundle(options, bundle) {
      const outDir = options.dir ?? 'dist';
      const assets = Object.keys(bundle).filter(p => p.startsWith('assets/') && !p.endsWith('.map')).sort();
      const template = readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8');
      const version = createHash('sha256').update(template).update(JSON.stringify(assets))
        .update(readFileSync(resolve(outDir, 'index.html'))).digest('hex').slice(0, 16);
      writeFileSync(resolve(outDir, 'sw.js'), template.replace('__BUILD_VERSION__', version)
        .replace('const BUILD_ASSETS = [];', `const BUILD_ASSETS = ${JSON.stringify(assets)};`));
    }
  }],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  oxc: { jsx: { runtime: 'automatic' } },
  build: { target: 'safari16', sourcemap: true },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});

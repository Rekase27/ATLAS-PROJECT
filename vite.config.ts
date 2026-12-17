import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// React JSX is compiled by Vite's built-in transformer (no extra plugin dependency).
// ATLAS_BASE is the path the app is served from: '/' locally and in the Codespace, '/ATLAS-PROJECT/' on GitHub Pages.
export default defineConfig({
  base: process.env.ATLAS_BASE ?? '/',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  oxc: { jsx: { runtime: 'automatic' } },
  build: { target: 'safari16', sourcemap: true },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});

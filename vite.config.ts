import { defineConfig } from 'vitest/config';

// React JSX is compiled by Vite's built-in transformer (no extra plugin dependency).
export default defineConfig({
  oxc: { jsx: { runtime: 'automatic' } },
  build: { target: 'safari16', sourcemap: true },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});

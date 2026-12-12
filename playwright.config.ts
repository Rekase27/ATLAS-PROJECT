import { defineConfig, devices } from '@playwright/test';

// WebKit approximates iPad Safari. It is NOT a substitute for testing on a real iPad.
export default defineConfig({
  testDir: 'tests/e2e',
  reporter: 'list',
  use: { baseURL: 'http://localhost:4173' },
  webServer: { command: 'npm run build && npx vite preview --port 4173 --strictPort', port: 4173, reuseExistingServer: false, timeout: 120_000 },
  projects: [{ name: 'ipad-webkit', use: { ...devices['iPad Pro 11'] } }],
});

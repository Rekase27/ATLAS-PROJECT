import { devices, expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('app shell loads with manifest and iOS meta tags', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'ATLAS', level: 1 })).toBeVisible();
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  const manifest = await (await page.request.get('/manifest.webmanifest')).json();
  expect(manifest.display).toBe('standalone');
  expect(manifest.icons.length).toBeGreaterThan(0);
  for (const icon of manifest.icons) expect((await page.request.get(icon.src)).ok()).toBe(true);
});

// Playwright's default contexts are ephemeral, which behaves like Safari Private Browsing:
// OPFS exists but is blocked. The app must say so instead of failing silently.
test('ephemeral session: storage reported as blocked, self-check fails safely', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('opfs')).toContainText('Unavailable');
  await page.getByRole('button', { name: 'Run self-check' }).click();
  await expect(page.getByTestId('selfcheck-result')).toHaveText(/^FAIL/);
});

test('persistent profile: OPFS self-check passes', async ({ browser, baseURL }) => {
  const dir = mkdtempSync(join(tmpdir(), 'atlas-wk-'));
  const { defaultBrowserType: _ignored, ...ipad } = devices['iPad Pro 11'];
  const context = await browser.browserType().launchPersistentContext(dir, { ...ipad, baseURL: baseURL! });
  try {
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.getByTestId('opfs')).toHaveText('Available');
    await page.getByRole('button', { name: 'Run self-check' }).click();
    await expect(page.getByTestId('selfcheck-result')).toHaveText('PASS: create → save → conflict-copy → trash → cleanup');
    // The scratch vault must be removed afterwards — the self-check must not leave data behind.
    const leftovers = await page.evaluate(async () => {
      const names: string[] = [];
      const root = await navigator.storage.getDirectory();
      for await (const h of (root as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) names.push(h.name);
      return names;
    });
    expect(leftovers.filter((n: string) => n.startsWith('atlas-selfcheck-'))).toEqual([]);
  } finally {
    await context.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('service worker registers and shell works offline', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'ATLAS', level: 1 })).toBeVisible();
  await context.setOffline(false);
});

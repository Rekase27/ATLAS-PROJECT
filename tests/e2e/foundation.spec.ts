import { expect, test } from '@playwright/test';
import { withPersistentContext } from './helpers';

test('app shell loads with manifest and iOS meta tags', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  const manifest = await (await page.request.get('/manifest.webmanifest')).json();
  expect(manifest.display).toBe('standalone');
  for (const icon of manifest.icons) expect((await page.request.get(icon.src)).ok()).toBe(true);
});

// Ephemeral contexts behave like Safari Private Browsing: OPFS is blocked.
test('private-style session: temporary-vault warning and self-check fails safely', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('temp-banner')).toContainText('temporary');
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByTestId('opfs')).toContainText('Unavailable');
  await page.getByRole('button', { name: 'Run self-check' }).click();
  await expect(page.getByTestId('selfcheck-result')).toHaveText(/^FAIL/);
});

test('persistent profile: OPFS self-check passes and leaves nothing behind', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.getByTestId('temp-banner')).toHaveCount(0);
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByTestId('opfs')).toHaveText('Available');
    await page.getByRole('button', { name: 'Run self-check' }).click();
    await expect(page.getByTestId('selfcheck-result')).toHaveText('PASS: create → save → conflict-copy → trash → cleanup');
    const leftovers = await page.evaluate(async () => {
      const names: string[] = [];
      const root = await navigator.storage.getDirectory();
      for await (const h of (root as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) names.push(h.name);
      return names;
    });
    expect(leftovers.filter((n: string) => n.startsWith('atlas-selfcheck-'))).toEqual([]);
  });
});

test('service worker registers and shell works offline', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  await context.setOffline(false);
});

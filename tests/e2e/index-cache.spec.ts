import { expect, test } from '@playwright/test';
import { withPersistentContext, writeVaultFile } from './helpers';

test('index cache: opens from the cache, then catches up with files changed outside it', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await writeVaultFile(page, 'Alpha.md', 'river notes');
    await page.reload();
    await expect(page.getByRole('tree', { name: 'Notes' }).getByRole('treeitem')).toHaveCount(1);
    // The cache is written in the background after the index is built.
    await expect
      .poll(() =>
        page.evaluate(async () => {
          try {
            const atlas = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('vault')).getDirectoryHandle('.atlas');
            return (await (await atlas.getFileHandle('index-cache.json')).getFile()).text();
          } catch {
            return '';
          }
        }),
      )
      .toContain('river notes');

    // A file the cache has never seen (as after an import in another tab): search finds it once the fresh build lands.
    await writeVaultFile(page, 'Fresh.md', 'mountain notes');
    await page.reload();
    await page.getByRole('tab', { name: 'Search' }).click();
    await page.getByRole('searchbox').first().fill('mountain');
    await expect(page.locator('.result').filter({ hasText: 'Fresh' })).toBeVisible();
  });
});

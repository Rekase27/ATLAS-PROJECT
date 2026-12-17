import { expect, test } from '@playwright/test';
import { withPersistentContext, writeVaultFile } from './helpers';

// Storage refused the way Safari Private Browsing refuses it (forced here so the test does not depend on the engine).
test('blocked storage: the banner opens step-by-step help', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.storage.getDirectory = () => Promise.reject(new DOMException('The operation is insecure.', 'SecurityError'));
  });
  await page.goto('/');
  const banner = page.getByTestId('temp-banner');
  await expect(banner).toContainText('temporary');
  await banner.getByRole('button', { name: 'How to fix' }).click();
  const help = page.getByRole('dialog', { name: "Notes aren't being saved" });
  await expect(help).toContainText('Leave Private Browsing');
  await expect(help).toContainText('Block All Cookies');
  await expect(help).toContainText('Reason reported by Safari');
  await help.getByRole('button', { name: 'Got it' }).click();
  await expect(help).toBeHidden();
  // Install guidance is not offered while storage is blocked: installing would not help yet.
  await expect(page.getByTestId('install-hint')).toHaveCount(0);
});

test('install guide: offered in a Safari tab, hidden for good after "Don\'t show again"', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    const hint = page.getByTestId('install-hint');
    await expect(hint).toBeVisible();
    await hint.click();
    const guide = page.getByRole('dialog', { name: 'Add ATLAS to your Home Screen' });
    await expect(guide).toContainText('Add to Home Screen');
    await guide.getByRole('button', { name: "Don't show again" }).click();
    await expect(hint).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await expect(page.getByTestId('install-hint')).toHaveCount(0);
    // Still reachable from Settings.
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'How to install' }).click();
    await expect(page.getByRole('dialog', { name: 'Add ATLAS to your Home Screen' })).toBeVisible();
  });
});

test('file tree: arrow keys move, open and close folders; Enter opens a note', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await writeVaultFile(page, 'Alpha.md', 'a');
    await writeVaultFile(page, 'Projects/Beta.md', 'b');
    await writeVaultFile(page, 'Projects/Gamma.md', 'c');
    await page.reload();
    const tree = page.getByRole('tree', { name: 'Notes' });
    await expect(tree.getByRole('treeitem')).toHaveCount(4);
    // One Tab stop for the whole tree.
    await expect(tree.locator('[tabindex="0"]')).toHaveCount(1);

    const row = (name: string) => tree.getByRole('button', { name, exact: true });
    await tree.locator('[tabindex="0"]').focus();
    await expect(row('Projects')).toBeFocused();
    await page.keyboard.press('ArrowLeft'); // close the folder
    await expect(tree.getByRole('treeitem')).toHaveCount(2);
    await page.keyboard.press('ArrowRight'); // open it again
    await expect(tree.getByRole('treeitem')).toHaveCount(4);
    await page.keyboard.press('ArrowRight'); // into its first child
    await expect(row('Beta')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(row('Gamma')).toBeFocused();
    await page.keyboard.press('ArrowLeft'); // back to the parent folder
    await expect(row('Projects')).toBeFocused();
    await page.keyboard.press('End');
    await expect(row('Alpha')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'Alpha' })).toBeVisible();
  });
});

test('⌥⌘N creates a note where Safari keeps ⌘N for itself', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await page.keyboard.press('Alt+Meta+KeyN');
    await expect(page.getByRole('dialog', { name: 'New note' })).toBeVisible();
  });
});

test('sidebar rail: one Tab stop, arrow keys switch views', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    const rail = page.getByRole('tablist', { name: 'Sidebar view' });
    await expect(rail.locator('[tabindex="0"]')).toHaveCount(1);
    await rail.getByRole('tab', { name: 'Files' }).focus();
    await page.keyboard.press('ArrowDown');
    await expect(rail.getByRole('tab', { name: 'Search' })).toBeFocused();
    await expect(rail.getByRole('tab', { name: 'Search' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('End');
    await expect(rail.getByRole('tab', { name: 'Graph' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(rail.getByRole('tab', { name: 'Files' })).toBeFocused();
  });
});

// Safari before 26 has OPFS but no createWritable on the main thread (seen on the owner's iPad, 2026-12-18).
test('Safari without createWritable: notes are saved through the worker fallback', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    await ctx.addInitScript(() => {
      delete (FileSystemFileHandle.prototype as unknown as Record<string, unknown>).createWritable;
    });
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await expect(page.getByTestId('temp-banner')).toHaveCount(0);

    await page.getByRole('button', { name: 'New note' }).first().click();
    await page.getByLabel(/^Name/).fill('Projects/Kept');
    await page.getByRole('button', { name: 'Create' }).click();
    await page.getByLabel('Note text').fill('# Kept\n\nWritten without createWritable.');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    // Overwrite with shorter text: the tail must be cut.
    await page.getByLabel('Note text').fill('short');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();

    await page.reload();
    await page.getByRole('tree').getByRole('button', { name: 'Kept' }).click();
    await expect(page.getByLabel('Note text')).toHaveValue('short');

    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByTestId('opfs')).toContainText('compatibility mode');
    await page.getByRole('button', { name: 'Run self-check' }).click();
    await expect(page.getByTestId('selfcheck-result')).toHaveText(/^PASS/, { timeout: 15000 });
  });
});

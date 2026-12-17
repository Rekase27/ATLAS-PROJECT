import { expect, test, type Page } from '@playwright/test';
import { withPersistentContext } from './helpers';

async function createNote(page: Page, name: string) {
  await page.getByRole('button', { name: 'New note' }).first().click();
  await page.getByLabel(/^Name/).fill(name);
  await page.getByRole('button', { name: 'Create' }).click();
}

test('create, open, reject duplicate, trash, and persist across reload', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Your vault is empty' })).toBeVisible();

    await createNote(page, 'Projects/First idea');
    await expect(page.getByRole('heading', { level: 1, name: 'First idea' })).toBeVisible();
    await expect(page.getByLabel('Note text')).toHaveValue('# First idea\n');
    const tree = page.getByRole('tree', { name: 'Notes' });
    await expect(tree.getByRole('button', { name: 'Projects' })).toBeVisible();
    await expect(tree.getByRole('button', { name: 'First idea' })).toBeVisible();

    // Duplicate name is refused and the original is untouched.
    await createNote(page, 'Projects/First idea');
    await expect(page.getByRole('alert')).toHaveText('A note with that name already exists.');
    await page.getByRole('button', { name: 'Cancel' }).click();

    // Invalid path is refused.
    await createNote(page, '../escape');
    await expect(page.getByRole('alert')).toContainText('Invalid vault path');
    await page.getByRole('button', { name: 'Cancel' }).click();

    await createNote(page, 'Second');
    await expect(page.getByRole('heading', { level: 1, name: 'Second' })).toBeVisible(); // created before reloading
    await page.reload();
    await expect(tree.getByRole('button', { name: 'Second' })).toBeVisible();
    await tree.getByRole('button', { name: 'First idea' }).click();
    await expect(page.getByLabel('Note text')).toHaveValue('# First idea\n');

    // Trash: confirmation, then the note leaves the tree but its content is kept in .trash.
    await page.getByRole('button', { name: 'Move note to Trash' }).click();
    await page.getByRole('button', { name: 'Move to Trash' }).click();
    await expect(page.getByRole('status')).toContainText('Moved “First idea” to Trash');
    await expect(tree.getByRole('button', { name: 'First idea' })).toHaveCount(0);
    const trashed = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const vault = await root.getDirectoryHandle('vault');
      const trash = await vault.getDirectoryHandle('.trash');
      const out: string[] = [];
      const walk = async (d: FileSystemDirectoryHandle, prefix: string) => {
        for await (const h of (d as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
          if (h.kind === 'directory') await walk(h as FileSystemDirectoryHandle, `${prefix}${h.name}/`);
          else out.push(`${prefix}${h.name}:${await (await (h as FileSystemFileHandle).getFile()).text()}`);
        }
      };
      await walk(trash, '');
      return out;
    });
    expect(trashed).toHaveLength(1);
    expect(trashed[0]).toMatch(/^[\d-]+_\d{6}\/Projects\/First idea\.md:# First idea\n$/);
  });
});

test('keyboard shortcuts toggle panes and open dialogs', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    const sidebar = page.getByRole('navigation', { name: 'Vault' });
    await expect(sidebar).toBeVisible();
    await page.keyboard.press('Meta+Backslash');
    await expect(sidebar).toHaveCount(0);
    await page.keyboard.press('Meta+Backslash');
    await expect(sidebar).toBeVisible();
    await page.keyboard.press('Meta+Shift+KeyI');
    await expect(page.getByRole('complementary', { name: 'Inspector' })).toBeVisible();
    await page.keyboard.press('Meta+KeyN');
    await expect(page.getByLabel(/^Name/)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByLabel(/^Name/)).toBeHidden();
    // Pane visibility is remembered.
    await page.reload();
    await expect(page.getByRole('complementary', { name: 'Inspector' })).toBeVisible();
  });
});

test('compact width (Slide Over): sidebar is an overlay that closes after choosing a note', async ({ browser, baseURL }) => {
  await withPersistentContext(
    browser,
    baseURL!,
    async (ctx) => {
      const page = await ctx.newPage();
      await page.goto('/');
      const sidebar = page.getByRole('navigation', { name: 'Vault' });
      await expect(sidebar).toHaveCount(0);
      await createNote(page, 'Narrow');
      await page.getByRole('button', { name: 'Toggle sidebar' }).click();
      await expect(sidebar).toBeVisible();
      await sidebar.getByRole('button', { name: 'Narrow' }).click();
      await expect(sidebar).toHaveCount(0);
      await expect(page.getByRole('heading', { level: 1, name: 'Narrow' })).toBeVisible();
    },
    { width: 375, height: 800 },
  );
});

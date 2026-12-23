import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readVaultFile, withPersistentContext, writeVaultFile } from './helpers';

/** The ⋯ button of one folder row. */
const folderActions = (page: Page, name: string) =>
  page.locator('li.tree-folder', { has: page.getByRole('button', { name, exact: true }) }).last().getByRole('button', { name: 'Folder actions' });

test('folders: create, add a note inside, rename with links kept, and move to Trash', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await writeVaultFile(page, 'Specs/Handover.md', '# Handover\n');
    await writeVaultFile(page, 'Home.md', 'See [[Specs/Handover|the handover]].\n');
    await page.reload();
    const tree = page.getByRole('tree', { name: 'Notes' });
    await expect(tree.getByRole('button', { name: 'Specs', exact: true })).toBeVisible();

    // An empty folder from the Files header.
    await page.getByRole('button', { name: 'New folder' }).click();
    await page.getByRole('dialog', { name: 'New folder' }).getByLabel('Folder name').fill('Ideas');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(tree.getByRole('button', { name: 'Ideas', exact: true })).toBeVisible();

    // A note inside it, from the folder's actions.
    await folderActions(page, 'Ideas').click();
    await page.getByRole('button', { name: 'New note in this folder' }).click();
    const newNote = page.getByRole('dialog', { name: 'New note' }).getByLabel('Name');
    await expect(newNote).toHaveValue('Ideas/Untitled');
    await newNote.fill('Ideas/First idea');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.locator('#note-title').filter({ hasText: 'First idea' })).toBeVisible();
    await expect.poll(() => readVaultFile(page, 'Ideas/First idea.md')).toBe('# First idea\n');

    // Rename a folder: the link from outside follows.
    await folderActions(page, 'Specs').click();
    await page.getByRole('button', { name: 'Rename or move', exact: true }).click();
    await page.getByRole('dialog', { name: 'Rename or move folder' }).getByLabel(/^Folder name/).fill('NEXUS/Specs');
    await page.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(page.getByText(/1 note\(s\) outside the folder link to notes in “Specs”/)).toBeVisible();
    await page.getByRole('button', { name: 'Move and update links' }).click();
    await expect.poll(() => readVaultFile(page, 'Home.md')).toBe('See [[NEXUS/Specs/Handover|the handover]].\n');
    await expect.poll(() => readVaultFile(page, 'NEXUS/Specs/Handover.md')).toBe('# Handover\n');
    expect(await readVaultFile(page, 'Specs/Handover.md')).toBeNull();
    await expect(tree.getByRole('button', { name: 'NEXUS', exact: true })).toBeVisible();

    // Move a folder to the Trash; its note can be restored.
    await folderActions(page, 'Ideas').click();
    await page.getByRole('button', { name: 'Move to Trash' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Move to Trash' }).click();
    await expect(page.getByText(/Moved folder “Ideas” to Trash \(1 file\)/)).toBeVisible();
    await expect(tree.getByRole('button', { name: 'Ideas', exact: true })).toHaveCount(0);
    expect(await readVaultFile(page, 'Ideas/First idea.md')).toBeNull();
    await expect(page.getByRole('button', { name: /Trash \(1\)/ })).toBeVisible();
  });
});

test('a heading that repeats the title with an emoji in front is not shown twice', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await writeVaultFile(page, 'Agent Operating Guide.md', '# 🧭 Agent Operating Guide\n\nBody text.\n');
    await page.reload();
    await page.getByRole('tree', { name: 'Notes' }).getByRole('button', { name: 'Agent Operating Guide' }).click();
    await page.getByRole('button', { name: 'Preview' }).click();
    await expect(page.getByTestId('preview').getByText('Body text.')).toBeVisible();
    await expect(page.getByTestId('preview').getByRole('heading', { level: 1 })).toHaveCount(0);
  });
});

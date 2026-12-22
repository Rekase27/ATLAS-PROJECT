import { expect, test } from '@playwright/test';
import { withPersistentContext, writeVaultFile } from './helpers';

/** About 300,000 characters in 600 sections, like a long spec copied from Notion. */
function longNote(): string {
  let s = '# Long spec\n\nIntro.\n\n';
  for (let i = 1; i <= 600; i++) {
    s += `## Part ${i}\n\nRuntime ownership evidence for part ${i}, see [[Short]].\n\n| A | B |\n| --- | --- |\n| ${i} | x |\n\n`;
    s += `${'Each runtime keeps its own execution journal and reports fresh status. '.repeat(5)}\n\n`;
  }
  return `${s}## Final part\n\nThe last line of the note.\n`;
}

test('a very long note opens, previews in full, saves and is found by search', async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await writeVaultFile(page, 'Long spec.md', longNote());
    await writeVaultFile(page, 'Short.md', '# Short\n');
    await page.reload();
    const tree = page.getByRole('tree', { name: 'Notes' });
    await tree.getByRole('treeitem', { name: 'Long spec', exact: true }).click();
    const editor = page.getByRole('textbox', { name: 'Note text' });
    await expect(editor).toHaveValue(/The last line of the note\./);

    // Preview shows the top at once and the rest shortly after; links in later sections work.
    await page.getByRole('button', { name: 'Preview' }).click();
    const preview = page.getByTestId('preview');
    await expect(preview.getByRole('heading', { name: 'Part 1', exact: true })).toBeVisible();
    await expect(preview).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 });
    await expect(preview.getByRole('heading', { name: 'Final part' })).toHaveCount(1);
    await expect(preview.getByRole('heading', { level: 2 })).toHaveCount(601);
    await preview.getByRole('heading', { name: 'Final part' }).scrollIntoViewIfNeeded();
    await expect(preview.getByText('The last line of the note.')).toBeVisible();

    // Edit at the end and save; search finds the new word straight away.
    await page.getByRole('button', { name: 'Edit' }).click();
    await editor.focus();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' quokka');
    await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
    await page.getByRole('tab', { name: 'Search' }).click();
    await page.getByRole('searchbox').first().fill('quokka');
    await expect(page.locator('.result').filter({ hasText: 'Long spec' })).toBeVisible();

    // The saved text is what is on disk.
    await page.reload();
    await tree.getByRole('treeitem', { name: 'Long spec', exact: true }).click();
    await expect(editor).toHaveValue(/note\.\n quokka$/);
  });
});

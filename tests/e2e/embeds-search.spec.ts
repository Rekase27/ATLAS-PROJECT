import { expect, test } from '@playwright/test';
import { withPersistentContext, writeVaultFile } from './helpers';

test('note embeds: shown in Preview, kept current, and the heading opens the note', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await writeVaultFile(page, 'Recipe.md', '# Recipe\n\nMix flour.\n\n## Steps\n\n1. Bake slowly\n');
    await writeVaultFile(page, 'Menu.md', '# Menu\n\nTonight:\n\n![[Recipe#Steps]]\n\nThen dessert.\n');
    await page.reload();
    const tree = page.getByRole('tree', { name: 'Notes' });
    await tree.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByRole('button', { name: 'Preview' }).click();
    const embed = page.getByTestId('preview').locator('.note-embed');
    await expect(embed).toContainText('Bake slowly');
    await expect(embed).not.toContainText('Mix flour');
    await embed.getByRole('link', { name: 'Recipe › Steps' }).click();
    await expect(page.locator('#note-title').filter({ hasText: 'Recipe' })).toBeVisible();
  });
});

test('search operators narrow the results', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await writeVaultFile(page, 'Trips/Tokyo.md', '# Tokyo\n\nRamen at the night market. #travel\n');
    await writeVaultFile(page, 'Trips/Paris.md', '# Paris\n\nA market at night, then rain. #travel\n');
    await writeVaultFile(page, 'Work/Market plan.md', '# Market plan\n\nThe market for notes. #work\n');
    await page.reload();
    await page.getByRole('tab', { name: 'Search' }).click();
    const box = page.getByRole('searchbox', { name: 'Search notes' });
    await expect(page.getByText(/Narrow it down with/)).toBeVisible();
    const results = page.getByRole('list', { name: 'Search results' }).getByRole('button');
    await box.fill('market');
    await expect(results).toHaveCount(3);
    await box.fill('market tag:travel -rain');
    await expect(results).toHaveCount(1);
    await expect(results.first()).toContainText('Tokyo');
    await box.fill('path:work');
    await expect(results).toHaveCount(1);
    await expect(results.first()).toContainText('Market plan');
    await box.fill('"night market"');
    await expect(results).toHaveCount(1);
  });
});

import { expect, test, type Page } from '@playwright/test';
import { withPersistentContext } from './helpers';

const title = (page: Page) => page.locator('#note-title');

async function note(page: Page, name: string, body: string) {
  await page.getByRole('button', { name: 'New note' }).first().click();
  await page.getByLabel(/^Name/).fill(name);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(title(page)).toHaveText(name.split('/').pop()!);
  await page.getByLabel('Note text').fill(body);
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 5000 });
}

test('full-text search finds edited content and opens results; stays in sync after edits', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Reading/Systems', 'Stocks and flows are the core of systems thinking.');
    await note(page, 'Groceries', 'oranges, bread');

    await page.keyboard.press('Meta+Shift+KeyF');
    const box = page.getByRole('searchbox', { name: 'Search notes' });
    await expect(box).toBeFocused();
    await box.fill('flows');
    const results = page.getByRole('list', { name: 'Search results' });
    await expect(page.getByTestId('search-count')).toHaveText('1 result');
    await expect(results.locator('mark')).toHaveText('flows');
    await results.getByRole('button', { name: /Systems/ }).click();
    await expect(title(page)).toHaveText('Systems');

    // Edit a note; the search index follows without a reload.
    await page.getByLabel('Note text').fill('Now about feedback loops instead.');
    await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 5000 });
    await box.fill('flows');
    await expect(page.getByTestId('search-count')).toHaveText('No results');
    await box.fill('feedback');
    await expect(page.getByTestId('search-count')).toHaveText('1 result');

    // Survives reload (index rebuilt from files).
    await page.reload();
    await page.getByRole('tab', { name: 'Search' }).click();
    await page.getByRole('searchbox', { name: 'Search notes' }).fill('oranges');
    await expect(page.getByRole('list', { name: 'Search results' }).getByRole('button', { name: /Groceries/ })).toBeVisible();
  });
});

test('tags: clicking a tag in preview opens the tag browser with its notes', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'One', 'First #research note');
    await note(page, 'Two', '---\ntags: [research, draft]\n---\nSecond');
    await page.getByRole('button', { name: 'Preview' }).click();
    await page.getByRole('tree').getByRole('button', { name: 'One' }).click();
    await page.getByTestId('preview').getByRole('link', { name: '#research' }).click();
    const list = page.getByRole('list', { name: 'Notes tagged research' });
    await expect(list.getByRole('button')).toHaveText(['One', 'Two']);
    await page.getByRole('button', { name: 'All tags' }).click();
    await expect(page.getByRole('list', { name: 'Tags' }).getByRole('button')).toHaveText(['#draft1', '#research2']);
  });
});

test('quick switcher: fuzzy open with keyboard, and create when nothing matches', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Projects/ATLAS roadmap', 'plan');
    await note(page, 'Recipes', 'soup');
    await page.keyboard.press('Meta+KeyO');
    const input = page.getByRole('combobox', { name: 'Note name' });
    await expect(input).toBeFocused();
    await input.fill('atrd');
    await expect(page.getByRole('option').first()).toContainText('ATLAS roadmap');
    await input.press('Enter');
    await expect(title(page)).toHaveText('ATLAS roadmap');

    await page.keyboard.press('Meta+KeyO');
    await input.fill('Brand new idea');
    await expect(page.getByRole('option', { name: 'Create “Brand new idea”' })).toBeVisible();
    await input.press('ArrowDown'); // nothing else matches; stays on the create item
    await input.press('Enter');
    await expect(title(page)).toHaveText('Brand new idea');
  });
});

test('unlinked mentions appear in the inspector and disappear once linked', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Zettelkasten', 'A method.');
    await note(page, 'Journal', 'Today I read about zettelkasten again.');
    await page.getByRole('tree').getByRole('button', { name: 'Zettelkasten' }).click();
    await page.getByRole('button', { name: 'Toggle inspector' }).click();
    const mentions = page.getByTestId('mentions');
    await expect(mentions.getByRole('button', { name: 'Journal' })).toBeVisible();
    await expect(mentions.locator('mark')).toHaveText('zettelkasten');

    await mentions.getByRole('button', { name: 'Journal' }).click();
    // Wait until Journal is actually loaded, or the text would go into the previous note's editor.
    await expect(title(page)).toHaveText('Journal');
    await expect(page.getByLabel('Note text')).toHaveValue('Today I read about zettelkasten again.');
    await page.getByLabel('Note text').fill('Today I read about [[Zettelkasten]] again.');
    await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 5000 });
    await page.getByTestId('outgoing').getByRole('button', { name: 'Zettelkasten' }).click();
    await expect(page.getByTestId('mentions')).toHaveCount(0);
    await expect(page.getByTestId('backlinks').getByRole('button', { name: 'Journal' })).toBeVisible();
  });
});

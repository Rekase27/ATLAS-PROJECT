import { expect, test, type Page } from '@playwright/test';
import { withPersistentContext } from './helpers';

async function createNote(page: Page, name: string) {
  await page.getByRole('button', { name: 'New note' }).first().click();
  await page.getByLabel(/^Name/).fill(name);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.locator('#note-title').filter({ hasText: name.split('/').pop()! })).toBeVisible();
}

async function readFile(page: Page, path: string): Promise<string | null> {
  return page.evaluate(async (p) => {
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('vault');
    const parts = p.split('/');
    try {
      for (const seg of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(seg);
      return await (await (await dir.getFileHandle(parts.at(-1)!)).getFile()).text();
    } catch {
      return null;
    }
  }, path);
}

async function type(page: Page, text: string) {
  const editor = page.getByLabel('Note text');
  await editor.fill(text);
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 5000 });
}

test('autosave writes Markdown to the file and survives reload', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await createNote(page, 'Journal');
    await page.getByLabel('Note text').fill('# Journal\n\nFirst thought.');
    await expect(page.getByTestId('save-status')).toHaveText('Edited');
    await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 5000 });
    expect(await readFile(page, 'Journal.md')).toBe('# Journal\n\nFirst thought.');
    await page.reload();
    await page.getByRole('tree').getByRole('button', { name: 'Journal' }).click();
    await expect(page.getByLabel('Note text')).toHaveValue('# Journal\n\nFirst thought.');
  });
});

test('pending edits are flushed when switching notes before the debounce fires', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await createNote(page, 'A');
    await createNote(page, 'B');
    await page.getByRole('tree').getByRole('button', { name: 'A' }).click();
    await expect(page.locator('#note-title')).toHaveText('A'); // type into A's editor, not B's while A is opening
    await page.getByLabel('Note text').fill('quick edit');
    await page.getByRole('tree').getByRole('button', { name: 'B' }).click(); // immediately
    await expect.poll(() => readFile(page, 'A.md')).toBe('quick edit');
  });
});

test('preview renders wikilinks; links open notes, unresolved links offer creation; backlinks shown', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await createNote(page, 'Projects/Atlas');
    await createNote(page, 'Hub');
    await type(page, '# Hub\n\nSee [[Atlas|the project]] and [[Someday]] #planning\n\n<script>window.pwned=1</script>');
    await page.getByRole('button', { name: 'Preview' }).click();
    const preview = page.getByTestId('preview');
    await expect(preview.getByRole('heading', { name: 'Hub' })).toHaveCount(0); // not repeated under the title
    await expect(preview.getByRole('link', { name: 'the project' })).toBeVisible();
    await expect(preview).toContainText('<script>window.pwned=1</script>'); // shown as text, not executed
    expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined();

    await preview.getByRole('link', { name: 'the project' }).click();
    await expect(page.locator('#note-title').filter({ hasText: 'Atlas' })).toBeVisible();

    await page.getByRole('button', { name: 'Toggle inspector' }).click();
    await expect(page.getByTestId('backlinks').getByRole('button', { name: 'Hub' })).toBeVisible();
    await page.getByTestId('backlinks').getByRole('button', { name: 'Hub' }).click();

    await page.getByTestId('preview').getByRole('link', { name: 'Someday' }).click();
    await expect(page.getByText('There is no note called “Someday” yet. Create it?')).toBeVisible();
    await page.getByRole('button', { name: 'Create note' }).click();
    await expect(page.locator('#note-title').filter({ hasText: 'Someday' })).toBeVisible();
    expect(await readFile(page, 'Someday.md')).toBe('# Someday\n');
  });
});

test('rename updates links in other notes after confirmation', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await createNote(page, 'Draft');
    await createNote(page, 'Index');
    await type(page, 'Links: [[Draft]], [[Draft#Intro|intro]], `[[Draft]]`');
    await page.getByRole('tree').getByRole('button', { name: 'Draft' }).click();
    await page.getByRole('button', { name: 'Rename or move note' }).click();
    await page.getByLabel(/^New name/).fill('Essays/Final');
    await page.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(page.getByText(/2 link\(s\) point to “Draft” in 1 other note/)).toBeVisible();
    await page.getByRole('button', { name: 'Rename and update links' }).click();
    await expect(page.locator('#note-title').filter({ hasText: 'Final' })).toBeVisible();
    expect(await readFile(page, 'Index.md')).toBe('Links: [[Final]], [[Final#Intro|intro]], `[[Draft]]`');
    expect(await readFile(page, 'Draft.md')).toBeNull();
    // Polled: in WebKit a read can miss a file for a moment while the app is still writing other files (seen once in CI).
    await expect.poll(() => readFile(page, 'Essays/Final.md')).toBe('# Draft\n');
  });
});

test('editing the same note in two tabs never overwrites: the second save becomes a conflict copy', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const a = await ctx.newPage();
    await a.goto('/');
    await createNote(a, 'Shared');
    const b = await ctx.newPage();
    await b.goto('/');
    await b.getByRole('tree').getByRole('button', { name: 'Shared' }).click();

    await type(a, 'version from tab A');
    await b.getByLabel('Note text').fill('version from tab B');
    await expect(b.getByTestId('conflict-banner')).toContainText('was changed somewhere else', { timeout: 5000 });
    await expect(b.locator('#note-title')).toHaveText(/^Shared \(conflict \d{4}-\d{2}-\d{2} \d{6}\)$/);

    expect(await readFile(a, 'Shared.md')).toBe('version from tab A');
    const files = await a.evaluate(async () => {
      const out: string[] = [];
      const v = await (await navigator.storage.getDirectory()).getDirectoryHandle('vault');
      for await (const h of (v as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) out.push(h.name);
      return out;
    });
    const conflict = files.find((n: string) => n.startsWith('Shared (conflict'));
    expect(conflict).toBeTruthy();
    expect(await readFile(a, conflict!)).toBe('version from tab B');
  });
});

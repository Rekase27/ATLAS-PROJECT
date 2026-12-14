import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { readVaultFile, withPersistentContext, writeVaultFile } from './helpers';

async function note(page: Page, name: string, body: string) {
  await page.getByRole('button', { name: 'New note' }).first().click();
  await page.getByLabel(/^Name/).fill(name);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.locator('#note-title')).toHaveText(name);
  await page.getByLabel('Note text').fill(body);
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 5000 });
}

test('check vault reports problems, opens the note, and changes nothing', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    const seed: Record<string, string> = {
      '.atlas/canvas/Broken.canvas': '{bad',
      'Note.md': 'See [[Nowhere]]',
      'X (conflict 2026-12-13 101500).md': 'x',
    };
    for (const [p, c] of Object.entries(seed)) await writeVaultFile(page, p, c);
    await page.reload();
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Check vault' }).click();
    const result = page.getByTestId('check-result');
    await expect(result).toContainText('Damaged canvases (1)');
    await expect(result).toContainText("Links to notes that don't exist (1)");
    await expect(result).toContainText('Conflict, imported and restored copies (1)');
    await expect(result).toContainText('The check only reads your files. It never changes them.');
    for (const [p, c] of Object.entries(seed)) expect(await readVaultFile(page, p)).toBe(c);
    await result.getByText("Links to notes that don't exist (1)").click();
    await result.getByRole('button', { name: /Note\.md/ }).click();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeHidden();
    await expect(page.locator('#note-title')).toHaveText('Note');
  });
});

test('a clean vault checks clean', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'A', 'plain');
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Check vault' }).click();
    await expect(page.getByTestId('check-result')).toContainText('No problems found in 1 notes and 0 canvases.');
  });
});

test('storage nearly full shows an urgent notice', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    await ctx.addInitScript(() => {
      Object.defineProperty(StorageManager.prototype, 'estimate', { configurable: true, value: async () => ({ usage: 96, quota: 100 }) });
    });
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.getByTestId('storage-notice')).toHaveText('Storage about 96% full — export a backup and empty the Trash');
    await expect(page.getByTestId('storage-notice')).toHaveClass(/urgent/);
  });
});

test('storage full on save keeps the text and saves once there is room', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    await ctx.addInitScript(() => {
      const w = window as unknown as { __failWrites: boolean };
      w.__failWrites = false;
      const proto = FileSystemWritableFileStream.prototype;
      const orig = proto.write;
      proto.write = function (this: FileSystemWritableFileStream, ...args: Parameters<typeof orig>) {
        if (w.__failWrites) return Promise.reject(new DOMException('full', 'QuotaExceededError'));
        return orig.apply(this, args);
      } as typeof orig;
    });
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Draft', 'start');
    await page.evaluate(() => ((window as unknown as { __failWrites: boolean }).__failWrites = true));
    await page.getByLabel('Note text').fill('kept text');
    const banner = page.getByTestId('save-failure-banner');
    await expect(banner.locator('span').first()).toHaveText("Couldn't save — storage is full. Your text is still here. Empty the Trash to free space, and it will save again.", { timeout: 5000 });
    await expect(page.getByLabel('Note text')).toHaveValue('kept text');
    expect(await readVaultFile(page, 'Draft.md')).toBe('start');
    await page.evaluate(() => {
      (window as unknown as { __failWrites: boolean }).__failWrites = false;
      window.dispatchEvent(new Event('atlas:storage-ok'));
    });
    await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 5000 });
    await expect(banner).toHaveCount(0);
    expect(await readVaultFile(page, 'Draft.md')).toBe('kept text');
  });
});

test('storage full: switching notes keeps the unsaved text, and it saves once there is room', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    await ctx.addInitScript(() => {
      const w = window as unknown as { __failWrites: boolean };
      w.__failWrites = false;
      const proto = FileSystemWritableFileStream.prototype;
      const orig = proto.write;
      proto.write = function (this: FileSystemWritableFileStream, ...args: Parameters<typeof orig>) {
        if (w.__failWrites) return Promise.reject(new DOMException('full', 'QuotaExceededError'));
        return orig.apply(this, args);
      } as typeof orig;
    });
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'B', 'other');
    await note(page, 'A', 'start');
    await page.evaluate(() => ((window as unknown as { __failWrites: boolean }).__failWrites = true));
    await page.getByLabel('Note text').fill('precious text');
    await expect(page.getByTestId('save-failure-banner')).toBeVisible({ timeout: 5000 });
    await page.getByRole('button', { name: 'B', exact: true }).first().click();
    await expect(page.getByTestId('toast')).toContainText("hasn't saved yet");
    await expect(page.locator('#note-title')).toHaveText('A');
    await expect(page.getByLabel('Note text')).toHaveValue('precious text');
    await page.evaluate(() => ((window as unknown as { __failWrites: boolean }).__failWrites = false));
    await page.getByRole('button', { name: 'B', exact: true }).first().click();
    await expect(page.locator('#note-title')).toHaveText('B');
    expect(await readVaultFile(page, 'A.md')).toBe('precious text');
  });
});

const failWritesScript = () => {
  const w = window as unknown as { __failWrites: boolean; __copied?: string };
  w.__failWrites = false;
  const proto = FileSystemWritableFileStream.prototype;
  const orig = proto.write;
  proto.write = function (this: FileSystemWritableFileStream, ...args: Parameters<typeof orig>) {
    if (w.__failWrites) return Promise.reject(new DOMException('full', 'QuotaExceededError'));
    return orig.apply(this, args);
  } as typeof orig;
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void (w.__copied = t) } });
};

test('storage full: an export includes the unsaved text and says so', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    await ctx.addInitScript(failWritesScript);
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Draft', 'start');
    await page.evaluate(() => ((window as unknown as { __failWrites: boolean }).__failWrites = true));
    await page.getByLabel('Note text').fill('words at risk');
    const banner = page.getByTestId('save-failure-banner');
    await expect(banner).toBeVisible({ timeout: 5000 });
    const [download] = await Promise.all([page.waitForEvent('download'), banner.getByRole('button', { name: 'Export' }).click()]);
    const entries = unzipSync(new Uint8Array(readFileSync((await download.path())!)));
    expect(strFromU8(entries['Draft.md']!)).toBe('start');
    expect(strFromU8(entries['Draft (unsaved).md']!)).toBe('words at risk');
    await expect(page.getByTestId('toast')).toContainText('Draft (unsaved).md');
  });
});

test('storage full: the banner can copy the text and open the Trash', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    await ctx.addInitScript(failWritesScript);
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Draft', 'start');
    await page.evaluate(() => ((window as unknown as { __failWrites: boolean }).__failWrites = true));
    await page.getByLabel('Note text').fill('copy me');
    const banner = page.getByTestId('save-failure-banner');
    await expect(banner).toBeVisible({ timeout: 5000 });
    await banner.getByRole('button', { name: 'Copy text' }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __copied?: string }).__copied)).toBe('copy me');
    await expect(page.getByTestId('toast')).toContainText('Copied');
    await banner.getByRole('button', { name: 'Open Trash' }).click();
    await expect(page.getByRole('dialog', { name: 'Trash', exact: true })).toBeVisible();
  });
});

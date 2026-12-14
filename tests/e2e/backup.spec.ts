import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { readVaultFile, withPersistentContext, writeVaultFile } from './helpers';

async function note(page: Page, name: string, body: string) {
  await page.getByRole('button', { name: 'New note' }).first().click();
  await page.getByLabel(/^Name/).fill(name);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.locator('#note-title')).toHaveText(name);
  await page.getByLabel('Note text').fill(body);
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 5000 });
}

async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Backup' })).toBeVisible();
}

const today = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

test('export downloads a verified zip of notes and canvases and records the date', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Alpha', 'See [[Beta]]');
    await note(page, 'Beta', 'beta body');
    await page.getByRole('tab', { name: 'Canvas' }).click();
    await page.getByRole('button', { name: '+ New canvas' }).click();
    await page.getByLabel('Canvas name').fill('Board');
    await page.getByRole('button', { name: 'Create' }).click();
    await expect(page.locator('#canvas-title')).toHaveText('Board');

    await openSettings(page);
    await expect(page.getByTestId('last-export')).toHaveText('Never exported');
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export vault…' }).click()]);
    expect(download.suggestedFilename()).toMatch(/^ATLAS-\d{4}-\d{2}-\d{2}\.zip$/);
    const entries = unzipSync(new Uint8Array(readFileSync((await download.path())!)));
    expect(Object.keys(entries).sort()).toEqual(['.atlas/canvas/Board.canvas', '.atlas/export.json', 'Alpha.md', 'Beta.md']);
    expect(strFromU8(entries['Alpha.md']!)).toBe('See [[Beta]]');
    await expect(page.getByTestId('toast')).toHaveText('Exported 3 files');
    await expect(page.getByTestId('last-export')).toContainText('Last export: today');
  });
});

test('export uses the Share sheet when the browser offers it', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    await ctx.addInitScript(() => {
      const nav = navigator as Navigator & { canShare: unknown; share: unknown };
      nav.canShare = () => true;
      nav.share = async (data: { files?: File[] }) => {
        (window as unknown as { __shared: string }).__shared = data.files?.[0]?.name ?? 'none';
      };
    });
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Alpha', 'a');
    let downloaded = false;
    page.on('download', () => (downloaded = true));
    await openSettings(page);
    await page.getByRole('button', { name: 'Export vault…' }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __shared?: string }).__shared)).toMatch(/^ATLAS-.*\.zip$/);
    expect(downloaded).toBe(false);
  });
});

test('import previews the merge, adds new files and keeps yours when they differ', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Alpha', 'one');
    const buffer = Buffer.from(zipSync({ 'Alpha.md': strToU8('two'), 'Gamma.md': strToU8('g'), '../x.md': strToU8('x') }));

    await openSettings(page);
    await page.getByLabel('Choose zip file').setInputFiles({ name: 'b.zip', mimeType: 'application/zip', buffer });
    const dialog = page.getByRole('dialog', { name: 'Import b.zip' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('1 new');
    await expect(dialog).toContainText('1 differ');
    await expect(dialog).toContainText('1 not imported');
    await dialog.getByRole('button', { name: 'Import 2 files' }).click();
    await expect(page.getByTestId('toast')).toHaveText('Imported 2 files (1 saved as copies)');

    expect(await readVaultFile(page, 'Alpha.md')).toBe('one');
    expect(await readVaultFile(page, `Alpha (imported ${today()}).md`)).toBe('two');
    expect(await readVaultFile(page, 'Gamma.md')).toBe('g');
    expect(await readVaultFile(page, 'x.md')).toBeNull();
    await page.getByRole('tab', { name: 'Files' }).click();
    await expect(page.getByRole('navigation', { name: 'Vault' }).getByText('Gamma', { exact: true })).toBeVisible();
  });
});

test('import of a zip with nothing new says so and cannot be confirmed', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Alpha', 'one');
    await openSettings(page);
    const buffer = Buffer.from(zipSync({ 'Alpha.md': strToU8('one') }));
    await page.getByLabel('Choose zip file').setInputFiles({ name: 'same.zip', mimeType: 'application/zip', buffer });
    const dialog = page.getByRole('dialog', { name: 'Import same.zip' });
    await expect(dialog).toContainText('Nothing to import — everything in this zip is already in your vault.');
    await expect(dialog.getByRole('button', { name: /^Import \d+ files$/ })).toBeDisabled();
  });
});

test('backup reminder shows after 7 days with changes and can be dismissed', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    await ctx.addInitScript(() => {
      if (localStorage.getItem('test.seeded')) return;
      localStorage.setItem('test.seeded', '1');
      const now = Date.now();
      localStorage.setItem('atlas.backup.lastExport', JSON.stringify({ at: now - 9 * 86400000, files: 1, bytes: 10 }));
      localStorage.setItem('atlas.backup.lastChange', String(now - 1000));
    });
    const page = await ctx.newPage();
    await page.goto('/');
    await writeVaultFile(page, 'One.md', 'x');
    await page.reload();
    const reminder = page.getByTestId('backup-reminder');
    await expect(reminder).toContainText('Not backed up for 9 days');
    await reminder.getByRole('button', { name: 'Dismiss' }).click();
    await expect(reminder).toHaveCount(0);
    await page.reload();
    await expect(page.locator('#note-title, .splash, .toolbar').first()).toBeVisible();
    await expect(page.getByTestId('backup-reminder')).toHaveCount(0);
  });
});

test('tapping Import twice imports each file once', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    const buffer = Buffer.from(zipSync({ 'One.md': strToU8('1'), 'Two.md': strToU8('2') }));
    await openSettings(page);
    await page.getByLabel('Choose zip file').setInputFiles({ name: 'd.zip', mimeType: 'application/zip', buffer });
    const dialog = page.getByRole('dialog', { name: 'Import d.zip' });
    await expect(dialog).toBeVisible();
    await page.evaluate(() => {
      const b = [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find((x) => x.textContent === 'Import 2 files')!;
      b.click();
      b.click();
    });
    await expect(page.getByTestId('toast')).toContainText('Imported 2 files');
    await page.waitForTimeout(500);
    const names = await page.evaluate(async () => {
      const out: string[] = [];
      const v = await (await navigator.storage.getDirectory()).getDirectoryHandle('vault');
      for await (const h of (v as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) if (h.kind === 'file') out.push(h.name);
      return out.sort();
    });
    expect(names).toEqual(['One.md', 'Two.md']);
  });
});

test('if the Share sheet refuses to open, the export can be saved with another tap', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    await ctx.addInitScript(() => {
      const w = window as unknown as { __calls: number; __shared?: string };
      w.__calls = 0;
      const nav = navigator as Navigator & { canShare: unknown; share: unknown };
      nav.canShare = () => true;
      nav.share = async (data: { files?: File[] }) => {
        w.__calls++;
        if (w.__calls === 1) throw new DOMException('no user gesture', 'NotAllowedError');
        w.__shared = data.files?.[0]?.name ?? 'none';
      };
    });
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Alpha', 'a');
    await openSettings(page);
    await page.getByRole('button', { name: 'Export vault…' }).click();
    const ready = page.getByTestId('export-ready');
    await expect(ready).toContainText('Your export is ready');
    await page.keyboard.press('Escape');
    await ready.getByRole('button', { name: 'Save export' }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __shared?: string }).__shared)).toMatch(/^ATLAS-.*\.zip$/);
    await expect(ready).toHaveCount(0);
    await expect(page.getByTestId('toast')).toContainText('Exported 1 file');
  });
});

test('an import that fails before writing closes and says nothing changed', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    const buffer = Buffer.from(zipSync({ 'One.md': strToU8('1') }));
    await openSettings(page);
    await page.getByLabel('Choose zip file').setInputFiles({ name: 'e.zip', mimeType: 'application/zip', buffer });
    const dialog = page.getByRole('dialog', { name: 'Import e.zip' });
    await expect(dialog).toBeVisible();
    await page.evaluate(() => {
      (FileSystemDirectoryHandle.prototype as unknown as { values: unknown }).values = () => {
        throw new DOMException('broken', 'UnknownError');
      };
    });
    await dialog.getByRole('button', { name: /^Import 1 file/ }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('conflict-banner')).toContainText('Import failed');
    await expect(page.getByTestId('conflict-banner')).toContainText('Nothing was changed');
  });
});

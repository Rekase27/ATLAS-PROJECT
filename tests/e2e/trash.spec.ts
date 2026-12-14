import { expect, test, type Page } from '@playwright/test';
import { readVaultFile, withPersistentContext } from './helpers';

async function note(page: Page, name: string, body: string) {
  await page.getByRole('button', { name: 'New note' }).first().click();
  await page.getByLabel(/^Name/).fill(name);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.locator('#note-title')).toHaveText(name);
  await page.getByLabel('Note text').fill(body);
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 5000 });
}

async function trashCurrent(page: Page) {
  await page.getByRole('button', { name: 'Move note to Trash' }).click();
  await page.getByRole('dialog', { name: 'Move to Trash?' }).getByRole('button', { name: 'Move to Trash' }).click();
}

/** All file contents under .trash in OPFS. */
async function trashContents(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const out: string[] = [];
    const walk = async (d: FileSystemDirectoryHandle) => {
      for await (const h of (d as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
        if (h.kind === 'directory') await walk(h as FileSystemDirectoryHandle);
        else out.push(await (await (h as FileSystemFileHandle).getFile()).text());
      }
    };
    const vault = await (await navigator.storage.getDirectory()).getDirectoryHandle('vault');
    try {
      await walk(await vault.getDirectoryHandle('.trash'));
    } catch {
      /* no trash yet */
    }
    return out;
  });
}

const trashDialog = (page: Page) => page.getByRole('dialog', { name: 'Trash', exact: true });

test('restore puts a note back beside a newer one with the same name', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Idea', 'old idea');
    await trashCurrent(page);
    await note(page, 'Idea', 'new idea');
    await expect(page.getByTestId('trash-button')).toHaveText('Trash (1)');
    await page.getByTestId('trash-button').click();
    const dlg = trashDialog(page);
    await expect(dlg.getByTestId('trash-row')).toHaveCount(1);
    await dlg.getByTestId('trash-row').locator('.trash-main').click();
    await expect(dlg.getByTestId('trash-preview')).toContainText('old idea');
    await dlg.getByRole('button', { name: 'Restore' }).click();
    await expect(page.getByTestId('toast')).toHaveText('Restored to Idea (restored).md');
    expect(await readVaultFile(page, 'Idea.md')).toBe('new idea');
    expect(await readVaultFile(page, 'Idea (restored).md')).toBe('old idea');
    await expect(page.locator('#note-title')).toHaveText('Idea (restored)');
    await expect(page.getByTestId('trash-button')).toHaveText('Trash (0)');
  });
});

test('delete forever asks first and removes only that item', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Temp', 'temporary text');
    await trashCurrent(page);
    await note(page, 'Other', 'other text');
    await trashCurrent(page);
    await page.getByTestId('trash-button').click();
    const dlg = trashDialog(page);
    const row = dlg.getByTestId('trash-row').filter({ hasText: 'Temp' });
    await row.getByRole('button', { name: 'Delete Temp forever' }).click();
    const confirm = page.getByRole('dialog', { name: 'Delete forever?' });
    await expect(confirm).toContainText('Delete “Temp” forever? This can’t be undone.');
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    expect(await trashContents(page)).toContain('temporary text');
    await row.getByRole('button', { name: 'Delete Temp forever' }).click();
    await page.getByRole('dialog', { name: 'Delete forever?' }).getByRole('button', { name: 'Delete forever' }).click();
    await expect(dlg.getByTestId('trash-row')).toHaveCount(1);
    expect(await trashContents(page)).toEqual(['other text']);
  });
});

test('empty trash confirms with the count and clears everything', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'One', '1');
    await trashCurrent(page);
    await note(page, 'Two', '2');
    await trashCurrent(page);
    await expect(page.getByTestId('trash-button')).toHaveText('Trash (2)');
    await page.getByTestId('trash-button').click();
    await trashDialog(page).getByRole('button', { name: 'Empty Trash' }).click();
    const confirm = page.getByRole('dialog', { name: 'Empty Trash?' });
    await expect(confirm).toContainText('Permanently delete 2 items');
    await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await confirm.getByRole('button', { name: 'Empty Trash' }).click();
    await expect(trashDialog(page)).toContainText('Trash is empty.');
    await expect(page.getByTestId('trash-button')).toHaveText('Trash (0)');
    expect(await trashContents(page)).toEqual([]);
  });
});

test('restore with storage full leaves no empty note behind', async ({ browser, baseURL }) => {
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
    await note(page, 'Idea', 'old idea');
    await trashCurrent(page);
    await expect(page.getByTestId('trash-button')).toHaveText('Trash (1)'); // the move to Trash has finished
    await page.evaluate(() => ((window as unknown as { __failWrites: boolean }).__failWrites = true));
    await page.getByTestId('trash-button').click();
    await trashDialog(page).getByTestId('trash-row').locator('.trash-main').click();
    await trashDialog(page).getByRole('button', { name: 'Restore' }).click();
    await expect(trashDialog(page).getByRole('alert')).toBeVisible();
    await expect.poll(() => trashContents(page)).toEqual(['old idea']);
    await page.waitForTimeout(300);
    expect(await readVaultFile(page, 'Idea.md')).toBeNull();
  });
});


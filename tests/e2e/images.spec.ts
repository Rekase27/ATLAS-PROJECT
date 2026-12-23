import { expect, test } from '@playwright/test';
import { withPersistentContext, writeVaultFile } from './helpers';

// A 2×1 PNG (red, blue).
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGP4z8DAwMDAAAAJ/gH/4Hk8sQAAAABJRU5ErkJggg==', 'base64');

test('images: pick, drop and show in Preview, stored in Attachments', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await writeVaultFile(page, 'Trip.md', '# Trip\n\nBeach day.\n');
    await page.reload();
    await page.getByRole('tree', { name: 'Notes' }).getByRole('button', { name: 'Trip' }).click();
    const editor = page.getByRole('textbox', { name: 'Note text' });
    await expect(editor).toHaveValue(/Beach day\./);

    // Pick an image (the iPad photo picker uses the same file input).
    await page.locator('input[type=file][accept="image/*"]').setInputFiles({ name: 'beach.png', mimeType: 'image/png', buffer: PNG });
    await expect(editor).toHaveValue('# Trip\n\nBeach day.\n![](/Attachments/beach.png)');
    await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });

    // Drop another one onto the text.
    await editor.evaluate((el, b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
      (el as HTMLTextAreaElement).focus();
      (el as HTMLTextAreaElement).setSelectionRange(0, 0);
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, PNG.toString('base64'));
    await expect(editor).toHaveValue(/^!\[\]\(\/Attachments\/Pasted-image-[\d-]+\.png\)\n# Trip/);

    // Preview shows both, loaded from the vault.
    await page.getByRole('button', { name: 'Preview' }).click();
    const imgs = page.getByTestId('preview').locator('img.note-img');
    await expect(imgs).toHaveCount(2);
    for (const img of await imgs.all()) {
      await expect(img).toHaveAttribute('data-state', 'ready');
      await expect.poll(() => img.evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBe(2);
    }

    // A missing image says so instead of showing a broken icon.
    await writeVaultFile(page, 'Gone.md', '# Gone\n\n![[nowhere.png]]\n');
    await page.reload();
    await page.getByRole('tree', { name: 'Notes' }).getByRole('button', { name: 'Gone' }).click();
    await expect(page.getByTestId('preview').locator('img.note-img')).toHaveAttribute('data-state', 'missing');
    await expect(page.getByTestId('preview').getByRole('img', { name: 'Image not found: nowhere.png' })).toBeVisible();
  });
});

test('images show on canvas note cards and text cards', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await page.evaluate(async (b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('vault', { create: true });
      dir = await dir.getDirectoryHandle('Trip', { create: true });
      const w = await (await dir.getFileHandle('sea.png', { create: true })).createWritable();
      await w.write(bytes);
      await w.close();
    }, PNG.toString('base64'));
    await writeVaultFile(page, 'Trip/Day one.md', '# Day one\n\n![](sea.png)\n');
    await writeVaultFile(
      page,
      '.atlas/canvas/Board.canvas',
      JSON.stringify({
        nodes: [
          { id: 'a', type: 'file', file: 'Trip/Day one.md', x: 0, y: 0, width: 320, height: 240 },
          { id: 'b', type: 'text', text: '![[sea.png]]', x: 400, y: 0, width: 240, height: 200 },
        ],
        edges: [],
      }),
    );
    await page.reload();
    await page.getByRole('tab', { name: 'Canvas' }).click();
    await page.getByRole('list', { name: 'Canvases' }).getByRole('button', { name: 'Board' }).click();
    const imgs = page.locator('.canvas-node img.note-img');
    await expect(imgs).toHaveCount(2);
    for (const img of await imgs.all()) await expect(img).toHaveAttribute('data-state', 'ready');
  });
});

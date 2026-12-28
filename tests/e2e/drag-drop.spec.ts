import { expect, test } from '@playwright/test';
import { readVaultFile, withPersistentContext, writeVaultFile } from './helpers';

test('drag and drop: a note into a folder (links follow), a folder into another, and back to the top', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await writeVaultFile(page, 'Inbox.md', '# Inbox\n');
    await writeVaultFile(page, 'Home.md', 'See [[Inbox]].\n');
    await writeVaultFile(page, 'Projects/Plan.md', '# Plan\n');
    await writeVaultFile(page, 'Archive/Old.md', '# Old\n');
    await page.reload();
    const tree = page.getByRole('tree', { name: 'Notes' });
    const row = (name: string) => tree.getByRole('button', { name, exact: true });
    await expect(row('Inbox')).toBeVisible();

    const dragTo = async (from: string, to: string) => {
      const a = (await row(from).boundingBox())!;
      const b = (await row(to).boundingBox())!;
      await page.mouse.move(a.x + 40, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move(a.x + 60, a.y + a.height / 2, { steps: 3 });
      await page.mouse.move(b.x + 40, b.y + b.height / 2, { steps: 8 });
      await expect(page.locator('.tree-drag-ghost')).toBeVisible();
      await page.mouse.up();
    };

    // A note onto a folder: links to it are offered an update.
    await dragTo('Inbox', 'Projects');
    await expect(page.getByRole('dialog', { name: 'Update links?' })).toBeVisible();
    await page.getByRole('button', { name: 'Rename and update links' }).click();
    await expect.poll(() => readVaultFile(page, 'Projects/Inbox.md')).toBe('# Inbox\n');
    expect(await readVaultFile(page, 'Inbox.md')).toBeNull();
    // The short link still finds the note by its name, so it is left as it is.
    expect(await readVaultFile(page, 'Home.md')).toBe('See [[Inbox]].\n');
    await expect(page.getByText(/Moved “Inbox” to Projects/)).toBeVisible();

    // Dropping on a folder's own note row (same folder) does nothing.
    await dragTo('Plan', 'Inbox');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await readVaultFile(page, 'Projects/Plan.md')).toBe('# Plan\n');

    // A folder into another folder.
    await dragTo('Archive', 'Projects');
    await expect.poll(() => readVaultFile(page, 'Projects/Archive/Old.md')).toBe('# Old\n');
    expect(await readVaultFile(page, 'Archive/Old.md')).toBeNull();

    // A note to empty space below the list: the top of the vault.
    const a = (await row('Plan').boundingBox())!;
    const wrap = (await page.locator('.tree-wrap').boundingBox())!;
    await page.mouse.move(a.x + 40, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + 60, a.y + 30, { steps: 3 });
    await page.mouse.move(wrap.x + 60, wrap.y + wrap.height - 10, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => readVaultFile(page, 'Plan.md')).toBe('# Plan\n');

    // A plain click still opens a note (no drag).
    await row('Plan').click();
    await expect(page.locator('#note-title').filter({ hasText: 'Plan' })).toBeVisible();
  });
});

test('drag and drop with a finger: hold, then drag; a quick swipe still scrolls', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await writeVaultFile(page, 'Loose.md', '# Loose\n');
    await writeVaultFile(page, 'Box/Inside.md', '# Inside\n');
    await page.reload();
    const tree = page.getByRole('tree', { name: 'Notes' });
    await expect(tree.getByRole('button', { name: 'Loose', exact: true })).toBeVisible();
    // Synthetic touch pointers: the same events a finger sends in Safari.
    const touchDrag = (from: string, to: string, holdMs: number) =>
      page.evaluate(
        async ({ from, to, holdMs }) => {
          const q = (n: string) => [...document.querySelectorAll<HTMLElement>('[role=tree] [data-path]')].find((e) => e.textContent?.trim() === n)!;
          const a = q(from).getBoundingClientRect();
          const b = q(to).getBoundingClientRect();
          const opts = (x: number, y: number) => ({ pointerId: 9, pointerType: 'touch', isPrimary: true, bubbles: true, clientX: x, clientY: y, button: 0 });
          q(from).dispatchEvent(new PointerEvent('pointerdown', opts(a.x + 30, a.y + a.height / 2)));
          await new Promise((r) => setTimeout(r, holdMs));
          for (let i = 1; i <= 6; i++) {
            const y = a.y + a.height / 2 + ((b.y - a.y) * i) / 6;
            window.dispatchEvent(new PointerEvent('pointermove', opts(b.x + 30, y)));
            await new Promise((r) => requestAnimationFrame(r));
          }
          window.dispatchEvent(new PointerEvent('pointerup', opts(b.x + 30, b.y + b.height / 2)));
        },
        { from, to, holdMs },
      );
    // Too quick: treated as a scroll, nothing moves.
    await touchDrag('Loose', 'Box', 50);
    await page.waitForTimeout(300);
    expect(await readVaultFile(page, 'Loose.md')).toBe('# Loose\n');
    // Held long enough: picked up and dropped into the folder.
    await touchDrag('Loose', 'Box', 600);
    await expect.poll(() => readVaultFile(page, 'Box/Loose.md')).toBe('# Loose\n');
  });
});

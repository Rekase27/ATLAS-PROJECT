import { expect, test, type Page } from '@playwright/test';
import { withPersistentContext } from './helpers';

async function expectPinnedFooter(page: Page) {
  const panel = page.locator('.sidebar-panel');
  const scroll = panel.locator('.sidebar-scroll');
  const footer = panel.locator('.sidebar-footer');
  await expect(footer.getByTestId('ai-integrations-button')).toBeVisible();
  await expect(footer.getByTestId('trash-button')).toBeVisible();
  await expect.poll(async () => {
    const [p, s, f] = await Promise.all([panel.boundingBox(), scroll.boundingBox(), footer.boundingBox()]);
    if (!p || !s || !f) return false;
    // The two regions must meet without overlapping, and the footer must end at the panel's bottom.
    return Math.abs(s.y + s.height - f.y) <= 1 && Math.abs(f.y + f.height - p.y - p.height) <= 1;
  }).toBe(true);
  expect(await panel.evaluate(e => e.scrollTop)).toBe(0);
}

test('sidebar footer stays at the bottom of a long vault in full and compact layouts', async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  await withPersistentContext(browser, baseURL!, async ctx => {
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Your vault is empty' })).toBeVisible();
    await expectPinnedFooter(page);

    // Large, synthetic vault, without touching any real notes or GitHub credentials.
    await page.evaluate(async () => {
      const vault = await (await navigator.storage.getDirectory()).getDirectoryHandle('vault', { create: true });
      for (let start = 0; start < 320; start += 16) {
        await Promise.all(Array.from({ length: 16 }, async (_, i) => {
          const name = `Note ${String(start + i).padStart(3, '0')}`;
          const writable = await (await vault.getFileHandle(`${name}.md`, { create: true })).createWritable();
          await writable.write(`# ${name}\n`);
          await writable.close();
        }));
      }
    });
    await page.reload();
    const tree = page.getByRole('tree', { name: 'Notes' });
    await expect(tree.getByRole('treeitem')).toHaveCount(320, { timeout: 30_000 });
    const scroll = page.locator('.sidebar-scroll');
    for (const ratio of [0, 0.5, 1]) {
      await scroll.evaluate((e, fraction) => { e.scrollTop = (e.scrollHeight - e.clientHeight) * fraction; }, ratio);
      await expectPinnedFooter(page);
    }
    expect(await scroll.evaluate(e => e.scrollTop)).toBeGreaterThan(0);
    await expect(tree.getByRole('button', { name: 'Note 319', exact: true })).toBeInViewport();
    await page.getByRole('tab', { name: 'Search' }).click();
    await expectPinnedFooter(page);
    await page.getByRole('tab', { name: 'Files' }).click();
    await expectPinnedFooter(page);

    await page.setViewportSize({ width: 375, height: 800 });
    await expect(page.getByRole('navigation', { name: 'Vault' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Toggle sidebar' }).click();
    await expect(tree.getByRole('treeitem')).toHaveCount(320);
    await scroll.evaluate(e => { e.scrollTop = e.scrollHeight; });
    await expectPinnedFooter(page);
    await expect(tree.getByRole('button', { name: 'Note 319', exact: true })).toBeInViewport();
    await page.getByTestId('ai-integrations-button').click();
    await expect(page.getByRole('dialog', { name: 'AI Integrations' })).toBeVisible();
  }, { width: 1180, height: 820 });
});

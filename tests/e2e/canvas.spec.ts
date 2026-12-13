import { expect, test, type Page } from '@playwright/test';
import { readVaultFile, withPersistentContext, writeVaultFile } from './helpers';

const CANVAS = '.atlas/canvas/Board.canvas';

async function note(page: Page, name: string, body: string) {
  await page.getByRole('button', { name: 'New note' }).first().click();
  await page.getByLabel(/^Name/).fill(name);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.locator('#note-title')).toHaveText(name); // wait for the new note to open
  await page.getByLabel('Note text').fill(body);
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 5000 });
}

async function newCanvas(page: Page, name = 'Board') {
  await page.getByRole('tab', { name: 'Canvas' }).click();
  await page.getByRole('button', { name: '+ New canvas' }).click();
  await page.getByLabel('Canvas name').fill(name);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.locator('#canvas-title')).toHaveText(name);
}

async function addNoteCard(page: Page, name: string) {
  await page.getByRole('button', { name: '+ Note' }).click();
  await page.getByRole('combobox', { name: 'Note name' }).fill(name);
  await page.getByRole('option').first().click();
}

const saved = (page: Page) => expect(page.getByTestId('canvas-status')).toHaveText(/^Saved/, { timeout: 5000 });
const canvasJson = async (page: Page, path = CANVAS) => JSON.parse((await readVaultFile(page, path))!);

test('canvas holds layout only: cards, text, connections persist; notes are never modified', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Alpha', '# Alpha\nFirst idea');
    await note(page, 'Beta', '# Beta\nSecond idea');
    await newCanvas(page);
    expect(await canvasJson(page)).toEqual({ nodes: [], edges: [] });

    await addNoteCard(page, 'Alpha');
    await addNoteCard(page, 'Beta');
    await expect(page.getByTestId('card-file')).toHaveCount(2);
    await expect(page.getByLabel('Note card Alpha')).toContainText('First idea');

    await page.getByRole('button', { name: '+ Text' }).click();
    await page.getByLabel('Card text').fill('A **loose** thought');
    await page.getByLabel('Canvas', { exact: true }).click({ position: { x: 5, y: 5 } }); // blur + deselect
    await expect(page.getByTestId('card-text')).toContainText('A loose thought');

    // Connect Alpha → Beta (shift-click adds to the selection).
    await page.getByLabel('Note card Alpha').click();
    await page.getByLabel('Note card Beta').click({ modifiers: ['Shift'] });
    await page.getByRole('button', { name: 'Connect' }).click();
    await expect(page.getByTestId('edge')).toHaveCount(1);
    await saved(page);

    const json = await canvasJson(page);
    expect(json.nodes.map((n: { type: string; file?: string; text?: string }) => n.file ?? n.text)).toEqual(['Alpha.md', 'Beta.md', 'A **loose** thought']);
    expect(json.edges).toHaveLength(1);
    // The visual connection created no link in the notes.
    expect(await readVaultFile(page, 'Alpha.md')).toBe('# Alpha\nFirst idea');
    expect(await readVaultFile(page, 'Beta.md')).toBe('# Beta\nSecond idea');

    await page.reload();
    await page.getByRole('tab', { name: 'Canvas' }).click();
    await page.getByRole('list', { name: 'Canvases' }).getByRole('button', { name: 'Board' }).click();
    await expect(page.getByTestId('card-file')).toHaveCount(2);
    await expect(page.getByTestId('edge')).toHaveCount(1);
  });
});

test('drag (snapped), resize, undo/redo, keyboard nudge and remove; removing a card keeps the note', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Alpha', 'x');
    await newCanvas(page);
    await addNoteCard(page, 'Alpha');
    await saved(page);
    const start = (await canvasJson(page)).nodes[0];

    const card = page.getByLabel('Note card Alpha');
    const box = (await card.boundingBox())!;
    await page.mouse.move(box.x + 50, box.y + 50);
    await page.mouse.down();
    await page.mouse.move(box.x + 120, box.y + 95, { steps: 5 });
    await page.mouse.up();
    await saved(page);
    let n = (await canvasJson(page)).nodes[0];
    expect([n.x - start.x, n.y - start.y]).toEqual([80, 40]); // 70,45 snapped to the 20px grid

    // Resize from the handle.
    const handle = page.locator('.resize-handle');
    const hb = (await handle.boundingBox())!;
    await page.mouse.move(hb.x + 10, hb.y + 10);
    await page.mouse.down();
    await page.mouse.move(hb.x + 110, hb.y + 10, { steps: 4 });
    await page.mouse.up();
    await saved(page);
    n = (await canvasJson(page)).nodes[0];
    expect(n.width).toBe(start.width + 100);

    await page.getByRole('button', { name: 'Undo' }).click();
    await saved(page);
    expect((await canvasJson(page)).nodes[0].width).toBe(start.width);
    await page.getByRole('button', { name: 'Redo' }).click();
    await saved(page);
    expect((await canvasJson(page)).nodes[0].width).toBe(start.width + 100);

    await card.click();
    await page.keyboard.press('ArrowRight');
    await saved(page);
    expect((await canvasJson(page)).nodes[0].x).toBe(n.x + 20);

    await page.keyboard.press('Delete');
    await expect(page.locator('.toast')).toContainText('Notes are not deleted');
    await saved(page);
    expect((await canvasJson(page)).nodes).toEqual([]);
    expect(await readVaultFile(page, 'Alpha.md')).toBe('x');
  });
});

test('group moves its cards; grid arrangement; pinch-zoom with two touch pointers; Pencil marquee selection', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'A', 'a');
    await note(page, 'B', 'b');
    await newCanvas(page);
    await addNoteCard(page, 'A');
    await addNoteCard(page, 'B');
    await page.getByRole('button', { name: 'Grid' }).click();
    await saved(page);
    const [a, b] = (await canvasJson(page)).nodes;
    expect(b.y).toBe(a.y);
    expect(b.x).toBe(a.x + a.width + 40);

    await page.keyboard.press('Meta+KeyA');
    await page.getByRole('button', { name: 'Group' }).click();
    await saved(page);
    const g = (await canvasJson(page)).nodes[0];
    expect(g.type).toBe('group');

    // Dragging the group carries both cards.
    const gb = (await page.locator('[data-testid="card-group"]').boundingBox())!;
    await page.mouse.move(gb.x + 10, gb.y + 10);
    await page.mouse.down();
    await page.mouse.move(gb.x + 10, gb.y + 210, { steps: 5 });
    await page.mouse.up();
    await saved(page);
    const moved = (await canvasJson(page)).nodes;
    expect(moved.map((x: { y: number }) => x.y)).toEqual([g.y + 200, a.y + 200, b.y + 200]);

    // Pinch out with two touch pointers on the empty background → zoom increases.
    const cv = (await page.getByLabel('Canvas', { exact: true }).boundingBox())!;
    const zoomBefore = await page.getByTestId('canvas-status').textContent();
    await page.evaluate(
      async ({ x, y }) => {
        const el = document.querySelector('.canvas')!;
        const fire = (type: string, id: number, cx: number) =>
          el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: cx, clientY: y, bubbles: true, isPrimary: id === 1 }));
        fire('pointerdown', 1, x - 20);
        fire('pointerdown', 2, x + 20);
        for (let i = 1; i <= 5; i++) {
          fire('pointermove', 1, x - 20 - i * 20);
          fire('pointermove', 2, x + 20 + i * 20);
        }
        fire('pointerup', 1, x - 120);
        fire('pointerup', 2, x + 120);
      },
      { x: cv.x + cv.width - 80, y: cv.y + cv.height - 60 },
    );
    const zoomAfter = await page.getByTestId('canvas-status').textContent();
    expect(Number(zoomAfter!.match(/(\d+)%/)![1])).toBeGreaterThan(Number(zoomBefore!.match(/(\d+)%/)![1]));

    // Fit, then a Pencil drag over empty space selects the cards it touches (not the group).
    await page.getByRole('button', { name: 'Fit' }).click();
    await page.keyboard.press('Escape');
    const ca = (await page.getByLabel('Note card A').boundingBox())!;
    const cb = (await page.getByLabel('Note card B').boundingBox())!;
    await page.evaluate(
      ({ x1, y1, x2, y2 }) => {
        const el = document.querySelector('.canvas')!;
        const fire = (type: string, x: number, y: number) =>
          el.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'pen', clientX: x, clientY: y, bubbles: true }));
        fire('pointerdown', x1, y1);
        fire('pointermove', (x1 + x2) / 2, (y1 + y2) / 2);
        fire('pointermove', x2, y2);
        fire('pointerup', x2, y2);
      },
      { x1: ca.x + 5, y1: ca.y + ca.height + 8, x2: cb.x + cb.width - 5, y2: cb.y + cb.height - 5 },
    );
    await expect(page.locator('.canvas-node.selected')).toHaveCount(2);
    await expect(page.locator('.canvas-node.group.selected')).toHaveCount(0);
  });
});

test('trashed or renamed notes: cards follow renames and show a placeholder when missing', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Alpha', 'a');
    await note(page, 'Gamma', 'g');
    await newCanvas(page);
    await addNoteCard(page, 'Alpha');
    await addNoteCard(page, 'Gamma');
    await saved(page);

    await page.getByLabel('Note card Alpha').click();
    await page.getByRole('button', { name: 'Open note' }).click();
    await page.getByRole('button', { name: 'Rename or move note' }).click();
    await page.getByLabel(/^New name/).fill('Archive/Alpha 2');
    await page.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(page.locator('.toast')).toContainText('1 canvas(es) updated');
    expect((await canvasJson(page)).nodes[0].file).toBe('Archive/Alpha 2.md');

    await page.getByRole('tab', { name: 'Files' }).click();
    await page.getByRole('tree').getByRole('button', { name: 'Gamma' }).click();
    await page.getByRole('button', { name: 'Move note to Trash' }).click();
    await page.getByRole('button', { name: 'Move to Trash' }).click();

    await page.getByRole('tab', { name: 'Canvas' }).click();
    await page.getByRole('list', { name: 'Canvases' }).getByRole('button', { name: 'Board' }).click();
    await expect(page.getByLabel('Note card Alpha 2')).toBeVisible();
    await expect(page.getByLabel('Note card Gamma')).toContainText('Note not found');
    expect((await canvasJson(page)).nodes).toHaveLength(2); // the card is kept
  });
});

test('a damaged canvas file opens read-only and is never overwritten', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    const broken = '{"nodes":[{"id":"a","type":"text","x":0,"y":0,"width":100,"height":50,"text":"ok"},{"id":"b","type":"bogus"}],"edges":[]}';
    await writeVaultFile(page, '.atlas/canvas/Broken.canvas', broken);
    await page.reload();
    await page.getByRole('tab', { name: 'Canvas' }).click();
    await page.getByRole('list', { name: 'Canvases' }).getByRole('button', { name: 'Broken' }).click();
    await expect(page.getByRole('alert')).toContainText('open read-only');
    await expect(page.getByTestId('canvas-status')).toHaveText(/^Read-only/);
    await expect(page.getByRole('button', { name: '+ Text' })).toBeDisabled();
    await page.getByTestId('card-text').click();
    await page.keyboard.press('Delete');
    await page.keyboard.press('ArrowRight');
    expect(await readVaultFile(page, '.atlas/canvas/Broken.canvas')).toBe(broken);
  });
});

test('two tabs editing one canvas: the later save becomes a conflict copy', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const a = await ctx.newPage();
    await a.goto('/');
    await newCanvas(a);
    const b = await ctx.newPage();
    await b.goto('/');
    await b.getByRole('tab', { name: 'Canvas' }).click();
    await b.getByRole('list', { name: 'Canvases' }).getByRole('button', { name: 'Board' }).click();

    await a.getByRole('button', { name: '+ Text' }).click();
    await a.getByLabel('Card text').fill('from A');
    await a.getByLabel('Canvas', { exact: true }).click({ position: { x: 5, y: 5 } });
    await saved(a);

    await b.getByRole('button', { name: '+ Text' }).click();
    await b.getByLabel('Card text').fill('from B');
    await b.getByLabel('Canvas', { exact: true }).click({ position: { x: 5, y: 5 } });
    await expect(b.getByTestId('conflict-banner')).toContainText('was changed somewhere else', { timeout: 5000 });
    await expect(b.locator('#canvas-title')).toHaveText(/^Board \(conflict /);
    expect((await canvasJson(a)).nodes.map((n: { text: string }) => n.text)).toEqual(['from A']);
  });
});

test('toolbar then ⌘A still works; column arrange; inspector follows the selected card; rename group; canvas to Trash', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Alpha', '# Alpha\nidea');
    await note(page, 'Beta', 'see [[Alpha]]');
    await newCanvas(page);
    await addNoteCard(page, 'Alpha');
    await addNoteCard(page, 'Beta');

    // The inspector shows the selected note card's backlinks.
    await page.getByRole('button', { name: 'Toggle inspector' }).click();
    await page.getByLabel('Note card Alpha').click();
    await expect(page.getByRole('complementary', { name: 'Inspector' })).toContainText('Backlinks (1)');

    // Regression: keyboard shortcuts must work right after a toolbar button press.
    await page.getByRole('button', { name: 'Column' }).click();
    await page.keyboard.press('Meta+KeyA');
    await expect(page.locator('.canvas-node.selected')).toHaveCount(2);
    await saved(page);
    const [a, b] = (await canvasJson(page)).nodes;
    expect(b.x).toBe(a.x);
    expect(b.y).toBe(a.y + a.height + 40);

    await page.getByRole('button', { name: 'Group' }).click();
    await page.getByRole('button', { name: 'Rename group' }).click();
    await page.getByLabel('Group name').fill('Ideas');
    await page.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(page.getByLabel('Group Ideas')).toBeVisible();
    await saved(page);
    expect((await canvasJson(page)).nodes[0].label).toBe('Ideas');

    await page.getByRole('button', { name: 'Move canvas to Trash' }).click();
    await page.getByRole('button', { name: 'Move to Trash' }).click();
    await expect(page.getByRole('list', { name: 'Canvases' })).toHaveCount(0);
    expect(await readVaultFile(page, CANVAS)).toBeNull();
    // Notes on the canvas are untouched.
    expect(await readVaultFile(page, 'Alpha.md')).toBe('# Alpha\nidea');
  });
});

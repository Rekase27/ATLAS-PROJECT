import { expect, test, type Page } from '@playwright/test';
import { readVaultFile, withPersistentContext, writeVaultFile } from './helpers';

async function note(page: Page, name: string, body: string) {
  await page.getByRole('button', { name: 'New note' }).first().click();
  await page.getByLabel(/^Name/).fill(name);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.locator('#note-title')).toHaveText(name);
  await page.getByLabel('Note text').fill(body);
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 5000 });
}

async function openGraph(page: Page, local = false) {
  await page.getByRole('tab', { name: 'Graph' }).click();
  await page.getByRole('button', { name: local ? /^Local graph of/ : 'Open graph' }).click();
  await expect(page.getByTestId('graph-status')).toBeVisible();
}

const status = (page: Page) => page.getByTestId('graph-status');
const pressed = (page: Page, name: string) => page.getByRole('toolbar', { name: 'Graph tools' }).getByRole('button', { name, exact: true });

test('graph shows links, embeds and relationships; filters, search, tags; selection and open', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'A', 'see [[B]] #x');
    await note(page, 'B', '![[C]]');
    await note(page, 'C', '---\nsupports: [[A]]\n---\nbody');
    await note(page, 'D', 'alone');
    await openGraph(page);
    await expect(status(page)).toHaveText('4 notes · 3 connections');
    await expect(page.locator('.graph-legend')).toContainText('supports');

    // Something was drawn once the layout settled.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const c = document.querySelector<HTMLCanvasElement>('[data-testid="graph-canvas"]')!;
          const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
          let n = 0;
          for (let i = 3; i < d.length; i += 4) if (d[i]! > 0) n++;
          return n;
        }),
      )
      .toBeGreaterThan(100);

    await pressed(page, 'Unlinked notes').click();
    await expect(status(page)).toHaveText('3 notes · 3 connections');
    await pressed(page, 'Relationships').click();
    await expect(status(page)).toHaveText('3 notes · 2 connections');
    await pressed(page, 'Relationships').click();
    await pressed(page, 'Tags').click();
    await expect(status(page)).toHaveText('3 notes · 1 tag · 4 connections');
    await expect(page.getByRole('list', { name: 'Graph notes' }).getByRole('button', { name: '#x' })).toHaveCount(1);
    await pressed(page, 'Tags').click();
    await pressed(page, 'Unlinked notes').click();

    await page.getByLabel('Filter graph by title').fill('b');
    await expect(status(page)).toHaveText('1 note · 0 connections');
    await page.getByLabel('Filter graph by title').fill('zzz');
    await expect(page.getByText('No notes to show.')).toBeVisible();
    await expect(page.getByText('No note titles match the search.')).toBeVisible();
    await page.getByLabel('Filter graph by title').fill('');

    // Selecting a note (accessible list) shows it in the inspector; "Open note" opens it.
    await page.getByRole('button', { name: 'Toggle inspector' }).click();
    // Keyboard path: the list is visually hidden until it has focus.
    const itemA = page.getByRole('list', { name: 'Graph notes' }).getByRole('button', { name: 'A', exact: true });
    await itemA.focus();
    await expect(page.getByRole('list', { name: 'Graph notes' })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(itemA).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('complementary', { name: 'Inspector' })).toContainText('A.md');
    await expect(page.getByRole('complementary', { name: 'Inspector' })).toContainText('Backlinks (0)');
    await pressed(page, 'Open note').click();
    await expect(page.locator('#note-title')).toHaveText('A');
  });
});

test('local graph around the current note, 1 and 2 steps; filters remembered', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'A', '[[B]]');
    await note(page, 'B', '[[C]]');
    await note(page, 'C', '[[D]]');
    await note(page, 'D', '');
    await note(page, 'E', '');
    await page.getByRole('tab', { name: 'Files' }).click();
    await page.getByRole('treeitem', { name: 'B' }).click();
    await openGraph(page, true);
    await expect(pressed(page, 'Local')).toHaveAttribute('aria-pressed', 'true');
    await expect(status(page)).toHaveText('3 notes · 2 connections');
    await pressed(page, '2 steps').click();
    await expect(status(page)).toHaveText('4 notes · 3 connections');
    await pressed(page, 'Local').click();
    await expect(status(page)).toHaveText('5 notes · 3 connections');

    await pressed(page, 'Unlinked notes').click();
    await page.reload();
    await openGraph(page);
    await expect(pressed(page, 'Unlinked notes')).toHaveAttribute('aria-pressed', 'false');
    await expect(status(page)).toHaveText('4 notes · 3 connections');
  });
});

test('empty vault: the graph explains there is nothing to show', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await openGraph(page);
    await expect(status(page)).toHaveText('0 notes · 0 connections');
    await expect(page.getByText('Your vault has no notes yet.')).toBeVisible();
  });
});

test('touch: tap a dot selects it, double-tap opens the note', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Solo', 'only note');
    await openGraph(page);
    await pressed(page, 'Fit').click(); // a single note is centred
    const box = (await page.getByLabel('Graph', { exact: true }).boundingBox())!;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const tap = (x: number, y: number, id = 1) =>
      page.evaluate(
        ({ x, y, id }) => {
          const el = document.querySelector('.canvas.graph')!;
          for (const type of ['pointerdown', 'pointerup'])
            el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, isPrimary: true }));
        },
        { x, y, id },
      );
    await tap(cx + 200, cy + 150); // empty space: nothing selected
    await expect(pressed(page, 'Open note')).toHaveCount(0);
    await tap(cx + 5, cy - 5);
    await expect(pressed(page, 'Open note')).toBeVisible();
    await tap(cx, cy);
    await expect(page.locator('#note-title')).toHaveText('Solo');
  });
});

test('touch: drag empty space to move the view, drag a dot to move the dot', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Solo', 'only note');
    await openGraph(page);
    const canvas = page.getByTestId('graph-canvas');
    await expect(canvas).toHaveAttribute('data-view', /./);
    await pressed(page, 'Fit').click(); // the dot is centred
    const box = (await page.getByLabel('Graph', { exact: true }).boundingBox())!;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const drag = (from: [number, number], to: [number, number], id: number) =>
      page.evaluate(
        async ({ from, to, id }) => {
          const el = document.querySelector('.canvas.graph')!;
          const ev = (type: string, x: number, y: number) =>
            el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, isPrimary: true }));
          ev('pointerdown', from[0], from[1]);
          for (let i = 1; i <= 10; i++) {
            ev('pointermove', from[0] + ((to[0] - from[0]) * i) / 10, from[1] + ((to[1] - from[1]) * i) / 10);
            await new Promise((r) => requestAnimationFrame(r));
          }
          ev('pointerup', to[0], to[1]);
        },
        { from, to, id },
      );
    const tap = (x: number, y: number, id: number) =>
      page.evaluate(
        ({ x, y, id }) => {
          const el = document.querySelector('.canvas.graph')!;
          for (const type of ['pointerdown', 'pointerup'])
            el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, isPrimary: true }));
        },
        { x, y, id },
      );

    // Empty space: the whole view moves.
    const before = await canvas.getAttribute('data-view');
    await drag([cx + 200, cy + 100], [cx + 260, cy + 140], 1);
    await expect(canvas).not.toHaveAttribute('data-view', before!);
    const [vx, vy] = (await canvas.getAttribute('data-view'))!.split(',').map(Number);
    const dot: [number, number] = [box.x + vx!, box.y + vy!]; // the dot sits at the world origin

    // On the dot: the dot moves, the view stays.
    const view = await canvas.getAttribute('data-view');
    await drag(dot, [dot[0] - 150, dot[1] + 80], 2);
    await expect(canvas).toHaveAttribute('data-view', view!);
    await tap(dot[0] - 150, dot[1] + 80, 3); // it is where it was dropped
    await expect(pressed(page, 'Open note')).toBeVisible();
  });
});

async function canvasWithEdge(page: Page) {
  await page.getByRole('tab', { name: 'Canvas' }).click();
  await page.getByRole('button', { name: '+ New canvas' }).click();
  await page.getByLabel('Canvas name').fill('Board');
  await page.getByRole('button', { name: 'Create' }).click();
  for (const n of ['Alpha', 'Beta']) {
    await page.getByRole('button', { name: '+ Note' }).click();
    await page.getByRole('combobox', { name: 'Note name' }).fill(n);
    await page.getByRole('option').first().click();
  }
  await page.getByLabel('Note card Alpha').click();
  await page.getByLabel('Note card Beta').click({ modifiers: ['Shift'] });
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByTestId('edge').locator('.edge-hit').dispatchEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', bubbles: true });
  await page.getByTestId('edge').locator('.edge-hit').dispatchEvent('pointerup', { pointerId: 1, pointerType: 'mouse', bubbles: true });
}

test('promote a canvas connection to a named relationship (explicit, previewed, safe)', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Alpha', '# Alpha\nbody');
    await note(page, 'Beta', 'b');
    await canvasWithEdge(page);
    await page.getByRole('button', { name: 'Make relationship…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Make relationship' });
    await expect(dialog.getByLabel('Relationship name')).toHaveValue('related');
    await dialog.getByLabel('Relationship name').fill('tags');
    await expect(dialog.getByRole('alert')).toContainText('can’t be used');
    await expect(dialog.getByRole('button', { name: 'Add relationship' })).toBeDisabled();
    await dialog.getByLabel('Relationship name').fill('supports');
    await expect(dialog.getByTestId('promote-preview')).toHaveText('supports:\n  - "[[Beta]]"');
    await dialog.getByRole('button', { name: 'Add relationship' }).click();
    await expect(page.getByRole('status')).toContainText('Added “supports” relationship to Alpha');

    expect(await readVaultFile(page, 'Alpha.md')).toBe('---\nsupports:\n  - "[[Beta]]"\n---\n# Alpha\nbody');
    await expect(page.getByTestId('edge')).toHaveCount(1); // the canvas connection stays
    expect(JSON.parse((await readVaultFile(page, '.atlas/canvas/Board.canvas'))!).edges).toHaveLength(1);

    // The inspector shows it from both sides; promoting again is refused.
    await page.getByRole('button', { name: 'Toggle inspector' }).click();
    await page.getByLabel('Note card Beta').click();
    await expect(page.getByTestId('relations')).toContainText('supports ← Alpha');
    await page.getByLabel('Note card Alpha').click();
    await expect(page.getByTestId('relations')).toContainText('supports → Beta');
    await page.getByTestId('edge').locator('.edge-hit').dispatchEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', bubbles: true });
    await page.getByTestId('edge').locator('.edge-hit').dispatchEvent('pointerup', { pointerId: 1, pointerType: 'mouse', bubbles: true });
    await page.getByRole('button', { name: 'Make relationship…' }).click();
    await page.getByLabel('Relationship name').fill('supports');
    await expect(page.getByRole('dialog', { name: 'Make relationship' }).getByRole('alert')).toContainText('already');
  });
});

test('promote: a connection to a text card cannot be promoted', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Alpha', 'a');
    await page.getByRole('tab', { name: 'Canvas' }).click();
    await page.getByRole('button', { name: '+ New canvas' }).click();
    await page.getByLabel('Canvas name').fill('Board');
    await page.getByRole('button', { name: 'Create' }).click();
    await page.getByRole('button', { name: '+ Note' }).click();
    await page.getByRole('combobox', { name: 'Note name' }).fill('Alpha');
    await page.getByRole('option').first().click();
    await page.getByRole('button', { name: '+ Text' }).click();
    await page.getByLabel('Card text').fill('idea');
    await page.getByLabel('Canvas', { exact: true }).click({ position: { x: 5, y: 5 } });
    await page.getByLabel('Note card Alpha').click();
    await page.getByLabel('Text card').click({ modifiers: ['Shift'] });
    await page.getByRole('button', { name: 'Connect' }).click();
    await page.getByTestId('edge').locator('.edge-hit').dispatchEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', bubbles: true });
    await page.getByTestId('edge').locator('.edge-hit').dispatchEvent('pointerup', { pointerId: 1, pointerType: 'mouse', bubbles: true });
    await expect(page.getByRole('button', { name: 'Remove from canvas' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Make relationship…' })).toHaveCount(0);
  });
});

test('promote: if the note changed elsewhere after the preview, a conflict copy is written instead', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const page = await ctx.newPage();
    await page.goto('/');
    await note(page, 'Alpha', 'original');
    await note(page, 'Beta', 'b');
    await canvasWithEdge(page);
    await page.getByRole('button', { name: 'Make relationship…' }).click();
    await expect(page.getByTestId('promote-preview')).toBeVisible();
    await writeVaultFile(page, 'Alpha.md', 'changed in another tab');
    await page.getByRole('button', { name: 'Add relationship' }).click();
    await expect(page.getByTestId('conflict-banner')).toBeVisible();
    expect(await readVaultFile(page, 'Alpha.md')).toBe('changed in another tab');
  });
});

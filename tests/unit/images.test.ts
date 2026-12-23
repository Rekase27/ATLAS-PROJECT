import { describe, expect, it } from 'vitest';
import { buildExport } from '../../src/backup/export';
import { applyImport, planImport } from '../../src/backup/import';
import { imageFileName, imageMarkdown, resolveImageRef } from '../../src/notes/attachments';
import { renderNote } from '../../src/notes/markdown';
import { MemoryStorage } from '../../src/storage/memory';
import { Vault } from '../../src/vault/vault';

const now = new Date(2026, 11, 23, 9, 15, 30);
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255, 254, 0, 0x80]);

describe('images', () => {
  it('get safe, readable file names', () => {
    expect(imageFileName('IMG_1234.HEIC', 'image/heic', now)).toBe('IMG_1234.heic');
    expect(imageFileName('image.png', 'image/png', now)).toBe('Pasted-image-2026-12-23-091530.png');
    expect(imageFileName('', 'image/png', now)).toBe('Pasted-image-2026-12-23-091530.png');
    expect(imageFileName('My (best) shot #2.jpeg', 'image/jpeg', now)).toBe('My-best-shot-2.jpeg');
    expect(imageFileName('../../evil.png', 'image/png', now)).toBe('evil.png');
    expect(() => imageFileName('notes.pdf', 'application/pdf', now)).toThrow(/not an image/);
  });

  it('are linked from the vault root, which GitHub also shows', () => {
    expect(imageMarkdown('Attachments/My shot.png')).toBe('![](/Attachments/My%20shot.png)');
  });

  it('resolve from the root, relative to the note, or by name for ![[embeds]]', () => {
    expect(resolveImageRef('/Attachments/My%20shot.png', 'A/B.md')).toBe('Attachments/My shot.png');
    expect(resolveImageRef('pics/x.png', 'A/B.md')).toBe('A/pics/x.png');
    expect(resolveImageRef('../x.png', 'A/B.md')).toBe('x.png');
    expect(resolveImageRef('../../x.png', 'A/B.md')).toBeNull();
    expect(resolveImageRef('https://example.com/x.png', 'B.md')).toBeNull();
    expect(resolveImageRef('/.atlas/x.png', 'B.md')).toBeNull();
    expect(resolveImageRef('/Attachments/x.txt', 'B.md')).toBeNull();
    expect(resolveImageRef('x.png', 'A/B.md', (n) => (n === 'x.png' ? 'Attachments/x.png' : null))).toBe('Attachments/x.png');
  });

  it('render as images Preview loads from the vault; web images stay as they are', () => {
    const html = renderNote('![a](/Attachments/x.png) ![[y.png|Y]] ![w](https://e.com/w.png) [[Note]]', { resolve: () => null });
    expect(html).toContain('<img class="note-img" data-vault-ref="/Attachments/x.png" alt="a" />');
    expect(html).toContain('<img class="note-img" data-vault-ref="y.png" data-embed="" alt="Y" />');
    expect(html).toContain('<img src="https://e.com/w.png" alt="w" />');
    expect(html).not.toMatch(/src="\/Attachments/);
  });

  it('are stored without overwriting, and survive a backup and restore byte for byte', async () => {
    const vault = new Vault(new MemoryStorage(), () => now);
    const a = await vault.addImage('shot.png', 'image/png', png);
    const b = await vault.addImage('shot.png', 'image/png', new Uint8Array([1, 2, 3]));
    expect([a, b]).toEqual(['Attachments/shot.png', 'Attachments/shot (copy).png']);
    await vault.create('Note.md', `# Note\n\n${imageMarkdown(a)}\n`);
    await expect(vault.addImage('huge.png', 'image/png', new Uint8Array(26 * 1024 * 1024))).rejects.toThrow(/up to 25 MB/);

    const { bytes } = await buildExport(vault, now, 'test');
    const fresh = new Vault(new MemoryStorage(), () => now);
    const plan = await planImport(fresh, bytes, now);
    expect(plan.entries.map((e) => `${e.kind}:${e.path}`).sort()).toEqual(['image:Attachments/shot (copy).png', 'image:Attachments/shot.png', 'note:Note.md']);
    await applyImport(fresh, plan);
    expect(await fresh.readImage('Attachments/shot.png')).toEqual(png);
    // Importing the same backup again finds everything identical.
    expect((await planImport(fresh, bytes, now)).entries.every((e) => e.status === 'identical')).toBe(true);
  });

  it('move with their folder byte for byte', async () => {
    const vault = new Vault(new MemoryStorage(), () => now);
    await vault.createImage('Trip/beach.png', png);
    await vault.moveFolder('Trip', 'Travel/Trip');
    expect(await vault.readImage('Travel/Trip/beach.png')).toEqual(png);
  });
});

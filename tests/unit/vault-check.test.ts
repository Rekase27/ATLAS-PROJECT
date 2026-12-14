import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '../../src/storage/memory';
import { Vault } from '../../src/vault/vault';
import { CHECK_TITLES, checkVault } from '../../src/vault/check';

class Watched extends MemoryStorage {
  writes = 0;
  unreadable = new Set<string>();
  override async readText(path: string) {
    if (this.unreadable.has(path)) throw new Error('I/O error');
    return super.readText(path);
  }
  override async writeText(path: string, content: string) {
    this.writes++;
    return super.writeText(path, content);
  }
  override async move(from: string, to: string) {
    this.writes++;
    return super.move(from, to);
  }
  override async removeFile(path: string) {
    this.writes++;
    return super.removeFile(path);
  }
}

const card = (file: string) => JSON.stringify({ nodes: [{ id: 'n1', type: 'file', file, x: 0, y: 0, width: 200, height: 100 }], edges: [] });

async function fixture() {
  const s = new Watched();
  const files: Record<string, string> = {
    'Good.md': '# Good\n[[Linked]]',
    'Linked.md': 'ok',
    '.atlas/canvas/Broken.canvas': '{bad',
    '.atlas/canvas/Board.canvas': card('Gone.md'),
    '.atlas/canvas/Fine.canvas': card('Good.md'),
    'BadFront.md': '---\nkey value\n---\nbody',
    'Links.md': '---\nrelated: [[AlsoNowhere]]\n---\nSee [[Nowhere]]',
    'X (conflict 2026-12-13 101500).md': 'x',
    'Y (imported 2026-12-13).md': 'y',
    'Z (restored).md': 'z',
    'photo.png': 'png',
    'Bad.md': 'cannot read',
    '.trash/2026-12-13_101500/Old.md': '[[Nowhere]]',
    '.atlas/export.json': '{}',
  };
  for (const [p, c] of Object.entries(files)) await s.writeText(p, c);
  s.unreadable.add('Bad.md');
  s.writes = 0;
  return { s, vault: new Vault(s) };
}

describe('checkVault', () => {
  it('finds each kind of problem without writing anything', async () => {
    const { s, vault } = await fixture();
    const r = await checkVault(vault);
    const got = r.findings.map((f) => `${f.kind}:${f.path}`).sort();
    expect(got).toEqual(
      [
        'unreadable:Bad.md',
        'damaged-canvas:.atlas/canvas/Broken.canvas',
        'missing-card-note:.atlas/canvas/Board.canvas',
        'frontmatter:BadFront.md',
        'broken-link:Links.md',
        'broken-link:Links.md',
        'copy:X (conflict 2026-12-13 101500).md',
        'copy:Y (imported 2026-12-13).md',
        'copy:Z (restored).md',
        'unknown-file:photo.png',
      ].sort(),
    );
    const broken = r.findings.filter((f) => f.kind === 'broken-link').map((f) => f.detail).join(' ');
    expect(broken).toContain('Nowhere');
    expect(broken).toContain('AlsoNowhere');
    expect(r.findings.find((f) => f.kind === 'missing-card-note')!.detail).toContain('Gone.md');
    expect(r.notes).toBe(8);
    expect(r.canvases).toBe(3);
    expect(s.writes).toBe(0);
  });

  it('reports nothing for a clean vault', async () => {
    const s = new MemoryStorage();
    await s.writeText('A.md', '[[B]]');
    await s.writeText('B.md', 'b');
    const r = await checkVault(new Vault(s));
    expect(r).toEqual({ notes: 2, canvases: 0, findings: [] });
  });

  it('has a title for every kind', () => {
    expect(Object.keys(CHECK_TITLES).sort()).toEqual(
      ['broken-link', 'copy', 'damaged-canvas', 'frontmatter', 'missing-card-note', 'unknown-file', 'unreadable'],
    );
    expect(CHECK_TITLES['broken-link']).toBe("Links to notes that don't exist");
  });
});

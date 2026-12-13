import { describe, expect, it } from 'vitest';
import { parseNote } from '../../src/notes/markdown';
import { NoteIndex } from '../../src/notes/noteIndex';
import { applyRename, planRename } from '../../src/notes/rename';
import { MemoryStorage } from '../../src/storage/memory';
import { Vault } from '../../src/vault/vault';

const FM = '---\nsupports:\n  - "[[Thesis]]"\n  - "[[Other|alias]]"\nrelated: ["[[A]]", "[[B]]"]\nsee: [[C]]\ntitle: plain\n---\n# Body\n';

describe('named relationships', () => {
  it('extracts relations from block lists, inline lists, quoted and bare scalars', () => {
    const p = parseNote(FM);
    expect(p.relations.map((r) => `${r.name}→${r.target}`)).toEqual(['supports→Thesis', 'supports→Other', 'related→A', 'related→B', 'see→C']);
    expect(p.links).toEqual([]);
    // Offsets point at the link text in the full note.
    const r = p.relations[4]!;
    expect(FM.slice(r.start, r.end)).toBe('[[C]]');
  });

  it('keeps the property for list items written at column 0', () => {
    const p = parseNote('---\nsupports:\n- "[[A]]"\n- [[B]]\n---\n');
    expect(p.relations.map((r) => `${r.name}→${r.target}`)).toEqual(['supports→A', 'supports→B']);
  });

  it('ignores frontmatter that is not at the top, and body links are not relations', () => {
    const p = parseNote('Body [[X]]\n---\nk: [[Y]]\n---\n');
    expect(p.relations).toEqual([]);
    expect(p.links.map((l) => l.target)).toEqual(['X', 'Y']);
  });

  it('relationsFrom / relationsTo resolve with the link resolver', () => {
    const idx = NoteIndex.fromEntries([
      { path: 'Notes/Thesis.md', content: '' },
      { path: 'A.md', content: '' },
      { path: 'Src.md', content: FM },
    ]);
    expect(idx.relationsFrom('Src.md')).toEqual([
      { name: 'supports', to: 'Notes/Thesis.md', target: 'Thesis' },
      { name: 'supports', to: null, target: 'Other' },
      { name: 'related', to: 'A.md', target: 'A' },
      { name: 'related', to: null, target: 'B' },
      { name: 'see', to: null, target: 'C' },
    ]);
    expect(idx.relationsTo('Notes/Thesis.md')).toEqual([{ name: 'supports', from: 'Src.md' }]);
    expect(idx.relationsTo('Src.md')).toEqual([]);
  });

  it('rename rewrites frontmatter relations', async () => {
    const v = new Vault(new MemoryStorage());
    await v.create('C.md', '');
    await v.create('Src.md', '---\nsee: [[C]]\nalso:\n  - "[[C|Cee]]"\n---\nbody [[C]]\n');
    const idx = await NoteIndex.build(v);
    const plan = planRename(idx, 'C.md', 'D.md');
    expect(plan.affected).toEqual([{ path: 'Src.md', links: 3 }]);
    await applyRename(v, idx, plan, true);
    expect(await v.storage.readText('Src.md')).toBe('---\nsee: [[D]]\nalso:\n  - "[[D|Cee]]"\n---\nbody [[D]]\n');
  });
});

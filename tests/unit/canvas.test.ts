import { describe, expect, it } from 'vitest';
import { edgeEndpoints, fitRect, rectEdgePoint, toWorld, zoomAt } from '../../src/canvas/geometry';
import { History } from '../../src/canvas/history';
import { arrangeGrid, arrangeStack, readingOrder, snap } from '../../src/canvas/layout';
import { bounds, nodesInGroup, parseCanvas, removeNodes, retargetFile, serializeCanvas, type CanvasDoc, type CanvasNode } from '../../src/canvas/model';
import { NoteIndex } from '../../src/notes/noteIndex';
import { applyRename, planRename } from '../../src/notes/rename';
import { MemoryStorage } from '../../src/storage/memory';
import { NotACanvasError, Vault } from '../../src/vault/vault';

const n = (id: string, x: number, y: number, w = 100, h = 50, extra: Partial<CanvasNode> = {}): CanvasNode => ({
  id, type: 'text', x, y, width: w, height: h, text: id, ...extra,
});

describe('parseCanvas', () => {
  it('round-trips and preserves unknown properties', () => {
    const text = JSON.stringify({ nodes: [{ ...n('a', 0, 0), custom: { k: 1 } }], edges: [], meta: 'keep' });
    const { doc, errors } = parseCanvas(text);
    expect(errors).toEqual([]);
    expect(doc.meta).toBe('keep');
    expect(doc.nodes[0]!.custom).toEqual({ k: 1 });
    expect(parseCanvas(serializeCanvas(doc)).doc).toEqual(doc);
  });
  it('reports invalid JSON without throwing', () => {
    expect(parseCanvas('{oops').errors[0]).toMatch(/Not valid JSON/);
    expect(parseCanvas('').errors).toEqual([]);
  });
  it('drops invalid nodes, duplicate ids, file cards without file, and dangling edges', () => {
    const { doc, errors } = parseCanvas(
      JSON.stringify({
        nodes: [n('a', 0, 0), n('a', 1, 1), { id: 'b', type: 'text', x: 'no' }, { id: 'c', type: 'file', x: 0, y: 0, width: 1, height: 1 }],
        edges: [{ id: 'e1', fromNode: 'a', toNode: 'zzz' }, { id: 'e2', fromNode: 'a', toNode: 'a' }],
      }),
    );
    expect(doc.nodes.map((x) => x.id)).toEqual(['a']);
    expect(doc.edges.map((x) => x.id)).toEqual(['e2']);
    expect(errors).toHaveLength(4);
  });
});

describe('model helpers', () => {
  const doc: CanvasDoc = {
    nodes: [n('g', 0, 0, 500, 500, { type: 'group' }), n('in', 10, 10), n('out', 600, 0), n('f', 20, 100, 100, 50, { type: 'file', file: 'A.md' })],
    edges: [{ id: 'e', fromNode: 'in', toNode: 'out' }],
  };
  it('bounds and group membership', () => {
    expect(bounds(doc.nodes)).toEqual({ x: 0, y: 0, width: 700, height: 500 });
    expect(nodesInGroup(doc, doc.nodes[0]!).map((x) => x.id)).toEqual(['in', 'f']);
  });
  it('removeNodes also removes their connections', () => {
    const d = removeNodes(doc, new Set(['out']));
    expect(d.nodes.map((x) => x.id)).toEqual(['g', 'in', 'f']);
    expect(d.edges).toEqual([]);
  });
  it('retargetFile', () => {
    const r = retargetFile(doc, 'A.md', 'B/A2.md');
    expect(r.changed).toBe(1);
    expect(r.doc.nodes[3]!.file).toBe('B/A2.md');
  });
});

describe('layout', () => {
  it('snap and reading order', () => {
    expect(snap(29)).toBe(20);
    expect(snap(31)).toBe(40);
    expect(readingOrder([n('b', 300, 5), n('c', 0, 200), n('a', 0, 0)]).map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });
  it('grid uses uniform cells from the top-left', () => {
    const pos = arrangeGrid([n('a', 0, 0), n('b', 500, 0), n('c', 0, 400, 200, 80), n('d', 900, 900)], 40);
    expect(Object.fromEntries(pos)).toEqual({ a: { x: 0, y: 0 }, b: { x: 240, y: 0 }, c: { x: 0, y: 120 }, d: { x: 240, y: 120 } });
  });
  it('stack keeps sizes', () => {
    const pos = arrangeStack([n('a', 0, 0, 100, 60), n('b', 300, 0, 100, 100)], 'column', 40);
    expect(Object.fromEntries(pos)).toEqual({ a: { x: 0, y: 0 }, b: { x: 0, y: 100 } });
  });
});

describe('geometry', () => {
  it('zoomAt keeps the point under the cursor fixed', () => {
    const v = { x: 100, y: 50, zoom: 1 };
    const before = toWorld(v, 300, 200);
    const after = toWorld(zoomAt(v, 300, 200, 2), 300, 200);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    expect(zoomAt(v, 0, 0, 100).zoom).toBe(4);
  });
  it('fitRect centres content and never zooms past 100%', () => {
    const v = fitRect({ x: 0, y: 0, width: 100, height: 100 }, 1000, 800);
    expect(v.zoom).toBe(1);
    expect(v.x).toBe(450);
  });
  it('edge endpoints sit on card borders', () => {
    expect(rectEdgePoint({ x: 0, y: 0, width: 100, height: 50 }, 500, 25)).toEqual({ x: 100, y: 25 });
    const e = edgeEndpoints({ x: 0, y: 0, width: 100, height: 100 }, { x: 0, y: 300, width: 100, height: 100 });
    expect(e).toEqual({ from: { x: 50, y: 100 }, to: { x: 50, y: 300 } });
  });
});

describe('History', () => {
  it('undo/redo and limit', () => {
    const h = new History<number>(2);
    h.push(1);
    h.push(2);
    h.push(3);
    expect(h.undo(4)).toBe(3);
    expect(h.undo(3)).toBe(2);
    expect(h.undo(2)).toBeNull();
    expect(h.redo(2)).toBe(3);
  });
});

describe('Vault canvas files', () => {
  it('restricts canvas files to .atlas/canvas/*.canvas and applies the same safety rules', async () => {
    const v = new Vault(new MemoryStorage(), () => new Date(2026, 0, 2, 3, 4, 5));
    await expect(v.createCanvas('Board.canvas', '{}')).rejects.toBeInstanceOf(NotACanvasError);
    await expect(v.createCanvas('.atlas/canvas/x.md', '{}')).rejects.toBeInstanceOf(NotACanvasError);
    const c = await v.createCanvas('.atlas/canvas/Board.canvas', '{}');
    await expect(v.createCanvas('.atlas/canvas/Board.canvas', '{}')).rejects.toThrow(/exists/);
    await v.storage.writeText(c.path, '{"changed":1}');
    const r = await v.saveCanvas(c.path, '{"mine":1}', c.hash);
    expect(r).toMatchObject({ status: 'conflict', conflictPath: '.atlas/canvas/Board (conflict 2026-01-02 030405).canvas' });
    expect(await v.listCanvases()).toHaveLength(2);
    expect(await v.listNotes()).toEqual([]);
    const t = await v.trashCanvas(c.path);
    expect(t).toBe('.trash/2026-01-02_030405/.atlas/canvas/Board.canvas');
  });

  it('note rename retargets canvas cards', async () => {
    const v = new Vault(new MemoryStorage());
    await v.create('A.md', '');
    await v.createCanvas('.atlas/canvas/B.canvas', serializeCanvas({ nodes: [n('x', 0, 0, 100, 50, { type: 'file', file: 'A.md' })], edges: [] }));
    await v.createCanvas('.atlas/canvas/Broken.canvas', '{bad json, file: "A.md"');
    const idx = await NoteIndex.build(v);
    const res = await applyRename(v, idx, planRename(idx, 'A.md', 'Z/A.md'), true);
    expect(res.canvases).toEqual(['.atlas/canvas/B.canvas']);
    expect(parseCanvas((await v.readCanvas('.atlas/canvas/B.canvas')).content).doc.nodes[0]!.file).toBe('Z/A.md');
    expect((await v.readCanvas('.atlas/canvas/Broken.canvas')).content).toBe('{bad json, file: "A.md"'); // untouched
  });
});

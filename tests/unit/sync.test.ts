import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '../../src/storage/memory';
import { Vault } from '../../src/vault/vault';
import { gitBlobSha, gitBlobShaBytes, isSyncedPath, syncOnce, type SyncState } from '../../src/sync/sync';
import { RemoteMovedError, type Change, type Remote, type RemoteFile, type RemoteHead } from '../../src/sync/github';
import { parseRepo } from '../../src/sync/config';

/** In-memory stand-in for a GitHub branch. */
class FakeRemote implements Remote {
  files_ = new Map<string, string | Uint8Array>(); // path -> content
  commits = 0;
  moveNext = false;
  private headId = 0;
  async head(): Promise<RemoteHead | null> {
    return this.files_.size || this.headId ? { commitSha: `c${this.headId}`, treeSha: `t${this.headId}` } : null;
  }
  private static sha(c: string | Uint8Array) {
    return typeof c === 'string' ? gitBlobSha(c) : gitBlobShaBytes(c);
  }
  async files(): Promise<RemoteFile[]> {
    return Promise.all([...this.files_].map(async ([path, c]) => ({ path, sha: await FakeRemote.sha(c) })));
  }
  async read(sha: string): Promise<string> {
    for (const c of this.files_.values()) if ((await FakeRemote.sha(c)) === sha) return typeof c === 'string' ? c : new TextDecoder().decode(c);
    throw new Error('no such blob');
  }
  async readBytes(sha: string): Promise<Uint8Array> {
    for (const c of this.files_.values()) if ((await FakeRemote.sha(c)) === sha) return typeof c === 'string' ? new TextEncoder().encode(c) : c;
    throw new Error('no such blob');
  }
  async commit(parent: RemoteHead | null, changes: Change[]): Promise<RemoteHead> {
    if (this.moveNext) {
      this.moveNext = false;
      throw new RemoteMovedError();
    }
    if ((parent?.commitSha ?? 'c0') !== `c${this.headId}`) throw new RemoteMovedError();
    for (const c of changes) if (c.bytes) this.files_.set(c.path, c.bytes);
    else if (c.content === null) this.files_.delete(c.path);
    else this.files_.set(c.path, c.content);
    this.commits++;
    this.headId++;
    return { commitSha: `c${this.headId}`, treeSha: `t${this.headId}` };
  }
  /** An edit made on GitHub (by Claude) outside ATLAS. */
  edit(path: string, content: string | Uint8Array | null) {
    if (content === null) this.files_.delete(path);
    else this.files_.set(path, content);
    this.headId++;
  }
}

async function setup() {
  let t = 0;
  const vault = new Vault(new MemoryStorage(), () => new Date(2026, 11, 18, 9, 0, t++));
  const remote = new FakeRemote();
  let state: SyncState = { base: {} };
  const sync = async () => {
    const r = await syncOnce(vault, remote, state, new Date(2026, 11, 18, 9, 30, 0));
    state = r.state;
    return r.result;
  };
  return { vault, remote, sync };
}

describe('GitHub sync', () => {
  it('computes git blob ids like git does', async () => {
    expect(await gitBlobSha('')).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
    expect(await gitBlobSha('hello\n')).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
  });

  it('uploads the vault on first sync and then has nothing to do', async () => {
    const { vault, remote, sync } = await setup();
    await vault.create('A.md', 'a');
    await vault.create('Projects/B.md', 'b');
    await vault.createCanvas('.atlas/canvas/Board.canvas', '{"nodes":[]}');
    expect((await sync()).uploaded.sort()).toEqual(['.atlas/canvas/Board.canvas', 'A.md', 'Projects/B.md']);
    expect(remote.files_.get('Projects/B.md')).toBe('b');
    const again = await sync();
    expect(again.uploaded).toEqual([]);
    expect(again.downloaded).toEqual([]);
    expect(remote.commits).toBe(1);
  });

  it('brings in notes Claude wrote and edits it made', async () => {
    const { vault, remote, sync } = await setup();
    await vault.create('A.md', 'mine');
    await sync();
    remote.edit('Claude/Summary.md', '# Summary');
    remote.edit('A.md', 'mine, improved by Claude');
    const r = await sync();
    expect(r.downloaded.sort()).toEqual(['A.md', 'Claude/Summary.md']);
    expect((await vault.read('Claude/Summary.md')).content).toBe('# Summary');
    expect((await vault.read('A.md')).content).toBe('mine, improved by Claude');
  });

  it('keeps both versions when a note changed on both sides', async () => {
    const { vault, remote, sync } = await setup();
    const a = await vault.create('A.md', 'v1');
    await sync();
    remote.edit('A.md', 'theirs');
    await vault.save('A.md', 'mine', a.hash);
    const r = await sync();
    expect(r.conflicts).toEqual(['A (from GitHub 2026-12-18 093000).md']);
    expect((await vault.read('A.md')).content).toBe('mine');
    expect((await vault.read('A (from GitHub 2026-12-18 093000).md')).content).toBe('theirs');
    expect(remote.files_.get('A.md')).toBe('mine');
    expect(remote.files_.get('A (from GitHub 2026-12-18 093000).md')).toBe('theirs');
  });

  it('deletions: removed there goes to the Trash here; removed here is removed there; an edit beats a delete', async () => {
    const { vault, remote, sync } = await setup();
    await vault.create('Gone there.md', 'x');
    await vault.create('Gone here.md', 'y');
    const e = await vault.create('Edited here.md', 'z');
    await sync();
    remote.edit('Gone there.md', null);
    remote.edit('Edited here.md', null);
    await vault.trash('Gone here.md');
    await vault.save('Edited here.md', 'z2', e.hash);
    const r = await sync();
    expect(r.trashedLocal).toEqual(['Gone there.md']);
    expect((await vault.listTrash()).some((t) => t.original === 'Gone there.md')).toBe(true);
    expect(r.deletedRemote).toEqual(['Gone here.md']);
    expect(remote.files_.has('Gone here.md')).toBe(false);
    expect(remote.files_.get('Edited here.md')).toBe('z2');
  });

  it('leaves files it does not own alone, and never syncs settings or the Trash', async () => {
    const { vault, remote, sync } = await setup();
    remote.edit('data.bin', 'binary');
    remote.edit('.github/workflows/x.yml', 'y');
    await vault.storage.writeText('.atlas/sync.json', '{"token":"secret"}');
    await vault.create('A.md', 'a');
    await vault.trash('A.md');
    await sync();
    expect([...remote.files_.keys()].sort()).toEqual(['.github/workflows/x.yml', 'data.bin']);
    expect(await vault.storage.exists('data.bin')).toBe(false);
    expect(isSyncedPath('.atlas/sync.json')).toBe(false);
    expect(isSyncedPath('.trash/x/A.md')).toBe(false);
    expect(isSyncedPath('.atlas/canvas/B.canvas')).toBe(true);
  });

  it('syncs images as bytes both ways, with the Trash and conflict copies like notes', async () => {
    const { vault, remote, sync } = await setup();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 255, 128, 7]);
    const path = await vault.addImage('photo.png', 'image/png', png);
    expect(path).toBe('Attachments/photo.png');
    await sync();
    expect(remote.files_.get('Attachments/photo.png')).toEqual(png);
    expect(isSyncedPath('Attachments/photo.png')).toBe(true);

    // Added on GitHub: downloaded byte for byte.
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0, 254]);
    remote.edit('Notes/pic.jpg', jpg);
    await sync();
    expect(await vault.readImage('Notes/pic.jpg')).toEqual(jpg);

    // Changed on both sides: both kept.
    await vault.replaceImage('Notes/pic.jpg', new Uint8Array([1]));
    remote.edit('Notes/pic.jpg', new Uint8Array([2]));
    const res = await sync();
    expect(res.conflicts).toEqual(['Notes/pic (from GitHub 2026-12-18 093000).jpg']);
    expect(await vault.readImage('Notes/pic.jpg')).toEqual(new Uint8Array([1]));
    expect(remote.files_.get('Notes/pic.jpg')).toEqual(new Uint8Array([1]));

    // Deleted on GitHub: moved to the Trash here.
    remote.edit('Attachments/photo.png', null);
    await sync();
    expect(await vault.storage.exists('Attachments/photo.png')).toBe(false);
    expect((await vault.listTrash()).some((t) => t.original === 'Attachments/photo.png' && t.kind === 'image')).toBe(true);
  });

  it('if the branch moved mid-sync, nothing is lost and the next sync finishes the job', async () => {
    const { vault, remote, sync } = await setup();
    await vault.create('A.md', 'a');
    remote.moveNext = true;
    await expect(sync()).rejects.toBeInstanceOf(RemoteMovedError);
    await sync();
    expect(remote.files_.get('A.md')).toBe('a');
  });

  it('reads repository names and URLs', () => {
    expect(parseRepo('Rekase27/atlas-vault')).toEqual({ owner: 'Rekase27', repo: 'atlas-vault' });
    expect(parseRepo('https://github.com/Rekase27/atlas-vault.git')).toEqual({ owner: 'Rekase27', repo: 'atlas-vault' });
    expect(parseRepo('not a repo')).toBeNull();
  });
});

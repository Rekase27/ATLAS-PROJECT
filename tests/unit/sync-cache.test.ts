import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '../../src/storage/memory';
import { Vault } from '../../src/vault/vault';
import { gitBlobSha, syncOnce, type SyncState } from '../../src/sync/sync';
import { RemoteMovedError, type Change, type Remote, type RemoteFile, type RemoteHead } from '../../src/sync/github';

/** A branch in memory that counts how often it is listed. */
class Branch implements Remote {
  files_ = new Map<string, string>();
  listed = 0;
  private id = 0;
  async head(): Promise<RemoteHead | null> {
    return this.id ? { commitSha: `c${this.id}`, treeSha: `t${this.id}` } : null;
  }
  async files(): Promise<RemoteFile[]> {
    this.listed++;
    return Promise.all([...this.files_].map(async ([path, c]) => ({ path, sha: await gitBlobSha(c) })));
  }
  async read(sha: string): Promise<string> {
    for (const c of this.files_.values()) if ((await gitBlobSha(c)) === sha) return c;
    throw new Error('no such blob');
  }
  async readBytes(): Promise<Uint8Array> {
    throw new Error('not used');
  }
  async commit(parent: RemoteHead | null, changes: Change[]): Promise<RemoteHead> {
    if ((parent?.commitSha ?? null) !== (this.id ? `c${this.id}` : null)) throw new RemoteMovedError();
    for (const c of changes) if (c.content === null) this.files_.delete(c.path);
    else this.files_.set(c.path, c.content);
    this.id++;
    return { commitSha: `c${this.id}`, treeSha: `t${this.id}` };
  }
  edit(path: string, content: string | null) {
    if (content === null) this.files_.delete(path);
    else this.files_.set(path, content);
    this.id++;
  }
}

describe('faster sync', () => {
  afterEach(() => vi.useRealTimers());

  it('reads only changed files, and lists the repository only when it moved', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 28, 9, 0, 0));
    const vault = new Vault(new MemoryStorage());
    const remote = new Branch();
    let state: SyncState = { base: {} };
    const sync = async () => {
      vi.setSystemTime(Date.now() + 60_000); // a minute between syncs
      const r = await syncOnce(vault, remote, state);
      state = r.state;
      return r.result;
    };
    for (let i = 0; i < 20; i++) await vault.create(`N${i}.md`, `note ${i}`);

    let r = await sync();
    expect(r.uploaded).toHaveLength(20);
    expect(r.readLocal).toBe(20);

    // Nothing changed anywhere: no file read, no listing (the branch is where this sync left it).
    const listed = remote.listed;
    r = await sync();
    expect(r).toMatchObject({ uploaded: [], downloaded: [], readLocal: 0 });
    expect(remote.listed).toBe(listed);

    // One local edit: only that file is read, and it is uploaded.
    const snap = await vault.read('N3.md');
    await vault.save('N3.md', 'note 3, edited', snap.hash);
    r = await sync();
    expect(r).toMatchObject({ uploaded: ['N3.md'], readLocal: 1 });
    expect(remote.files_.get('N3.md')).toBe('note 3, edited');

    // An edit on GitHub: the branch moved, so it is listed again, and the change comes down.
    remote.edit('N5.md', 'from GitHub');
    r = await sync();
    expect(r.downloaded).toEqual(['N5.md']);
    expect(remote.listed).toBe(listed + 1);
    expect((await vault.read('N5.md')).content).toBe('from GitHub');

    // The downloaded file is read again next time (its time changed), then trusted.
    r = await sync();
    expect(r.readLocal).toBe(1);
    r = await sync();
    expect(r.readLocal).toBe(0);
  });

  it('a file edited moments ago is always read (times may be coarse)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 28, 9, 0, 0));
    const vault = new Vault(new MemoryStorage());
    const remote = new Branch();
    await vault.create('A.md', 'a');
    let { state } = await syncOnce(vault, remote, { base: {} });
    // Same second: still read.
    ({ state } = await syncOnce(vault, remote, state).then((x) => {
      expect(x.result.readLocal).toBe(1);
      return x;
    }));
  });

  it('a stale cache never overwrites a local edit with a remote one', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 28, 9, 0, 0));
    const vault = new Vault(new MemoryStorage());
    const remote = new Branch();
    await vault.create('A.md', 'original');
    let { state } = await syncOnce(vault, remote, { base: {} });
    vi.setSystemTime(Date.now() + 60_000);
    ({ state } = await syncOnce(vault, remote, state));
    // Pretend the cache is wrong: it claims A.md is unchanged although it was edited.
    const snap = await vault.read('A.md');
    await vault.save('A.md', 'local edit', snap.hash);
    const st = await vault.storage.stat('A.md');
    state = { ...state, localCache: { 'A.md': { ...state.localCache!['A.md']!, size: st.size, modified: st.modified } } };
    remote.edit('A.md', 'remote edit');
    vi.setSystemTime(Date.now() + 60_000);
    const r = await syncOnce(vault, remote, state);
    expect((await vault.read('A.md')).content).toBe('local edit');
    expect(r.result.downloaded).toEqual([]);
  });
});

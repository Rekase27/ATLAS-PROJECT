import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '../../src/storage/memory';
import { Vault } from '../../src/vault/vault';

/** Mimics OPFS when storage is full: the file is created empty, then the write fails. */
class FullOnNewFile extends MemoryStorage {
  full = false;
  override async writeText(path: string, content: string): Promise<void> {
    if (this.full && !(await this.exists(path))) {
      await super.writeText(path, '');
      throw new DOMException('full', 'QuotaExceededError');
    }
    return super.writeText(path, content);
  }
}

describe('a failed write leaves no empty file behind', () => {
  it('create removes the file it created when the write fails', async () => {
    const storage = new FullOnNewFile();
    const vault = new Vault(storage);
    storage.full = true;
    await expect(vault.create('B.md', 'body')).rejects.toThrow();
    expect(await storage.exists('B.md')).toBe(false);
  });
  it('createCanvas removes the file it created when the write fails', async () => {
    const storage = new FullOnNewFile();
    const vault = new Vault(storage);
    storage.full = true;
    await expect(vault.createCanvas('.atlas/canvas/X.canvas', '{"nodes":[],"edges":[]}')).rejects.toThrow();
    expect(await storage.exists('.atlas/canvas/X.canvas')).toBe(false);
  });
});

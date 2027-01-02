/**
 * The small part of the GitHub REST API that sync needs (Git Data API: refs, trees, blobs, commits).
 * Talks only to https://api.github.com (allowed by the CSP's connect-src); the token is sent only there.
 */

export interface RemoteFile {
  path: string;
  /** Git blob SHA-1 of the file's bytes. */
  sha: string;
}

export interface RemoteHead {
  commitSha: string;
  treeSha: string;
}

export interface Change {
  path: string;
  /** New text, or null to delete the file. */
  content: string | null;
  /** New bytes instead of text (images). */
  bytes?: Uint8Array;
}

/** Base64 of bytes, in chunks (spreading a large array into String.fromCharCode overflows the stack). */
export function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** What the sync engine needs from a remote; GitHubApi implements it, tests use a fake. */
export interface Remote {
  head(): Promise<RemoteHead | null>;
  files(treeSha: string): Promise<RemoteFile[]>;
  read(sha: string): Promise<string>;
  readBytes(sha: string): Promise<Uint8Array>;
  /** Commits the changes on top of `parent` and moves the branch there. Throws RemoteMovedError if the branch moved. */
  commit(parent: RemoteHead | null, changes: Change[], message: string): Promise<RemoteHead>;
}

export class RemoteMovedError extends Error {
  constructor() {
    super('The repository changed while syncing; trying again.');
  }
}

export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface RepoInfo {
  fullName: string;
  private: boolean;
  canPush: boolean;
  defaultBranch: string;
}

const API = 'https://api.github.com';
const decoder = new TextDecoder();

function friendly(status: number, body: string, what: string): string {
  if (status === 401) return 'GitHub rejected the token. It may have expired or been revoked: create a new one.';
  if (status === 403 && /rate limit/i.test(body)) return 'GitHub rate limit reached. Sync will try again later.';
  if (status === 403) return `The token isn't allowed to ${what}. Give it "Contents: Read and write" on this repository.`;
  if (status === 404) return "Repository not found, or the token can't see it. Check the name and the token's repository access.";
  return `GitHub error ${status} while trying to ${what}.`;
}

export class GitHubApi implements Remote {
  constructor(
    readonly owner: string,
    readonly repo: string,
    private readonly token: string,
    readonly branch = 'main',
    private readonly fetchImpl: typeof fetch = (...a) => fetch(...a),
  ) {}

  private async call<T>(method: string, path: string, what: string, body?: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45_000);
    try {
      const res = await this.fetchImpl(`${API}${path}`, {
        method,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${this.token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        cache: 'no-store',
      signal: controller.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new GitHubError(friendly(res.status, text, what), res.status);
      }
      return (await res.json()) as T;
    } finally { clearTimeout(timer); }
  }

  private get base(): string {
    return `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}`;
  }

  async info(): Promise<RepoInfo> {
    const r = await this.call<{ full_name: string; private: boolean; permissions?: { push?: boolean }; default_branch: string }>(
      'GET',
      this.base,
      'read the repository',
    );
    return { fullName: r.full_name, private: r.private, canPush: r.permissions?.push === true, defaultBranch: r.default_branch };
  }

  async head(): Promise<RemoteHead | null> {
    try {
      const ref = await this.call<{ object: { sha: string } }>('GET', `${this.base}/git/ref/heads/${encodeURIComponent(this.branch)}`, 'read the branch');
      const commit = await this.call<{ tree: { sha: string } }>('GET', `${this.base}/git/commits/${ref.object.sha}`, 'read the latest commit');
      return { commitSha: ref.object.sha, treeSha: commit.tree.sha };
    } catch (e) {
      // 404: no such branch yet; 409: the repository is completely empty.
      if (e instanceof GitHubError && (e.status === 409 || (e.status === 404 && (await this.repoExists())))) return null;
      throw e;
    }
  }

  private async repoExists(): Promise<boolean> {
    try {
      await this.info();
      return true;
    } catch {
      return false;
    }
  }

  async files(treeSha: string): Promise<RemoteFile[]> {
    const t = await this.call<{ tree: { path: string; type: string; sha: string }[]; truncated: boolean }>(
      'GET',
      `${this.base}/git/trees/${treeSha}?recursive=1`,
      'list the files',
    );
    if (t.truncated) throw new Error('The repository is too large for GitHub to list in one go (over 100,000 files).');
    return t.tree.filter((e) => e.type === 'blob').map((e) => ({ path: e.path, sha: e.sha }));
  }

  async read(sha: string): Promise<string> {
    return decoder.decode(await this.readBytes(sha));
  }

  async readBytes(sha: string): Promise<Uint8Array> {
    const b = await this.call<{ content: string; encoding: string }>('GET', `${this.base}/git/blobs/${sha}`, 'download a file');
    if (b.encoding !== 'base64') throw new Error(`Unexpected blob encoding: ${b.encoding}`);
    const bin = atob(b.content.replace(/\n/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  async commit(parent: RemoteHead | null, changes: Change[], message: string): Promise<RemoteHead> {
    if (!parent) {
      // The Git Data API refuses an empty repository; the Contents API can create its first file.
      const first = changes.find((c) => c.content !== null || c.bytes);
      if (!first) throw new Error('Nothing to upload to an empty repository.');
      await this.call('PUT', `${this.base}/contents/${first.path.split('/').map(encodeURIComponent).join('/')}`, 'create the first file', {
        message,
        content: toBase64(first.bytes ?? new TextEncoder().encode(first.content!)),
        branch: this.branch,
      });
      const head = await this.head();
      if (!head) throw new Error('The repository is still empty after the first upload.');
      const rest = changes.filter((c) => c !== first);
      return rest.length ? this.commit(head, rest, message) : head;
    }
    // Text goes straight into the tree; bytes (images) are uploaded as blobs first.
    const entries = [];
    for (const c of changes) {
      if (c.bytes) {
        const blob = await this.call<{ sha: string }>('POST', `${this.base}/git/blobs`, 'upload an image', { content: toBase64(c.bytes), encoding: 'base64' });
        entries.push({ path: c.path, mode: '100644', type: 'blob', sha: blob.sha });
      } else if (c.content === null) entries.push({ path: c.path, mode: '100644', type: 'blob', sha: null });
      else entries.push({ path: c.path, mode: '100644', type: 'blob', content: c.content });
    }
    const tree = await this.call<{ sha: string }>('POST', `${this.base}/git/trees`, 'upload files', { base_tree: parent.treeSha, tree: entries });
    const commit = await this.call<{ sha: string }>('POST', `${this.base}/git/commits`, 'create a commit', {
      message,
      tree: tree.sha,
      parents: [parent.commitSha],
    });
    try {
      await this.call('PATCH', `${this.base}/git/refs/heads/${encodeURIComponent(this.branch)}`, 'update the branch', { sha: commit.sha, force: false });
    } catch (e) {
      if (e instanceof GitHubError && e.status === 422) throw new RemoteMovedError();
      throw e;
    }
    return { commitSha: commit.sha, treeSha: tree.sha };
  }
}

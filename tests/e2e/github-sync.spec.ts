import { createHash } from 'node:crypto';
import { expect, test, type BrowserContext } from '@playwright/test';
import { withPersistentContext } from './helpers';

const blobSha = (text: string) => {
  const body = Buffer.from(text, 'utf8');
  return createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${body.length}\0`), body])).digest('hex');
};

/** A tiny stand-in for the parts of api.github.com that ATLAS uses. */
class FakeGitHub {
  private trees = new Map<string, Map<string, string>>();
  private commits = new Map<string, string>(); // commit -> tree
  private n = 0;
  head: string | null;
  isPrivate = true;
  authHeaders: string[] = [];
  constructor(initial: Record<string, string> | null) {
    this.head = initial ? this.makeCommit(new Map(Object.entries(initial))) : null; // null: a brand-new empty repository
  }
  private makeCommit(files: Map<string, string>): string {
    const tree = `tree${++this.n}`;
    this.trees.set(tree, files);
    const commit = `commit${this.n}`;
    this.commits.set(commit, tree);
    return commit;
  }
  files(): Map<string, string> {
    return this.head ? this.trees.get(this.commits.get(this.head)!)! : new Map();
  }
  /** Claude writing to the repository from a chat. */
  push(path: string, content: string) {
    const next = new Map(this.files());
    next.set(path, content);
    this.head = this.makeCommit(next);
  }
  async install(ctx: BrowserContext) {
    await ctx.route('https://api.github.com/**', async (route) => {
      const req = route.request();
      this.authHeaders.push(req.headers()['authorization'] ?? '');
      const url = new URL(req.url());
      const p = url.pathname.replace('/repos/Rekase27/atlas-vault', '');
      const json = (status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (!url.pathname.startsWith('/repos/Rekase27/atlas-vault')) return json(404, { message: 'Not Found' });
      if (p === '' && req.method() === 'GET') return json(200, { full_name: 'Rekase27/atlas-vault', private: this.isPrivate, permissions: { push: true }, default_branch: 'main' });
      if (p === '/git/ref/heads/main') return this.head ? json(200, { object: { sha: this.head } }) : json(409, { message: 'Git Repository is empty.' });
      m0: {
        const c = p.match(/^\/contents\/(.+)$/);
        if (!c || req.method() !== 'PUT') break m0;
        const body = req.postDataJSON() as { content: string };
        const files = new Map(this.files());
        files.set(decodeURIComponent(c[1]!), Buffer.from(body.content, 'base64').toString('utf8'));
        this.head = this.makeCommit(files);
        return json(201, { content: {} });
      }
      let m = p.match(/^\/git\/commits\/(\w+)$/);
      if (m) return json(200, { tree: { sha: this.commits.get(m[1]!) } });
      m = p.match(/^\/git\/trees\/(\w+)$/);
      if (m && req.method() === 'GET')
        return json(200, { truncated: false, tree: [...this.trees.get(m[1]!)!].map(([path, c]) => ({ path, type: 'blob', sha: blobSha(c) })) });
      m = p.match(/^\/git\/blobs\/(\w+)$/);
      if (m) {
        const c = [...this.files().values(), ...[...this.trees.values()].flatMap((t) => [...t.values()])].find((x) => blobSha(x) === m![1]);
        return json(200, { encoding: 'base64', content: Buffer.from(c ?? '', 'utf8').toString('base64') });
      }
      if (p === '/git/trees' && req.method() === 'POST') {
        const body = req.postDataJSON() as { base_tree: string; tree: { path: string; content?: string; sha?: null }[] };
        const files = new Map(this.trees.get(body.base_tree)!);
        for (const e of body.tree) if (e.content === undefined) files.delete(e.path);
        else files.set(e.path, e.content);
        const tree = `tree${++this.n}`;
        this.trees.set(tree, files);
        return json(201, { sha: tree });
      }
      if (p === '/git/commits' && req.method() === 'POST') {
        const body = req.postDataJSON() as { tree: string; parents: string[] };
        const commit = `commit${++this.n}`;
        this.commits.set(commit, body.tree);
        return json(201, { sha: commit, parents: body.parents });
      }
      if (p === '/git/refs/heads/main' && req.method() === 'PATCH') {
        const body = req.postDataJSON() as { sha: string };
        this.head = body.sha; // (a real server also checks it is a fast-forward)
        return json(200, { object: { sha: body.sha } });
      }
      return json(404, { message: `unhandled ${req.method()} ${p}` });
    });
  }
}

async function connect(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('textbox', { name: 'Repository', exact: true }).fill('Rekase27/atlas-vault');
  await page.getByLabel('GitHub token').fill('github_pat_test');
  await page.getByRole('button', { name: 'Connect' }).click();
}

test('GitHub sync: uploads the vault, brings in notes Claude writes, and refuses public repositories', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const gh = new FakeGitHub({ 'CLAUDE.md': '# How Claude uses this vault\n' });
    await gh.install(ctx);
    const page = await ctx.newPage();
    await page.goto('/');
    await page.getByRole('button', { name: 'New note' }).first().click();
    await page.getByLabel(/^Name/).fill('Hello');
    await page.getByRole('button', { name: 'Create' }).click();
    await page.getByLabel('Note text').fill('from the iPad');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();

    // A public repository is refused: notes would be readable by anyone.
    gh.isPrivate = false;
    await connect(page);
    await expect(page.getByRole('alert')).toContainText('public');
    gh.isPrivate = true;
    await page.getByRole('button', { name: 'Connect' }).click();

    await expect(page.getByTestId('sync-repo')).toContainText('Rekase27/atlas-vault');
    await expect.poll(() => gh.files().get('Hello.md')).toBe('from the iPad');
    expect(gh.authHeaders.every((h) => h === 'Bearer github_pat_test')).toBe(true);
    // The repository's own file came in as a note.
    await expect(page.getByRole('tree').getByRole('button', { name: 'CLAUDE' })).toBeVisible();
    // Settings and the token are never uploaded.
    expect([...gh.files().keys()].some((p) => p.startsWith('.atlas/sync'))).toBe(false);

    // Claude adds a note from a chat; Sync now brings it in.
    gh.push('Claude/Reading list.md', '# Reading list\n\n- [[Hello]]');
    await page.getByRole('button', { name: 'Sync now' }).click();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('tree').getByRole('button', { name: 'Reading list' })).toBeVisible();
    await expect(page.getByTestId('sync-row')).toContainText('Synced');

    // After a reload the connection is remembered.
    await page.reload();
    await expect(page.getByTestId('sync-row')).toBeVisible();
  });
});

test("GitHub sync: a brand-new empty repository gets the vault and Claude's instructions", async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async (ctx) => {
    const gh = new FakeGitHub(null);
    await gh.install(ctx);
    const page = await ctx.newPage();
    await page.goto('/');
    await page.getByRole('button', { name: 'New note' }).first().click();
    await page.getByLabel(/^Name/).fill('Ideas/First');
    await page.getByRole('button', { name: 'Create' }).click();
    await connect(page);
    await expect.poll(() => [...gh.files().keys()].sort()).toEqual(['AGENTS.md', 'CLAUDE.md', 'Ideas/First.md']);
    expect(gh.files().get('CLAUDE.md')).toContain('Claude/');
    expect(gh.files().get('AGENTS.md')).toContain('ChatGPT/');
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('tree').getByRole('button', { name: 'CLAUDE' })).toBeVisible();
  });
});

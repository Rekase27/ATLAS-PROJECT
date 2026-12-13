import { devices, type Browser, type BrowserContext } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Persistent WebKit profile. Ephemeral contexts behave like Safari Private Browsing (OPFS blocked),
 * so any test that needs real storage must use this.
 */
export async function withPersistentContext(
  browser: Browser,
  baseURL: string,
  fn: (ctx: BrowserContext) => Promise<void>,
  viewport?: { width: number; height: number },
) {
  const dir = mkdtempSync(join(tmpdir(), 'atlas-wk-'));
  const { defaultBrowserType: _ignored, ...ipad } = devices['iPad Pro 11'];
  const ctx = await browser.browserType().launchPersistentContext(dir, { ...ipad, ...(viewport ? { viewport } : {}), baseURL });
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

import type { Page } from '@playwright/test';

/** Reads a file from the OPFS vault ('vault' folder); null if missing. */
export async function readVaultFile(page: Page, path: string): Promise<string | null> {
  return page.evaluate(async (p) => {
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('vault');
    const parts = p.split('/');
    try {
      for (const seg of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(seg);
      return await (await (await dir.getFileHandle(parts.at(-1)!)).getFile()).text();
    } catch {
      return null;
    }
  }, path);
}

/** Writes a file directly into the OPFS vault, simulating an outside change. */
export async function writeVaultFile(page: Page, path: string, content: string): Promise<void> {
  await page.evaluate(
    async ({ p, c }) => {
      let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('vault', { create: true });
      const parts = p.split('/');
      for (const seg of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(seg, { create: true });
      const w = await (await dir.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
      await w.write(c);
      await w.close();
    },
    { p: path, c: content },
  );
}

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

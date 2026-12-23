import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('hosting headers', () => {
  it('public/_headers sends the same CSP as index.html, plus frame-ancestors', () => {
    const meta = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(readFileSync('index.html', 'utf8'))![1]!;
    const header = /Content-Security-Policy: (.+)/.exec(readFileSync('public/_headers', 'utf8'))![1]!;
    expect(header).toBe(`${meta}; frame-ancestors 'none'`);
  });
});

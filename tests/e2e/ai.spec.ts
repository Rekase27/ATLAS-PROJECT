import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { withPersistentContext } from './helpers';

const FORMAT_R = 'Reply with the complete revised note inside one ```markdown code block';

/** Stubs the clipboard and (optionally) the Share sheet, recording what the app hands over. */
const stubs = (share: boolean) => {
  const w = window as unknown as { __copied?: string; __shared?: string; __failWrites: boolean };
  w.__failWrites = false;
  const proto = FileSystemWritableFileStream.prototype;
  const orig = proto.write;
  proto.write = function (this: FileSystemWritableFileStream, ...args: Parameters<typeof orig>) {
    if (w.__failWrites) return Promise.reject(new DOMException('full', 'QuotaExceededError'));
    return orig.apply(this, args);
  } as typeof orig;
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void (w.__copied = t) } });
  if (share) {
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (d: { text: string }) => void (w.__shared = d.text) });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
  }
};

/** Runs a test with storage, the stubs, and a check that ATLAS made no request to anywhere else. */
async function withApp(
  baseURL: string,
  browser: import('@playwright/test').Browser,
  share: boolean,
  fn: (page: Page, ctx: BrowserContext) => Promise<void>,
  viewport?: { width: number; height: number },
) {
  await withPersistentContext(browser, baseURL, async (ctx) => {
    await ctx.addInitScript(stubs, share);
    const external: string[] = [];
    ctx.on('request', (r) => {
      if (!r.url().startsWith(baseURL)) external.push(r.url());
    });
    const page = await ctx.newPage();
    await page.goto('/');
    await fn(page, ctx);
    expect(external).toEqual([]);
  }, viewport);
}

export async function note(page: Page, name: string, body: string) {
  await page.getByRole('button', { name: 'New note' }).first().click();
  await page.getByLabel(/^Name/).fill(name);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.locator('#note-title')).toHaveText(name);
  await page.getByLabel('Note text').fill(body);
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 5000 });
}

const panel = (page: Page) => page.getByRole('dialog', { name: 'Ask AI' });
const copied = (page: Page) => page.evaluate(() => (window as unknown as { __copied?: string }).__copied);

test('starts with only the open note and copies the exact message', async ({ browser, baseURL }) => {
  await withApp(baseURL!, browser, false, async (page) => {
    await note(page, 'B', 'bee');
    await note(page, 'A', 'see [[B]]');
    await page.getByRole('button', { name: 'Ask AI' }).click();
    await expect(panel(page)).toBeVisible();
    await expect(panel(page).getByTestId('ask-selected').locator('.ask-note-name')).toHaveText(['A']);
    await expect(panel(page).getByRole('button', { name: /all notes/i })).toHaveCount(0);
    await expect(panel(page).getByRole('button', { name: 'Share…' })).toHaveCount(0); // no Share sheet here
    await panel(page).getByRole('button', { name: 'Add linked notes' }).click();
    const linked = panel(page).getByRole('checkbox', { name: 'B', exact: true });
    await expect(linked).not.toBeChecked();
    await linked.check();
    await panel(page).getByRole('button', { name: 'Add selected' }).click();
    await expect(panel(page).getByTestId('ask-selected').locator('.ask-note-name')).toHaveText(['A', 'B']);
    await expect(panel(page).getByTestId('ask-summary')).toHaveText(/^2 notes · about \d+ words · ~\d+ tokens \(estimate\)$/);
    await panel(page).getByRole('button', { name: 'Summarize' }).click();
    const preview = await panel(page).getByTestId('ask-preview').textContent();
    expect(preview).toContain('=== Note: A.md ===\nsee [[B]]');
    expect(preview).toContain('=== Note: B.md ===\nbee');
    await panel(page).getByRole('button', { name: 'Copy' }).click();
    expect(await copied(page)).toBe(preview);
    await expect(page.getByTestId('toast')).toHaveText('Copied — paste it into your AI, then paste the reply back here if it rewrote a note');
    await expect(panel(page)).toBeHidden();
  });
});

test('Share… uses the Share sheet (any AI app)', async ({ browser, baseURL }) => {
  await withApp(baseURL!, browser, true, async (page) => {
    await note(page, 'A', 'alpha');
    await page.getByRole('button', { name: 'Ask AI' }).click();
    await panel(page).getByLabel('Your request').fill('What is this about?');
    const preview = await panel(page).getByTestId('ask-preview').textContent();
    await panel(page).getByRole('button', { name: 'Share…' }).click();
    expect(await page.evaluate(() => (window as unknown as { __shared?: string }).__shared)).toBe(preview);
    await expect(page.getByTestId('toast')).toHaveText('Sent — paste the reply back here if it rewrote a note');
  });
});

test('Improve writing is offered only for one note', async ({ browser, baseURL }) => {
  await withApp(baseURL!, browser, false, async (page) => {
    await note(page, 'Other', 'o');
    await note(page, 'A', 'alpha');
    await page.getByRole('button', { name: 'Ask AI' }).click();
    await panel(page).getByRole('button', { name: 'Improve writing' }).click();
    await expect(panel(page).getByTestId('ask-preview')).toContainText(FORMAT_R);
    await panel(page).getByLabel('Find a note to add').fill('Oth');
    await panel(page).getByRole('button', { name: 'Add Other' }).click();
    await expect(panel(page).getByRole('button', { name: 'Improve writing' })).toHaveCount(0);
    await expect(panel(page).getByTestId('ask-preview')).not.toContainText('Reply with the complete revised note');
  });
});

test('nothing can be sent without a request and a note', async ({ browser, baseURL }) => {
  await withApp(baseURL!, browser, false, async (page) => {
    await note(page, 'A', 'alpha');
    await page.getByRole('button', { name: 'Ask AI' }).click();
    await expect(panel(page).getByRole('button', { name: 'Copy' })).toBeDisabled();
    await expect(panel(page)).toContainText('Write a request and pick at least one note');
    await panel(page).getByLabel('Your request').fill('Hi');
    await expect(panel(page).getByRole('button', { name: 'Copy' })).toBeEnabled();
    await panel(page).getByRole('button', { name: 'Remove A' }).click();
    await expect(panel(page).getByRole('button', { name: 'Copy' })).toBeDisabled();
    await expect(panel(page).getByRole('button', { name: 'Add linked notes' })).toBeDisabled();
  });
});

// ── Bringing a reply back ──────────────────────────────────────────

const ORIGINAL = 'line1\nline2\nline3';
const REVISED = 'line1\nLINE2\nline3';
const REPLY = `Here you go:\n\`\`\`markdown\n${REVISED}\n\`\`\`\nHope it helps.`;
const replyDialog = (page: Page) => page.getByRole('dialog', { name: "Paste the AI's reply" });

async function openReply(page: Page, text: string) {
  await page.getByRole('button', { name: "Paste the AI's reply" }).click();
  await replyDialog(page).getByLabel("The AI's reply").fill(text);
}

test('apply shows the comparison, changes the note, keeps the old one in the Trash, and undo restores it', async ({ browser, baseURL }) => {
  await withApp(baseURL!, browser, false, async (page) => {
    const { readVaultFile } = await import('./helpers');
    await note(page, 'A', ORIGINAL);
    await openReply(page, REPLY);
    await expect(replyDialog(page)).toContainText('Using the Markdown block from the reply');
    const changes = replyDialog(page).getByRole('group', { name: 'Changes' });
    await expect(changes.locator('.diff-line.removed')).toHaveText(['− line2']);
    await expect(changes.locator('.diff-line.added')).toHaveText(['+ LINE2']);
    await replyDialog(page).getByRole('button', { name: 'Apply to note' }).click();
    await expect(replyDialog(page)).toBeHidden();
    await expect(page.getByLabel('Note text')).toHaveValue(REVISED);
    expect(await readVaultFile(page, 'A.md')).toBe(REVISED);
    await expect(page.getByTestId('undo-toast')).toContainText('Applied — the previous version is in the Trash');
    await expect(page.getByTestId('trash-button')).toHaveText('Trash (1)');
    await page.getByTestId('undo-toast').getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => readVaultFile(page, 'A.md')).toBe(ORIGINAL);
    await expect(page.getByLabel('Note text')).toHaveValue(ORIGINAL);
    await page.getByTestId('trash-button').click();
    await expect(page.getByRole('dialog', { name: 'Trash' })).toContainText('A (before AI)');
  });
});

test('cancel changes nothing', async ({ browser, baseURL }) => {
  await withApp(baseURL!, browser, false, async (page) => {
    const { readVaultFile } = await import('./helpers');
    await note(page, 'A', ORIGINAL);
    await openReply(page, REPLY);
    await replyDialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(replyDialog(page)).toBeHidden();
    expect(await readVaultFile(page, 'A.md')).toBe(ORIGINAL);
    await expect(page.getByTestId('trash-button')).toHaveText('Trash (0)');
  });
});

test('a note changed elsewhere gets a fresh comparison instead of being overwritten', async ({ browser, baseURL }) => {
  await withApp(baseURL!, browser, false, async (page) => {
    const { readVaultFile, writeVaultFile } = await import('./helpers');
    await note(page, 'A', ORIGINAL);
    await openReply(page, REPLY);
    await writeVaultFile(page, 'A.md', 'other');
    await replyDialog(page).getByRole('button', { name: 'Apply to note' }).click();
    await expect(replyDialog(page)).toContainText("This note changed — here's the updated comparison");
    await expect(replyDialog(page).getByRole('group', { name: 'Changes' }).locator('.diff-line.removed')).toHaveText(['− other']);
    expect(await readVaultFile(page, 'A.md')).toBe('other');
  });
});

test('with storage full nothing is applied', async ({ browser, baseURL }) => {
  await withApp(baseURL!, browser, false, async (page) => {
    const { readVaultFile } = await import('./helpers');
    await note(page, 'A', ORIGINAL);
    await openReply(page, REPLY);
    await page.evaluate(() => ((window as unknown as { __failWrites: boolean }).__failWrites = true));
    await replyDialog(page).getByRole('button', { name: 'Apply to note' }).click();
    await expect(replyDialog(page).getByRole('alert')).toHaveText(
      "Couldn't keep a copy of the current note, so nothing was changed. Empty the Trash to free space, then try again.",
    );
    await page.evaluate(() => ((window as unknown as { __failWrites: boolean }).__failWrites = false));
    expect(await readVaultFile(page, 'A.md')).toBe(ORIGINAL);
  });
});

test('save as new note keeps the original', async ({ browser, baseURL }) => {
  await withApp(baseURL!, browser, false, async (page) => {
    const { readVaultFile } = await import('./helpers');
    await note(page, 'A', ORIGINAL);
    await openReply(page, REPLY);
    await replyDialog(page).getByRole('button', { name: 'Save as new note' }).click();
    await expect(page.getByTestId('toast')).toHaveText('Saved as “A (AI)”');
    expect(await readVaultFile(page, 'A (AI).md')).toBe(REVISED);
    expect(await readVaultFile(page, 'A.md')).toBe(ORIGINAL);
  });
});

test('a reply without a Markdown block uses the whole reply', async ({ browser, baseURL }) => {
  await withApp(baseURL!, browser, false, async (page) => {
    await note(page, 'A', ORIGINAL);
    await openReply(page, 'just text');
    await expect(replyDialog(page)).toContainText('Using the whole reply');
    await expect(replyDialog(page).getByRole('button', { name: 'Use the whole reply instead' })).toHaveCount(0);
    await openReplyToggle(page);
  });
});

async function openReplyToggle(page: Page) {
  // Same note pasted with a block: the user can switch to the whole reply and back.
  await replyDialog(page).getByLabel("The AI's reply").fill(REPLY);
  await replyDialog(page).getByRole('button', { name: 'Use the whole reply instead' }).click();
  await expect(replyDialog(page)).toContainText('Using the whole reply');
  await replyDialog(page).getByRole('button', { name: 'Use only the Markdown block' }).click();
  await expect(replyDialog(page)).toContainText('Using the Markdown block from the reply');
}

// ── Fixes from the final review and the design audit ────────────────

test('a reply identical to a note ending in a newline shows no change', async ({ browser, baseURL }) => {
  await withApp(baseURL!, browser, false, async (page) => {
    const { writeVaultFile } = await import('./helpers');
    await note(page, 'A', 'x');
    await writeVaultFile(page, 'A.md', 'line1\nline2\n');
    await page.reload();
    await page.getByRole('button', { name: 'A', exact: true }).first().click();
    await openReply(page, '```markdown\nline1\nline2\n```');
    await expect(replyDialog(page)).toContainText('No changes compared with the note');
    await expect(replyDialog(page).getByRole('button', { name: 'Apply to note' })).toBeDisabled();
  });
});

test('after Copy the note keeps a visible way back until dismissed', async ({ browser, baseURL }) => {
  await withApp(baseURL!, browser, false, async (page) => {
    await note(page, 'A', ORIGINAL);
    await expect(page.getByRole('button', { name: "Paste the AI's reply" })).toContainText('Paste reply');
    await page.getByRole('button', { name: 'Ask AI' }).click();
    await panel(page).getByRole('button', { name: 'Improve writing' }).click();
    await panel(page).getByRole('button', { name: 'Copy' }).click();
    const waiting = page.getByTestId('awaiting-reply');
    await expect(waiting).toContainText('Sent to your AI. When it replies, paste the reply here.');
    await page.waitForTimeout(5000);
    await expect(waiting).toBeVisible();
    await waiting.getByRole('button', { name: 'Paste reply' }).click();
    await expect(replyDialog(page)).toBeVisible();
    await replyDialog(page).getByRole('button', { name: 'Cancel' }).click();
    await waiting.getByRole('button', { name: 'Dismiss' }).click();
    await expect(waiting).toBeHidden();
  });
});

test('asking for the rewritten note back is a choice of its own', async ({ browser, baseURL }) => {
  await withApp(baseURL!, browser, false, async (page) => {
    await note(page, 'Other', 'o');
    await note(page, 'A', 'alpha');
    await page.getByRole('button', { name: 'Ask AI' }).click();
    await expect(panel(page).getByLabel('Your request')).toBeFocused();
    const full = panel(page).getByRole('checkbox', { name: 'Ask for the full rewritten note back' });
    await expect(full).not.toBeChecked();
    await panel(page).getByLabel('Your request').fill('Make this shorter');
    await full.check();
    await expect(panel(page).getByTestId('ask-preview')).toContainText(FORMAT_R);
    await panel(page).getByRole('button', { name: 'Summarize' }).click();
    await panel(page).getByRole('button', { name: 'Ask', exact: true }).click();
    await expect(panel(page).getByLabel('Your request')).toHaveValue('');
    await panel(page).getByRole('button', { name: 'Improve writing' }).click();
    await expect(full).toBeChecked();
    await panel(page).getByLabel('Find a note to add').fill('Oth');
    await panel(page).getByRole('button', { name: 'Add Other' }).click();
    await expect(full).toHaveCount(0);
    await expect(panel(page).getByTestId('ask-preview')).not.toContainText(FORMAT_R);
  });
});

test('disabled send explains why, and ⌘↩ sends', async ({ browser, baseURL }) => {
  await withApp(baseURL!, browser, false, async (page) => {
    await note(page, 'A', 'alpha');
    await page.getByRole('button', { name: 'Ask AI' }).click();
    await expect(panel(page).getByRole('button', { name: 'Copy' })).toHaveAccessibleDescription('Write a request and pick at least one note');
    await panel(page).getByLabel('Your request').fill('Hi');
    await panel(page).getByLabel('Your request').press('Meta+Enter');
    await expect(panel(page)).toBeHidden();
    expect(await copied(page)).toContain('=== Note: A.md ===');
  });
});

test('a reply without a Markdown block warns, and the comparison has a summary', async ({ browser, baseURL }) => {
  await withApp(baseURL!, browser, false, async (page) => {
    await note(page, 'A', ORIGINAL);
    await openReply(page, 'Sure! Here it is:\nline1\nLINE2\nline3');
    await expect(replyDialog(page)).toContainText("This is the AI's whole reply, including any comments. Check it before applying, or save it as a new note.");
    await replyDialog(page).getByLabel("The AI's reply").fill(REPLY);
    await expect(replyDialog(page).getByTestId('diff-summary')).toHaveText('1 line removed, 1 added');
  });
});

test('Undo stays until dismissed or the note is edited', async ({ browser, baseURL }) => {
  await withApp(baseURL!, browser, false, async (page) => {
    await note(page, 'A', ORIGINAL);
    await openReply(page, REPLY);
    await replyDialog(page).getByRole('button', { name: 'Apply to note' }).click();
    const undo = page.getByTestId('undo-toast');
    await expect(undo).toBeVisible();
    await page.waitForTimeout(11_000);
    await expect(undo).toBeVisible();
    await page.getByLabel('Note text').press('End');
    await page.getByLabel('Note text').type(' more');
    await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 5000 });
    await expect(undo).toBeHidden();
  });
});

test('Apply stays reachable on a small screen with a long comparison', async ({ browser, baseURL }) => {
  await withApp(
    baseURL!,
    browser,
    false,
    async (page) => {
      const long = Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n');
      await note(page, 'A', long);
      await openReply(page, '```markdown\n' + long.replace(/line (\d*[05])$/gm, 'LINE $1') + '\n```');
      await expect(replyDialog(page).getByRole('button', { name: 'Apply to note' })).toBeInViewport();
    },
    { width: 744, height: 600 },
  );
});

test('the Ask AI button text has enough contrast in light mode', async ({ browser, baseURL }) => {
  await withApp(baseURL!, browser, false, async (page) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await note(page, 'A', 'alpha');
    const color = await page.getByRole('button', { name: 'Ask AI' }).evaluate((el) => getComputedStyle(el).color);
    expect(color).toBe('rgb(154, 67, 32)'); // #9a4320 ember: 6:1 on the light button background
  });
});

test('pick any AI: ChatGPT gets the message filled in, Gemini gets it copied, and the choice is remembered', async ({ browser, baseURL }) => {
  await withApp(baseURL!, browser, true, async (page) => {
    // Record the tabs ATLAS would open instead of opening them (no request leaves the app in tests).
    await page.evaluate(() => {
      const w = window as unknown as { __opened: string[] };
      w.__opened = [];
      window.open = ((url: string) => {
        w.__opened.push(url);
        return {} as Window;
      }) as typeof window.open;
    });
    const opened = () => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened);
    await note(page, 'A', 'alpha');
    await page.getByRole('button', { name: 'Ask AI' }).click();
    const ai = panel(page).getByRole('combobox', { name: 'AI', exact: true });
    await expect(ai).toHaveValue('share');
    await ai.selectOption('chatgpt');
    await expect(panel(page).getByTestId('ask-how')).toHaveText('Opens ChatGPT with the message filled in.');
    await panel(page).getByRole('button', { name: 'Summarize' }).click();
    const message = (await panel(page).getByTestId('ask-preview').textContent())!;
    await panel(page).getByRole('button', { name: 'Send to ChatGPT' }).click();
    expect(await opened()).toEqual([`https://chatgpt.com/?q=${encodeURIComponent(message)}`]);
    await expect(page.getByTestId('toast')).toContainText('Opened ChatGPT with your message');

    // Remembered next time; Gemini cannot be filled in, so the message is copied and Gemini opened.
    await page.getByRole('button', { name: 'Ask AI' }).click();
    await expect(ai).toHaveValue('chatgpt');
    await ai.selectOption('gemini');
    await expect(panel(page).getByTestId('ask-how')).toHaveText('Copies the message and opens Gemini: paste it there.');
    await panel(page).getByRole('button', { name: 'Summarize' }).click();
    await panel(page).getByRole('button', { name: 'Send to Gemini' }).click();
    expect((await opened()).at(-1)).toBe('https://gemini.google.com/app');
    expect(await copied(page)).toBe(message);
    await expect(page.getByTestId('toast')).toHaveText('Copied — paste it into Gemini, then paste the reply back here if it rewrote a note');

    // Any other AI, by its web address.
    await page.getByRole('button', { name: 'Ask AI' }).click();
    await ai.selectOption('custom');
    await panel(page).getByLabel('Its name').fill('DeepSeek');
    await panel(page).getByLabel(/^Its web address/).fill('https://chat.deepseek.com');
    await panel(page).getByRole('button', { name: 'Summarize' }).click();
    await panel(page).getByRole('button', { name: 'Send to DeepSeek' }).click();
    expect((await opened()).at(-1)).toBe('https://chat.deepseek.com');
  });
});

import { describe, expect, it } from 'vitest';
import { extractReply } from '../../src/ai/reply';

const F = '```';

describe('extractReply', () => {
  it('uses the whole text when there is no fence, without blank lines around it', () => {
    expect(extractReply('\n  just text \n')).toEqual({ fenced: null, whole: '  just text' });
  });
  it('returns only the body of a md block', () => {
    expect(extractReply(`Here:\n${F}md\nline1\nline2\n${F}\nBye`).fenced).toBe('line1\nline2');
  });
  it('takes the first markdown block', () => {
    expect(extractReply(`${F}markdown\none\n${F}\n${F}markdown\ntwo\n${F}`).fenced).toBe('one');
  });
  it('ignores non-markdown blocks', () => {
    expect(extractReply(`${F}js\nx\n${F}`).fenced).toBeNull();
  });
  it('gives null for an unclosed fence', () => {
    expect(extractReply(`${F}markdown\nnever closed`).fenced).toBeNull();
  });
  it('normalizes Windows line endings', () => {
    const r = extractReply(`${F}markdown\r\na\r\nb\r\n${F}\r\n`);
    expect(r.fenced).toBe('a\nb');
    expect(r.whole).toBe(`${F}markdown\na\nb\n${F}`);
  });
  it('keeps inner code blocks inside the note', () => {
    const body = `# Note\n${F}js\nx()\n${F}\nafter`;
    expect(extractReply(`Sure:\n${F}markdown\n${body}\n${F}\nDone.`).fenced).toBe(body);
  });
  it('closes a longer fence only with a fence as long', () => {
    expect(extractReply(`${F}\`markdown\na\n${F}\nb\n${F}\`\ntail`).fenced).toBe(`a\n${F}\nb`);
  });
  it('accepts tilde fences', () => {
    expect(extractReply('~~~markdown\na\n~~~').fenced).toBe('a');
  });
});

describe('review fixes', () => {
  it('keeps a bare code block inside the note', () => {
    const body = `# N\n${F}\ncode\n${F}\nafter`;
    expect(extractReply(`${F}markdown\n${body}\n${F}\nDone.`).fenced).toBe(body);
  });
  it('does not swallow a code block in the comments after the note', () => {
    expect(extractReply(`${F}markdown\nnote\n${F}\nExample:\n${F}js\nx\n${F}`).fenced).toBe('note');
  });
  it('whole reply keeps leading indentation, dropping only blank lines around it', () => {
    expect(extractReply('\n\n    indented\ntext\n\n').whole).toBe('    indented\ntext');
  });
});

describe('fitToNote', () => {
  it('keeps the note ending with a newline when it had one', async () => {
    const { fitToNote } = await import('../../src/ai/reply');
    const { diffLines, hasChanges } = await import('../../src/ai/diff');
    expect(fitToNote('# A\nbody\n', '# A\nbody')).toBe('# A\nbody\n');
    expect(hasChanges(diffLines('# A\nbody\n', fitToNote('# A\nbody\n', '# A\nbody')))).toBe(false);
    expect(fitToNote('no newline', 'x')).toBe('x');
    expect(fitToNote('a\n', 'x\n')).toBe('x\n');
    expect(fitToNote('a\n', '')).toBe('');
  });
});

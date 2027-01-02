/**
 * Pulls the rewritten note out of Claude's reply: the body of the first ```markdown / ```md block, keeping any
 * code blocks inside the note intact. Falls back to the whole reply when there is no complete block.
 */
export function extractReply(reply: string): { fenced: string | null; whole: string } {
  const text = reply.replace(/\r\n/g, '\n');
  // Only blank lines go: the first line's indentation is part of the note.
  return { fenced: firstMarkdownBlock(text.split('\n')), whole: text.replace(/^(?:[ \t]*\n)+/, '').trimEnd() };
}

/**
 * Claude's block never ends with a newline, but notes usually do. Give the reply the note's final newline so an
 * unchanged note shows no change and Apply doesn't strip it.
 */
export function fitToNote(base: string, text: string): string {
  if (text && base.endsWith('\n') && !text.endsWith('\n')) return `${text}\n`;
  return text;
}

const OPEN_MD = /^(`{3,}|~{3,})\s*(markdown|md)\s*$/i;
const FENCE = /^(`{3,}|~{3,})(.*)$/;

function firstMarkdownBlock(lines: string[]): string | null {
  for (let i = 0; i < lines.length; i++) {
    const open = OPEN_MD.exec(lines[i]!.trim());
    if (!open) continue;
    const ch = open[1]![0]!;
    const len = open[1]!.length;
    // Fences inside the note pair up as open/close (a bare fence can open a code block too). The block ends at the
    // last bare fence that is not inside one of the note's own code blocks.
    let inner: { ch: string; len: number } | null = null;
    let end = -1;
    for (let j = i + 1; j < lines.length; j++) {
      if (end !== -1 && OPEN_MD.test(lines[j]!.trim())) break;
      const f = FENCE.exec(lines[j]!.trim());
      if (!f) continue;
      const fch = f[1]![0]!;
      const flen = f[1]!.length;
      const bare = f[2]!.trim() === '';
      if (inner) {
        // A fence as long as the outer one (e.g. ```` around ``` blocks) can only belong to the outer block.
        if (bare && fch === ch && flen >= len && inner.len < len) end = j;
        if (bare && fch === inner.ch && flen >= inner.len) inner = null;
        continue;
      }
      if (bare && fch === ch && flen >= len) end = j;
      inner = { ch: fch, len: flen };
    }
    return end === -1 ? null : lines.slice(i + 1, end).join('\n');
  }
  return null;
}

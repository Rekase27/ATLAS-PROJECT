import { parseFrontmatter, splitFrontmatter } from '../notes/frontmatter';
import { extractRelations } from '../notes/markdown';

/**
 * Adds a named relationship (`name: [[Target]]`) to a note's frontmatter as a pure text edit.
 * Only adds a line or a list item: every existing line is kept byte for byte, except an inline
 * list (`name: [...]`), which gains one item. Shapes it cannot extend safely are refused.
 */
export type AddRelationResult = { ok: true; content: string; line: string } | { ok: false; reason: string };

const RESERVED = new Set(['tags', 'tag', 'aliases', 'alias', 'cssclasses']);

export function isValidRelationName(key: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_\- ]{0,39}$/.test(key) && !/\s$/.test(key) && !RESERVED.has(key.toLowerCase());
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function quoted(linkText: string): string {
  const link = `[[${linkText}]]`;
  return link.includes('"') ? `'${link.replace(/'/g, "''")}'` : `"${link}"`;
}

const isItem = (line: string) => /^\s+-(\s|$)/.test(line) || /^-\s/.test(line);

export function addRelation(content: string, key: string, linkText: string): AddRelationResult {
  if (!isValidRelationName(key)) return { ok: false, reason: `“${key}” can’t be used as a relationship name. Use letters, digits, spaces, - or _, starting with a letter (not tags or aliases).` };
  if (!linkText || /[\[\]\n]/.test(linkText)) return { ok: false, reason: 'That note name can’t be written as a link.' };
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const item = quoted(linkText);
  const split = splitFrontmatter(content);

  if (split.raw === null) {
    const line = `${key}:\n  - ${item}`;
    return { ok: true, line, content: `---${eol}${key}:${eol}  - ${item}${eol}---${eol}${content}` };
  }
  if (parseFrontmatter(split.raw).errors.length) return { ok: false, reason: 'This note’s properties contain lines ATLAS can’t read, so they were left untouched. Add the relationship by hand.' };
  const target = linkText.toLowerCase();
  if (extractRelations(content, split.bodyOffset).some((r) => r.name === key && r.target.toLowerCase() === target)) {
    return { ok: false, reason: `This note already has the “${key}” relationship to ${linkText}.` };
  }

  const lines = content.split(eol);
  const close = lines.findIndex((l, i) => i > 0 && /^(?:---|\.\.\.)[ \t]*$/.test(l));
  if (close < 0) return { ok: false, reason: 'This note’s properties block is not closed.' };
  const keyRe = new RegExp(`^${escapeRe(key)}\\s*:(.*)$`);
  const at = lines.findIndex((l, i) => i > 0 && i < close && keyRe.test(l));

  if (at < 0) {
    lines.splice(close, 0, `${key}:`, `  - ${item}`);
    return { ok: true, line: `${key}:\n  - ${item}`, content: lines.join(eol) };
  }
  const value = keyRe.exec(lines[at]!)![1]!.trim();
  if (value === '') {
    let end = at + 1;
    while (end < close && isItem(lines[end]!)) end++;
    lines.splice(end, 0, `  - ${item}`);
    return { ok: true, line: `  - ${item}`, content: lines.join(eol) };
  }
  if (value.startsWith('[') && !value.startsWith('[[') && value.endsWith(']')) {
    const old = lines[at]!;
    const open = old.indexOf('[');
    const inner = old.slice(open + 1, old.lastIndexOf(']')).trim();
    lines[at] = `${old.slice(0, open)}[${inner ? `${inner}, ` : ''}${item}]`;
    return { ok: true, line: lines[at]!, content: lines.join(eol) };
  }
  return { ok: false, reason: `“${key}” already has a single value in this note. Turn it into a list by hand to add more.` };
}

import { micromark } from 'micromark';
import { gfm, gfmHtml } from 'micromark-extension-gfm';
import { parseFrontmatter, splitFrontmatter, type FrontmatterValue } from './frontmatter';

/** A [[wikilink]] or ![[embed]] found in note source. Offsets refer to the full note text. */
export interface WikiLink {
  target: string; // note name or path, without heading/alias
  heading: string | null; // after '#'
  alias: string | null; // after '|'
  embed: boolean;
  start: number;
  end: number;
}

export interface Tag {
  name: string; // without '#', as written
  start: number;
  end: number;
}

/** A [[link]] inside frontmatter: a named relationship (`name: [[Target]]`). */
export interface Relation extends WikiLink {
  name: string; // the frontmatter property, as written
}

export interface ParsedNote {
  frontmatter: Record<string, FrontmatterValue>;
  frontmatterErrors: string[];
  links: WikiLink[]; // body only
  relations: Relation[]; // frontmatter only
  tags: string[]; // unique, lower-cased, includes frontmatter tags
  headings: { level: number; text: string }[];
}

/**
 * Replaces code (fenced blocks, inline code spans) with spaces of equal length so that
 * wikilinks/tags inside code are ignored while offsets stay valid for the original text.
 */
export function maskCode(text: string): string {
  const chars = text.split('');
  const blank = (from: number, to: number) => {
    for (let i = from; i < to; i++) if (chars[i] !== '\n') chars[i] = ' ';
  };
  // Fenced code blocks: ``` or ~~~ (3+), closed by a fence of the same char and ≥ length, or EOF.
  const lines = text.split('\n');
  let pos = 0;
  let fence: { ch: string; len: number; start: number } | null = null;
  for (const line of lines) {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (m && m[1]![0] === fence.ch && m[1]!.length >= fence.len && line.trim() === m[1]) {
        blank(fence.start, pos + line.length);
        fence = null;
      }
    } else if (m) {
      fence = { ch: m[1]![0]!, len: m[1]!.length, start: pos };
    }
    pos += line.length + 1;
  }
  if (fence) blank(fence.start, text.length);
  // Inline code spans: a run of N backticks closed by the next run of exactly N backticks.
  const masked = chars.join('');
  const re = /(`+)/g;
  let m: RegExpExecArray | null;
  let open: { len: number; start: number } | null = null;
  while ((m = re.exec(masked))) {
    const len = m[1]!.length;
    if (!open) open = { len, start: m.index };
    else if (len === open.len) {
      blank(open.start, m.index + len);
      open = null;
    }
  }
  return chars.join('');
}

const WIKILINK = /(!?)\[\[([^\[\]\n]+?)\]\]/g;
// A tag starts after whitespace/line start, may contain letters, digits, _ - /, and must contain a non-digit.
const TAG = /(^|\s)#([\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)/gu;

function parseLinkInner(inner: string): { target: string; heading: string | null; alias: string | null } {
  let rest = inner;
  let alias: string | null = null;
  const pipe = rest.indexOf('|');
  if (pipe >= 0) {
    alias = rest.slice(pipe + 1).trim() || null;
    rest = rest.slice(0, pipe);
  }
  let heading: string | null = null;
  const hash = rest.indexOf('#');
  if (hash >= 0) {
    heading = rest.slice(hash + 1).trim() || null;
    rest = rest.slice(0, hash);
  }
  return { target: rest.trim(), heading, alias };
}

export function extractLinks(text: string, masked = maskCode(text)): WikiLink[] {
  const out: WikiLink[] = [];
  for (const m of masked.matchAll(WIKILINK)) {
    const inner = text.slice(m.index + m[1]!.length + 2, m.index + m[0].length - 2);
    const parsed = parseLinkInner(inner);
    if (!parsed.target && !parsed.heading) continue;
    out.push({ ...parsed, embed: m[1] === '!', start: m.index, end: m.index + m[0].length });
  }
  return out;
}

export function extractTags(text: string, masked = maskCode(text)): Tag[] {
  const out: Tag[] = [];
  // Ignore headings' leading '#'s and anything inside wikilinks or URLs.
  const noLinks = masked.replace(WIKILINK, (s) => ' '.repeat(s.length)).replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, (s) => ' '.repeat(s.length));
  for (const m of noLinks.matchAll(TAG)) {
    const start = m.index + m[1]!.length;
    const name = m[2]!.replace(/\/+$/, '');
    if (name) out.push({ name, start, end: start + 1 + name.length });
  }
  return out;
}

function frontmatterTags(fm: Record<string, FrontmatterValue>): string[] {
  const v = fm.tags ?? fm.tag;
  if (v === undefined) return [];
  const list = Array.isArray(v) ? v : v.split(/[,\s]+/);
  return list.map((t) => t.replace(/^#/, '').trim()).filter(Boolean);
}

const FM_KEY = /^([A-Za-z0-9_\-. ]+?)\s*:/;

/** Wikilinks inside the frontmatter block, each attributed to the property it belongs to. */
export function extractRelations(text: string, bodyOffset = splitFrontmatter(text).bodyOffset): Relation[] {
  const out: Relation[] = [];
  if (bodyOffset === 0) return out;
  let key: string | null = null;
  let pos = 0;
  for (const line of text.slice(0, bodyOffset).split('\n')) {
    const start = pos;
    pos += line.length + 1;
    if (/^\S/.test(line) && !/^-(\s|$)/.test(line)) {
      const m = FM_KEY.exec(line);
      key = m ? m[1]! : null;
    }
    if (!key || !line.includes('[[')) continue;
    const span = ' '.repeat(start) + line + ' '.repeat(Math.max(0, text.length - start - line.length));
    for (const l of extractLinks(text, span)) if (l.target) out.push({ ...l, embed: false, name: key });
  }
  return out;
}

export function parseNote(text: string): ParsedNote {
  const split = splitFrontmatter(text);
  const fm = parseFrontmatter(split.raw);
  const masked = maskCode(text);
  // Only scan the body (offsets still refer to the full text).
  const bodyMasked = ' '.repeat(split.bodyOffset) + masked.slice(split.bodyOffset);
  const links = extractLinks(text, bodyMasked);
  const tags = new Set([...frontmatterTags(fm.data), ...extractTags(text, bodyMasked).map((t) => t.name)].map((t) => t.toLowerCase()));
  const headings: { level: number; text: string }[] = [];
  for (const line of bodyMasked.split('\n')) {
    const h = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) headings.push({ level: h[1]!.length, text: h[2]! });
  }
  const relations = extractRelations(text, split.bodyOffset);
  return { frontmatter: fm.data, frontmatterErrors: fm.errors, links, relations, tags: [...tags].sort(), headings };
}

// ── Rendering ────────────────────────────────────────────────────────────────

export interface RenderOptions {
  /** Resolves a link target to a note path, or null when no such note exists. */
  resolve: (target: string) => string | null;
  /**
   * Shows ![[Note]] and ![[Note#Heading]] on a line of their own as the embedded note itself: returns the note's
   * text, or null to keep the embed a link. Without it, every note embed is a link.
   */
  noteText?: ((path: string) => string | null) | undefined;
  /** Notes being embedded around this one (outermost first): stops an embed from showing itself again. */
  embedStack?: string[];
}

/** Embeds inside embeds are shown this many levels deep; deeper ones stay links. */
export const EMBED_DEPTH = 3;
/** Characters of an embedded note shown in place; the rest is behind a link to the note. */
export const EMBED_CHARS = 20000;

/** The part of a note body under a heading (the heading included), up to the next heading of the same or a higher level. */
export function sectionUnder(body: string, heading: string): string | null {
  const want = heading.trim().toLowerCase();
  const lines = body.split('\n');
  let fence: string | null = null;
  let start = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (fence === null) fence = f[1]![0]!;
      else if (f[1]![0] === fence) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (!h) continue;
    if (start < 0) {
      if (h[2]!.toLowerCase() === want) {
        start = i;
        level = h[1]!.length;
      }
    } else if (h[1]!.length <= level) return lines.slice(start, i).join('\n');
  }
  return start < 0 ? null : lines.slice(start).join('\n');
}

function embedHtml(path: string, heading: string | null, label: string, opts: RenderOptions): string | null {
  const stack = opts.embedStack ?? [];
  if (!opts.noteText || stack.length >= EMBED_DEPTH) return null;
  const linkAttrs = `class="wikilink" href="#" data-target="${escapeHtml(path)}" data-path="${escapeHtml(path)}"${heading ? ` data-heading="${escapeHtml(heading)}"` : ''}`;
  const head = `<div class="note-embed-head"><a ${linkAttrs}>${escapeHtml(label)}</a></div>`;
  if (stack.includes(path)) return `<div class="note-embed note-embed-loop">${head}<p class="muted small">This note is already shown above, so it is not repeated here.</p></div>`;
  const text = opts.noteText(path);
  if (text === null) return null;
  let body = noteBody(text);
  if (heading) {
    const part = sectionUnder(body, heading);
    if (part === null) return `<div class="note-embed">${head}<p class="muted small">No heading “${escapeHtml(heading)}” in this note.</p></div>`;
    body = part;
  }
  let more = '';
  if (body.length > EMBED_CHARS) {
    // Cut at a line break so a table or list is not split mid-row.
    const cut = body.lastIndexOf('\n', EMBED_CHARS);
    body = body.slice(0, cut > EMBED_CHARS / 2 ? cut : EMBED_CHARS);
    more = `<p class="note-embed-more"><a ${linkAttrs}>Open the note to read the rest</a></p>`;
  }
  const inner = renderBody(body, { ...opts, embedStack: [...stack, path] });
  return `<div class="note-embed" data-embed-path="${escapeHtml(path)}">${head}<div class="note-embed-body">${inner}</div>${more}</div>`;
}

const P_OPEN = '';
const P_CLOSE = '';

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * Renders the note body to HTML. Raw HTML in notes is escaped and dangerous URL
 * protocols are dropped (micromark defaults). Wikilinks and tags become elements with
 * data attributes; the UI handles clicks — no inline handlers or javascript: URLs.
 */
export function renderNote(text: string, opts: RenderOptions): string {
  return renderBody(noteBody(text), opts);
}

/** The body that gets rendered: frontmatter removed, placeholder characters neutralized. */
function noteBody(text: string): string {
  return splitFrontmatter(text.replace(/[\ue000\ue001]/g, '\ufffd')).body;
}

/**
 * Splits a note body into sections that render the same one by one as all at once, so a very long note can be
 * shown a section at a time (Preview) instead of freezing the page while it is parsed in one go.
 * A section starts at a heading (`#` in the first column, after a blank line) outside fenced code and HTML comments.
 * Link reference definitions and footnotes apply across the whole note, so a note that has them stays one section.
 */
export function splitSections(body: string, minChars = 4000): string[] {
  if (/^ {0,3}\[[^\]\n]+\]:/m.test(body)) return [body];
  const lines = body.split('\n');
  const out: string[] = [];
  let fence: { ch: string; len: number } | null = null;
  let comment = false;
  let start = 0; // line index where the current section starts
  let chars = 0; // characters in the current section so far
  let prevBlank = true;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1]![0] === fence.ch && close[1]!.length >= fence.len) fence = null;
    } else if (comment) {
      if (line.includes('-->')) comment = false;
    } else {
      const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (open) fence = { ch: open[1]![0]!, len: open[1]!.length };
      else if (line.includes('<!--') && !line.slice(line.indexOf('<!--')).includes('-->')) comment = true;
      else if (prevBlank && i > start && chars >= minChars && /^#{1,6}(\s|$)/.test(line)) {
        out.push(lines.slice(start, i).join('\n'));
        start = i;
        chars = 0;
      }
    }
    chars += line.length + 1;
    prevBlank = line.trim() === '';
  }
  out.push(lines.slice(start).join('\n'));
  return out;
}

/** The note as separately rendered sections (see splitSections); joined, they match renderNote. */
export function noteSections(text: string): string[] {
  return splitSections(noteBody(text));
}

/** Renders one section returned by noteSections. */
export function renderSection(section: string, opts: RenderOptions): string {
  return renderBody(section, opts);
}

function renderBody(body: string, opts: RenderOptions): string {
  const masked = maskCode(body);
  const tokens: string[] = [];
  const labels: string[] = []; // plain-text form of each token, for placeholders that land inside an attribute
  const replacements: { start: number; end: number; html: string; text: string }[] = [];
  /** Token numbers of note embeds that may be shown in place, with their HTML when shown. */
  const blocks = new Map<number, string>();
  const pendingBlocks: { start: number; html: string }[] = [];

  for (const l of extractLinks(body, masked)) {
    if (l.embed && l.target && /\.(png|jpe?g|gif|webp|avif|heic|svg)$/i.test(l.target)) {
      // ![[picture.png]]: an image stored in the vault, found by name (Preview loads it).
      const alt = l.alias ?? '';
      replacements.push({
        start: l.start,
        end: l.end,
        html: `<img class="note-img" data-vault-ref="${escapeHtml(l.target)}" data-embed="" alt="${escapeHtml(alt)}" />`,
        text: alt,
      });
      continue;
    }
    const label = l.alias ?? (l.heading && l.target ? `${l.target} › ${l.heading}` : l.target || l.heading || '');
    const path = l.target ? opts.resolve(l.target) : null;
    const cls = ['wikilink', path ? '' : 'unresolved', l.embed ? 'embed' : ''].filter(Boolean).join(' ');
    const attrs = [`class="${cls}"`, `href="#"`, `data-target="${escapeHtml(l.target)}"`];
    if (path) attrs.push(`data-path="${escapeHtml(path)}"`);
    if (l.heading) attrs.push(`data-heading="${escapeHtml(l.heading)}"`);
    replacements.push({ start: l.start, end: l.end, html: `<a ${attrs.join(' ')}>${escapeHtml(label)}</a>`, text: label });
    if (l.embed && path) {
      const block = embedHtml(path, l.heading || null, label || path, opts);
      if (block) pendingBlocks.push({ start: l.start, html: block });
    }
  }
  for (const t of extractTags(body, masked)) {
    replacements.push({
      start: t.start,
      end: t.end,
      html: `<a class="tag" href="#" data-tag="${escapeHtml(t.name.toLowerCase())}">#${escapeHtml(t.name)}</a>`,
      text: `#${t.name}`,
    });
  }
  replacements.sort((a, b) => a.start - b.start);

  let source = '';
  let pos = 0;
  for (const r of replacements) {
    if (r.start < pos) continue;
    const b = pendingBlocks.find((x) => x.start === r.start);
    if (b) blocks.set(tokens.length, b.html);
    source += body.slice(pos, r.start) + P_OPEN + tokens.length + P_CLOSE;
    tokens.push(r.html);
    labels.push(r.text);
    pos = r.end;
  }
  source += body.slice(pos);

  const html = micromark(source, { extensions: [gfm()], htmlExtensions: [gfmHtml()] });
  const placeholder = new RegExp(`${P_OPEN}(\\d+)${P_CLOSE}`, 'g');
  // A link or tag can end up inside an attribute (an image's alt text, a link title). There it becomes escaped
  // plain text: inserting the element would close the attribute early. micromark escapes < and > inside
  // attribute values, so <[^>]*> spans exactly one tag.
  return html
    // A note embed alone in its paragraph becomes the embedded note; anywhere else it stays a link.
    .replace(new RegExp(`<p>${P_OPEN}(\\d+)${P_CLOSE}</p>`, 'g'), (whole, i: string) => blocks.get(Number(i)) ?? whole)
    .replace(/<[^>]*>/g, (tag) => tag.replace(placeholder, (_, i: string) => escapeHtml(labels[Number(i)] ?? '')))
    .replace(placeholder, (_, i: string) => tokens[Number(i)] ?? '')
    .replace(/<img src="([^"]*)"/g, (tag, src: string) =>
      // An image path inside the vault (no scheme): Preview loads it from storage instead of the web.
      src && !/^[a-z][a-z0-9+.-]*:/i.test(src) && !src.startsWith('//') ? `<img class="note-img" data-vault-ref="${src}"` : tag,
    );
}

// ── Rewriting (used when renaming notes) ─────────────────────────────────────

/** Rewrites wikilink targets in note text. `map` returns a new target or null to keep the link. */
export function rewriteLinks(text: string, map: (link: WikiLink) => string | null): { text: string; changed: number } {
  const split = splitFrontmatter(text);
  const masked = ' '.repeat(split.bodyOffset) + maskCode(text).slice(split.bodyOffset);
  let out = '';
  let pos = 0;
  let changed = 0;
  const all = [...extractLinks(text, masked), ...extractRelations(text, split.bodyOffset)].sort((a, b) => a.start - b.start);
  for (const l of all) {
    const next = map(l);
    if (next === null || next === l.target) continue;
    const inner = next + (l.heading ? `#${l.heading}` : '') + (l.alias ? `|${l.alias}` : '');
    out += text.slice(pos, l.start) + `${l.embed ? '!' : ''}[[${inner}]]`;
    pos = l.end;
    changed++;
  }
  return { text: out + text.slice(pos), changed };
}

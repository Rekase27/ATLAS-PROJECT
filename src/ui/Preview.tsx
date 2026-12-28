import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useVaultImages } from './vaultImages';
import { noteSections, renderSection } from '../notes/markdown';
import type { LinkResolver } from '../notes/links';

interface Props {
  content: string;
  /** Note title shown in the header; a leading identical # heading is not repeated. */
  title: string;
  resolver: LinkResolver;
  onOpen: (path: string) => void;
  onCreate: (target: string) => void;
  onTag: (tag: string) => void;
  /** Loads an image stored in the vault (a path, or a ![[name]] embed) as a URL for <img>, or null if missing. */
  loadImage?: ((ref: string, embed: boolean) => Promise<string | null>) | undefined;
  /** This note's path: an embed of the note inside itself is not repeated. */
  path?: string | undefined;
  /** Another note's text, so ![[Note]] on a line of its own shows that note. */
  noteText?: ((path: string) => string | null) | undefined;
  /** Changes when any note changes, so embedded notes are shown as they are now. */
  version?: number | undefined;
}

function dropDuplicateTitle(html: string, title: string): string {
  const m = /^<h1>([^<]*)<\/h1>\n?/.exec(html);
  if (!m) return html;
  const text = m[1]!.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  return sameTitle(text, title) ? html.slice(m[0].length) : html;
}

/** Emoji and symbols in front of a title (as in “🧭 Agent Operating Guide”, common in notes copied from Notion). */
const LEADING_SYMBOLS = /^[\p{Extended_Pictographic}\p{Regional_Indicator}\u{1F3FB}-\u{1F3FF}\uFE0F\u200D\u20E3\s]+/u;

/** Whether a heading repeats the note title, ignoring case, spacing and leading emoji on either side. */
export function sameTitle(heading: string, title: string): boolean {
  const norm = (t: string) => t.replace(LEADING_SYMBOLS, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const h = norm(heading);
  return h !== '' && h === norm(title);
}

/** Characters rendered before the first paint: about two screens, so the top of the note shows at once. */
const FIRST_CHARS = 12000;
/** Time spent rendering per slice afterwards, so scrolling and taps stay responsive while the rest renders. */
const SLICE_MS = 12;

/** The last rendering, so switching from Edit back to Preview on an unchanged note is instant. */
let last: { content: string; resolver: LinkResolver; title: string; version: number | undefined; html: string[] } | null = null;

/**
 * Rendered Markdown. The HTML comes from renderSection, which escapes raw HTML and drops dangerous URLs;
 * links are handled by delegation (no inline handlers). A long note is rendered a section at a time: the
 * first sections at once, the rest in short slices, and sections off screen skip layout (content-visibility).
 */
export function Preview({ content, title, resolver, onOpen, onCreate, onTag, loadImage, path, noteText, version }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const load = useRef(loadImage);
  load.current = loadImage;
  const textOf = useRef(noteText);
  textOf.current = noteText;
  const hasEmbeds = !!noteText;
  // Only a note with embeds depends on other notes: others keep their rendering when something else changes.
  const dependsOn = hasEmbeds && content.includes('![[') ? version : undefined;
  const cached = last && last.content === content && last.resolver === resolver && last.title === title && last.version === dependsOn ? last.html : null;
  const sections = useMemo(() => (cached ? null : noteSections(content)), [cached, content]);
  const [html, setHtml] = useState<string[]>(() => cached ?? []);

  // Layout effect: the first sections are in place before the browser paints, so Preview never flashes empty.
  useLayoutEffect(() => {
    if (cached || !sections) {
      if (cached) setHtml(cached);
      return;
    }
    const resolve = (t: string) => resolver.resolve(t);
    const opts = { resolve, noteText: hasEmbeds ? (p: string) => textOf.current?.(p) ?? null : undefined, embedStack: path ? [path] : [] };
    const out: string[] = [];
    const renderOne = () => {
      const i = out.length;
      const h = renderSection(sections[i]!, opts);
      out.push(i === 0 ? dropDuplicateTitle(h, title) : h);
    };
    let chars = 0;
    while (out.length < sections.length && chars < FIRST_CHARS) {
      chars += sections[out.length]!.length;
      renderOne();
    }
    setHtml([...out]);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const step = () => {
      const until = performance.now() + SLICE_MS;
      while (out.length < sections.length && performance.now() < until) renderOne();
      setHtml([...out]);
      if (out.length < sections.length) timer = setTimeout(step, 0);
      else last = { content, resolver, title, version: dependsOn, html: out };
    };
    if (out.length < sections.length) timer = setTimeout(step, 0);
    else last = { content, resolver, title, version: dependsOn, html: out };
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [cached, sections, content, resolver, title, dependsOn, path, hasEmbeds]);

  // Images from the vault: the renderer leaves their path in data-vault-ref; fill in a URL once loaded.
  useVaultImages(box, loadImage ? (ref, embed) => load.current!(ref, embed) : undefined, [html]);

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    if (a.classList.contains('wikilink')) {
      e.preventDefault();
      const path = a.getAttribute('data-path');
      if (path) onOpen(path);
      else onCreate(a.getAttribute('data-target') ?? '');
    } else if (a.classList.contains('tag')) {
      e.preventDefault();
      onTag(a.getAttribute('data-tag') ?? '');
    } else if (a.getAttribute('href')?.match(/^https?:/)) {
      // External links open outside ATLAS, without giving the page access to ours.
      e.preventDefault();
      window.open(a.href, '_blank', 'noopener,noreferrer');
    }
  };
  const done = sections ? html.length >= sections.length : true;
  return (
    <div className="markdown" data-testid="preview" aria-busy={!done} onClick={onClick} ref={box}>
      {html.map((h, i) => (
        <div key={i} className="md-section" dangerouslySetInnerHTML={{ __html: h }} />
      ))}
    </div>
  );
}

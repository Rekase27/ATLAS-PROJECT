import { useMemo, type MouseEvent } from 'react';
import { renderNote } from '../notes/markdown';
import type { LinkResolver } from '../notes/links';

interface Props {
  content: string;
  /** Note title shown in the header; a leading identical # heading is not repeated. */
  title: string;
  resolver: LinkResolver;
  onOpen: (path: string) => void;
  onCreate: (target: string) => void;
  onTag: (tag: string) => void;
}

/**
 * Rendered Markdown. The HTML comes from renderNote, which escapes raw HTML and drops
 * dangerous URLs; links are handled by delegation (no inline handlers).
 */
function dropDuplicateTitle(html: string, title: string): string {
  const m = /^<h1>([^<]*)<\/h1>\n?/.exec(html);
  if (!m) return html;
  const text = m[1]!.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  return text.trim().toLowerCase() === title.trim().toLowerCase() ? html.slice(m[0].length) : html;
}

export function Preview({ content, title, resolver, onOpen, onCreate, onTag }: Props) {
  const html = useMemo(
    () => dropDuplicateTitle(renderNote(content, { resolve: (t) => resolver.resolve(t) }), title),
    [content, title, resolver],
  );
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
  return <div className="markdown" data-testid="preview" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
}

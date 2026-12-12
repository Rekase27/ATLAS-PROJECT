import type { Snippet as S } from '../search/text';

/** Renders a snippet as text nodes with a <mark> — never as HTML. */
export function Snippet({ snippet }: { snippet: S | null }) {
  if (!snippet) return null;
  return (
    <span className="snippet">
      {snippet.before}
      <mark>{snippet.match}</mark>
      {snippet.after}
    </span>
  );
}

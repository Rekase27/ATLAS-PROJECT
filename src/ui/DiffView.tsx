import type { DiffRow } from '../ai/diff';
import { plural } from './format';

const PREFIX = { removed: '−', added: '+', equal: ' ' } as const;

/**
 * Before/after comparison: removed lines marked "−", added lines "+", long unchanged stretches collapsed.
 * The marks are real text, so the meaning never depends on colour alone.
 */
export function DiffView({ rows }: { rows: DiffRow[] }) {
  return (
    <div className="diff" role="group" aria-label="Changes">
      {rows.map((r, i) =>
        r.kind === 'skip' ? (
          <div key={i} className="diff-skip">
            … {plural(r.count, 'unchanged line')}
          </div>
        ) : (
          <div key={i} className={`diff-line ${r.kind}`}>
            <span className="diff-mark">{PREFIX[r.kind]}</span> <span className="diff-text">{r.text || ' '}</span>
          </div>
        ),
      )}
    </div>
  );
}

import { CANVAS_EXT } from '../../vault/vault';

export const canvasName = (path: string) => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return name.endsWith(CANVAS_EXT) ? name.slice(0, -CANVAS_EXT.length) : name;
};

interface Props {
  canvases: string[];
  active: string | null;
  onOpen: (path: string) => void;
  onNew: () => void;
}

export function CanvasPanel({ canvases, active, onOpen, onNew }: Props) {
  return (
    <div className="panel">
      <button type="button" className="btn wide" onClick={onNew}>
        + New canvas
      </button>
      {canvases.length === 0 ? (
        <p className="muted small pad-x">No canvases yet. A canvas arranges notes and ideas visually; it never changes your notes.</p>
      ) : (
        <ul className="results" aria-label="Canvases">
          {canvases.map((c) => (
            <li key={c}>
              <button type="button" className={c === active ? 'result selected' : 'result'} onClick={() => onOpen(c)} aria-current={c === active ? 'page' : undefined}>
                <span className="result-title">{canvasName(c)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

import { PAGE_SIZE } from "./domain";

export function Pagination({
  offset,
  setOffset,
  more,
}: {
  offset: number;
  setOffset: (offset: number) => void;
  more: boolean;
}) {
  if (!offset && !more) return null;
  return (
    <div className="actions">
      <button
        className="secondary"
        disabled={!offset}
        onClick={() => setOffset(offset - PAGE_SIZE)}
      >
        Poprzednia
      </button>
      <span>Strona {offset / PAGE_SIZE + 1}</span>
      <button
        className="secondary"
        disabled={!more}
        onClick={() => setOffset(offset + PAGE_SIZE)}
      >
        Następna
      </button>
    </div>
  );
}

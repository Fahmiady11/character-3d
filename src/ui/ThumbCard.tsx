import type { MouseEventHandler } from 'react';

export interface ThumbCardProps {
  label: string;
  active?: boolean;
  url: string | null;
  pending?: boolean;
  onClick(): void;
  onMouseEnter?: MouseEventHandler;
  onMouseLeave?: MouseEventHandler;
  className?: string;
  title?: string;
  role?: string;
  ariaChecked?: boolean;
}

/** Option card: rendered thumbnail (shimmer while pending) with a small label under it. */
export function ThumbCard(p: ThumbCardProps) {
  return (
    <button
      type="button"
      className={`thumb-card${p.active ? ' active' : ''}${p.className ? ` ${p.className}` : ''}`}
      onClick={p.onClick} onMouseEnter={p.onMouseEnter} onMouseLeave={p.onMouseLeave}
      title={p.title ?? p.label} role={p.role} aria-checked={p.ariaChecked} aria-busy={p.pending || undefined}
    >
      <span className={`thumb-img${p.pending ? ' pending' : ''}`}>
        {p.url && <img src={p.url} alt="" draggable={false} />}
      </span>
      <span className="thumb-label">{p.label}</span>
    </button>
  );
}

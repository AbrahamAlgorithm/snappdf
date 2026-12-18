import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { Box, Stroke } from '@/lib/redactImage';
import { cn } from '@/lib/utils';

type Corner = 'nw' | 'ne' | 'sw' | 'se';
type Drag =
  | { kind: 'draw'; x: number; y: number }
  | { kind: 'brush' }
  | { kind: 'move'; id: string; x: number; y: number; from: Box }
  | { kind: 'resize'; id: string; corner: Corner; from: Box };

const clamp = (v: number, low = 0, high = 1) => Math.min(Math.max(v, low), high);
// the smallest box worth keeping, as a fraction of the picture
const MIN_W = 0.008;
const MIN_H = 0.004;

// a ring as big as the brush
const brushCursor = (size: number) => {
  const c = size / 2 + 2;
  const ring = `<svg xmlns='http://www.w3.org/2000/svg' width='${c * 2}' height='${c * 2}' fill='none'><circle cx='${c}' cy='${c}' r='${size / 2}' stroke='white' stroke-width='3'/><circle cx='${c}' cy='${c}' r='${size / 2}' stroke='black' stroke-width='1.5'/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(ring)}") ${c} ${c}, crosshair`;
};

// the space a stroke takes up
function strokeBox({ points, size }: Stroke, ratio: number): Box {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs) - size / 2;
  const y = Math.min(...ys) - (size / 2) * ratio;
  return { x, y, w: Math.max(...xs) + size / 2 - x, h: Math.max(...ys) + (size / 2) * ratio - y };
}

function RemoveButton({ above, onClick }: { above: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={onClick}
      className={cn(
        'pointer-events-auto absolute left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-ink px-3 py-1.5 text-[12.5px] font-medium text-canvas shadow-lg',
        above ? 'bottom-full mb-2' : 'top-full mt-2',
      )}
    >
      <X size={13} />
      Remove
    </button>
  );
}

// a page or picture to cover things on, with boxes or a brush. marks are laid over it by fractions, so they stay put at any size
export function CoverStage({
  ratio,
  maxWidth,
  boxes,
  strokes = [],
  selected,
  drawing,
  locked,
  brush,
  onBegin,
  onAdd,
  onStroke,
  onChange,
  onSelect,
  onRemove,
  children,
}: {
  ratio: number;
  maxWidth: number | string;
  boxes: (Box & { id: string })[];
  strokes?: (Stroke & { id: string })[];
  selected: string | null;
  drawing: boolean;
  // nothing can be drawn or moved
  locked?: boolean;
  // how thick the brush is on screen, boxes are drawn without it
  brush?: number;
  // a box is about to be moved or resized
  onBegin: () => void;
  onAdd: (box: Box) => void;
  onStroke?: (stroke: Stroke) => void;
  onChange: (id: string, box: Box) => void;
  onSelect: (id: string | null) => void;
  onRemove: (id: string) => void;
  children: ReactNode;
}) {
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const moved = useRef(false);
  const [draft, setDraft] = useState<Box | null>(null);
  const [line, setLine] = useState<Stroke | null>(null);
  // kept in refs too, a quick flick can end before the last move is drawn
  const lastDraft = useRef<Box | null>(null);
  const lastLine = useRef<Stroke | null>(null);
  const showDraft = (box: Box | null) => setDraft((lastDraft.current = box));
  const showLine = (stroke: Stroke | null) => setLine((lastLine.current = stroke));

  const at = (e: ReactPointerEvent) => {
    const r = area.current!.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };

  const startDraw = (e: ReactPointerEvent) => {
    if (locked || !drawing || e.button > 0 || !e.isPrimary) return;
    onSelect(null);
    area.current!.setPointerCapture(e.pointerId);
    const p = at(e);
    if (brush) {
      drag.current = { kind: 'brush' };
      showLine({ size: brush / area.current!.clientWidth, points: [p] });
    } else drag.current = { kind: 'draw', ...p };
  };

  const startEdit = (e: ReactPointerEvent, mark: Box & { id: string }, corner?: Corner) => {
    e.stopPropagation();
    if (e.button > 0 || !e.isPrimary) return;
    onSelect(mark.id);
    moved.current = false;
    area.current!.setPointerCapture(e.pointerId);
    const from = { x: mark.x, y: mark.y, w: mark.w, h: mark.h };
    drag.current = corner ? { kind: 'resize', id: mark.id, corner, from } : { kind: 'move', id: mark.id, ...at(e), from };
  };

  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d || !e.isPrimary) return;
    const p = at(e);
    if (d.kind === 'brush') {
      if (lastLine.current) showLine({ ...lastLine.current, points: [...lastLine.current.points, p] });
      return;
    }
    if (d.kind !== 'draw' && !moved.current) {
      moved.current = true;
      onBegin();
    }
    if (d.kind === 'draw') {
      showDraft({ x: Math.min(d.x, p.x), y: Math.min(d.y, p.y), w: Math.abs(p.x - d.x), h: Math.abs(p.y - d.y) });
    } else if (d.kind === 'move') {
      onChange(d.id, { ...d.from, x: clamp(d.from.x + p.x - d.x, 0, 1 - d.from.w), y: clamp(d.from.y + p.y - d.y, 0, 1 - d.from.h) });
    } else {
      // the corner opposite the one held stays where it is
      const { from } = d;
      const fixedX = d.corner.includes('w') ? from.x + from.w : from.x;
      const fixedY = d.corner.includes('n') ? from.y + from.h : from.y;
      onChange(d.id, { x: Math.min(fixedX, p.x), y: Math.min(fixedY, p.y), w: Math.max(MIN_W, Math.abs(p.x - fixedX)), h: Math.max(MIN_H, Math.abs(p.y - fixedY)) });
    }
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    const box = lastDraft.current;
    if (d?.kind === 'draw' && box && box.w >= MIN_W && box.h >= MIN_H) onAdd(box);
    if (d?.kind === 'brush' && lastLine.current) onStroke?.(lastLine.current);
    showDraft(null);
    showLine(null);
  };

  // the svg's own units, 1000 across
  const tall = 1000 / ratio;
  const path = ({ points }: Stroke) => points.map((p, i) => `${i ? 'L' : 'M'}${p.x * 1000} ${p.y * tall}`).join('') + (points.length === 1 ? 'h0' : '');
  const picked = strokes.find((s) => s.id === selected);
  const around = picked && strokeBox(picked, ratio);
  const drawable = drawing && !locked;
  return (
    <div
      ref={area}
      onPointerDown={startDraw}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      style={{ maxWidth, aspectRatio: ratio, touchAction: drawable ? 'none' : 'pan-y pinch-zoom', cursor: drawable ? (brush ? brushCursor(brush) : 'crosshair') : undefined }}
      className="relative mx-auto w-full select-none bg-paper shadow-[0_2px_14px_rgba(0,0,0,0.12)] ring-1 ring-black/5"
    >
      {children}

      {!locked && (strokes.length > 0 || line) && (
        <svg viewBox={`0 0 1000 ${tall}`} preserveAspectRatio="none" fill="none" strokeLinecap="round" strokeLinejoin="round" className="pointer-events-none absolute inset-0 size-full">
          {picked && <path d={path(picked)} stroke="#1a73e8" strokeWidth={picked.size * 1000 + 6} />}
          {strokes.map((s) => (
            <path
              key={s.id}
              d={path(s)}
              stroke="#000"
              strokeWidth={s.size * 1000}
              onPointerDown={(e) => {
                e.stopPropagation();
                onSelect(s.id);
              }}
              style={{ pointerEvents: brush ? 'none' : 'stroke', cursor: 'pointer' }}
            />
          ))}
          {line && <path d={path(line)} stroke="#000" strokeWidth={line.size * 1000} />}
        </svg>
      )}

      {!locked &&
        boxes.map((m) => {
          const on = m.id === selected;
          return (
            <div
              key={m.id}
              onPointerDown={(e) => startEdit(e, m)}
              style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%`, width: `${m.w * 100}%`, height: `${m.h * 100}%`, touchAction: 'none', pointerEvents: brush ? 'none' : undefined }}
              className={cn('absolute cursor-move bg-black', on && 'outline outline-2 outline-offset-0 outline-[#1a73e8]')}
            >
              {on &&
                (['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                  // a small dot to see, in a bigger area to grab
                  <span
                    key={corner}
                    onPointerDown={(e) => startEdit(e, m, corner)}
                    className={cn(
                      'absolute grid size-7 place-items-center',
                      corner.includes('n') ? '-top-3.5' : '-bottom-3.5',
                      corner.includes('w') ? '-left-3.5' : '-right-3.5',
                      corner === 'nw' || corner === 'se' ? 'cursor-nwse-resize' : 'cursor-nesw-resize',
                    )}
                  >
                    <span className="size-2.5 rounded-full border-2 border-[#1a73e8] bg-white" />
                  </span>
                ))}
              {on && <RemoveButton above={m.y > 0.08} onClick={() => onRemove(m.id)} />}
            </div>
          );
        })}

      {picked && around && !locked && (
        <div
          className="pointer-events-none absolute"
          style={{ left: `${around.x * 100}%`, top: `${around.y * 100}%`, width: `${around.w * 100}%`, height: `${around.h * 100}%` }}
        >
          <RemoveButton above={around.y > 0.08} onClick={() => onRemove(picked.id)} />
        </div>
      )}

      {draft && (
        <div
          style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%`, width: `${draft.w * 100}%`, height: `${draft.h * 100}%` }}
          className="pointer-events-none absolute bg-black/80 outline outline-2 outline-[#1a73e8]"
        />
      )}
    </div>
  );
}

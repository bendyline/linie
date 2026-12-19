import { type KeyboardEvent, type PointerEvent, type ReactNode, useRef, useState } from 'react';

const SMALLEST = 12;
const STEP = 2;

export interface SplitProps {
  /** Remembers the widths under this name. */
  name: string;
  /** How much of the width the first pane gets, in percent. */
  initial: number;
  children: [ReactNode, ReactNode];
}

/** Two panes next to each other, with a bar between them that can be moved. */
export function Split({ name, initial, children }: SplitProps) {
  const container = useRef<HTMLDivElement>(null);
  const key = `linie-split-${name}`;
  const [share, setShare] = useState(() => limit(Number(localStorage.getItem(key)) || initial));

  const change = (next: number) => {
    setShare(limit(next));
    localStorage.setItem(key, String(limit(next)));
  };
  const drag = (event: PointerEvent<HTMLElement>) => {
    const box = container.current?.getBoundingClientRect();
    if (!box || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    change((100 * (event.clientX - box.left)) / box.width);
  };
  const press = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -STEP, ArrowRight: STEP }[event.key];
    if (!step) return;
    event.preventDefault();
    change(share + step);
  };

  return (
    <div
      ref={container}
      className="linie-split"
      style={{ gridTemplateColumns: `minmax(0, ${share}fr) auto minmax(0, ${100 - share}fr)` }}
    >
      {children[0]}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize"
        aria-valuenow={Math.round(share)}
        aria-valuemin={SMALLEST}
        aria-valuemax={100 - SMALLEST}
        tabIndex={0}
        title="Drag to resize. Double-click to reset."
        onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
        onPointerMove={drag}
        onDoubleClick={() => change(initial)}
        onKeyDown={press}
      />
      {children[1]}
    </div>
  );
}

function limit(share: number): number {
  return Math.min(100 - SMALLEST, Math.max(SMALLEST, share));
}

import React, { useRef, useState } from 'react';

interface ResizeHandleProps {
  onDragDelta: (deltaX: number) => void;
  onReset: () => void;
  title?: string;
}

/**
 * Smooth 60fps pointer-capture vertical pane splitter.
 * Supports drag resizing + double-click to reset default pane width.
 */
export const ResizeHandle: React.FC<ResizeHandleProps> = ({
  onDragDelta,
  onReset,
  title = '左右拖动调整栏宽，双击恢复默认',
}) => {
  const [dragging, setDragging] = useState(false);
  const lastXRef = useRef<number>(0);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    lastXRef.current = e.clientX;
    setDragging(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const dx = e.clientX - lastXRef.current;
    if (dx !== 0) {
      lastXRef.current = e.clientX;
      onDragDelta(dx);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(false);
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      title={title}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onDoubleClick={onReset}
      className="group relative w-[6px] -mx-[3px] z-20 shrink-0 cursor-col-resize flex items-center justify-center touch-none select-none"
    >
      <div
        className="h-full transition-all duration-150"
        style={{
          width: dragging ? '2px' : '1px',
          backgroundColor: dragging ? 'var(--accent)' : 'var(--border)',
        }}
      />
      <div
        className="absolute w-[4px] h-10 rounded-full opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none"
        style={{
          backgroundColor: dragging ? 'var(--accent)' : 'var(--border-strong)',
          opacity: dragging ? 1 : undefined,
        }}
      />
    </div>
  );
};

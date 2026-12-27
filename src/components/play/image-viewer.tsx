import { PointerEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FaMinus, FaPlus, FaXmark } from "react-icons/fa6";
import { bounded, FITTED, Point, View, zoomed } from "src/lib/play/pan-zoom";

const CENTRE: Point = { x: 0, y: 0 };

// Full screen, with drag to pan and wheel, pinch, double-click or buttons to
// zoom.
export default function ImageViewer({
  url,
  close,
}: {
  url: string;
  close: () => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>(FITTED);
  const pointers = useRef(new Map<number, Point>());

  const half = (): Point => {
    const box = frame.current?.getBoundingClientRect();
    return { x: (box?.width ?? 0) / 2, y: (box?.height ?? 0) / 2 };
  };
  const fromCentre = (e: { clientX: number; clientY: number }): Point => {
    const box = frame.current!.getBoundingClientRect();
    return {
      x: e.clientX - box.left - box.width / 2,
      y: e.clientY - box.top - box.height / 2,
    };
  };
  const zoom = (factor: number, at = CENTRE) =>
    setView((current) => zoomed(current, factor, at, half()));

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "+" || e.key === "=") zoom(1.4);
      else if (e.key === "-") zoom(1 / 1.4);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [close]);

  // React's own wheel listener is passive and can't stop the page scrolling.
  useEffect(() => {
    const element = frame.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoom(Math.exp(-e.deltaY / 400), fromCentre(e));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  const onPointerMove = (e: PointerEvent) => {
    const held = pointers.current;
    const was = held.get(e.pointerId);
    if (!was) return;
    const now = fromCentre(e);
    const other = [...held].find(([id]) => id !== e.pointerId)?.[1];
    held.set(e.pointerId, now);
    if (!other) {
      setView((current) =>
        bounded(
          {
            ...current,
            x: current.x + now.x - was.x,
            y: current.y + now.y - was.y,
          },
          half(),
        ),
      );
      return;
    }
    const gap = (p: Point) => Math.hypot(p.x - other.x, p.y - other.y);
    if (gap(was) > 0)
      zoom(gap(now) / gap(was), {
        x: (now.x + other.x) / 2,
        y: (now.y + other.y) / 2,
      });
  };
  const release = (e: PointerEvent) => pointers.current.delete(e.pointerId);

  return createPortal(
    <div
      className="image-viewer"
      role="dialog"
      aria-modal="true"
      aria-label="Shared image"
    >
      <div
        ref={frame}
        className="image-viewer-frame"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          pointers.current.set(e.pointerId, fromCentre(e));
        }}
        onPointerMove={onPointerMove}
        onPointerUp={release}
        onPointerCancel={release}
        onDoubleClick={(e) =>
          view.scale > 1 ? setView(FITTED) : zoom(2.5, fromCentre(e))
        }
      >
        <img
          src={url}
          alt="Shared by the DM"
          draggable={false}
          style={{
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
          }}
        />
      </div>
      <div className="image-viewer-controls">
        <button
          type="button"
          className="icon-btn"
          aria-label="Zoom out"
          disabled={view.scale <= 1}
          onClick={() => zoom(1 / 1.4)}
        >
          <FaMinus />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Zoom in"
          onClick={() => zoom(1.4)}
        >
          <FaPlus />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Close the image"
          autoFocus
          onClick={close}
        >
          <FaXmark />
        </button>
      </div>
    </div>,
    document.body,
  );
}

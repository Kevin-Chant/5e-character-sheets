// Where a viewed image sits: an offset from centre, and a scale.
export interface View {
  x: number;
  y: number;
  scale: number;
}

export interface Point {
  x: number;
  y: number;
}

export const FITTED: View = { x: 0, y: 0, scale: 1 };
export const MAX_ZOOM = 8;

const clamp = (value: number, limit: number) =>
  Math.max(-limit, Math.min(limit, value));

// Keeps the image from being dragged out of reach. `half` is half the frame.
export function bounded(view: View, half: Point): View {
  const reach = view.scale - 1;
  return {
    scale: view.scale,
    x: clamp(view.x, half.x * reach),
    y: clamp(view.y, half.y * reach),
  };
}

// Scales about `at` (measured from the frame's centre), so what's under the
// cursor or between two fingers stays there.
export function zoomed(
  view: View,
  factor: number,
  at: Point,
  half: Point,
): View {
  const scale = Math.max(1, Math.min(MAX_ZOOM, view.scale * factor));
  const ratio = scale / view.scale;
  return bounded(
    {
      scale,
      x: at.x - (at.x - view.x) * ratio,
      y: at.y - (at.y - view.y) * ratio,
    },
    half,
  );
}

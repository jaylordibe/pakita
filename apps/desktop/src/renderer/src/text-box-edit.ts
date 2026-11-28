import { apiConstraints } from '../../shared/api/constraints';
import type { ThemeTextBox } from '../../shared/theme-look';

// Moving and resizing a theme's text box in the editor: whole percentages of
// the screen, inside the limits the API publishes, and always on the screen.

const limits = apiConstraints.ThemeTextBoxDto;
const MAX_LEFT = limits.left.maximum ?? 90;
const MAX_TOP = limits.top.maximum ?? 90;
const MIN_WIDTH = limits.width.minimum ?? 10;
const MIN_HEIGHT = limits.height.minimum ?? 10;

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(Math.round(value), min), max);

/** Which edges a resize moves; a corner moves two. */
export interface Edges {
  readonly horizontal?: 'left' | 'right';
  readonly vertical?: 'top' | 'bottom';
}

/** The box moved by a distance in percent; its size never changes. */
export function moveBox(
  box: ThemeTextBox,
  byLeft: number,
  byTop: number,
): ThemeTextBox {
  return {
    ...box,
    left: clamp(box.left + byLeft, 0, Math.min(MAX_LEFT, 100 - box.width)),
    top: clamp(box.top + byTop, 0, Math.min(MAX_TOP, 100 - box.height)),
  };
}

/** The box with the given edges moved by a distance in percent. */
export function resizeBox(
  box: ThemeTextBox,
  edges: Edges,
  byLeft: number,
  byTop: number,
): ThemeTextBox {
  let { left, top, width, height } = box;
  if (edges.horizontal === 'right') {
    width = clamp(width + byLeft, MIN_WIDTH, 100 - left);
  } else if (edges.horizontal === 'left') {
    const right = left + width;
    left = clamp(
      left + byLeft,
      Math.max(0, right - 100),
      Math.min(MAX_LEFT, right - MIN_WIDTH),
    );
    width = right - left;
  }
  if (edges.vertical === 'bottom') {
    height = clamp(height + byTop, MIN_HEIGHT, 100 - top);
  } else if (edges.vertical === 'top') {
    const bottom = top + height;
    top = clamp(
      top + byTop,
      Math.max(0, bottom - 100),
      Math.min(MAX_TOP, bottom - MIN_HEIGHT),
    );
    height = bottom - top;
  }
  return { ...box, left, top, width, height };
}

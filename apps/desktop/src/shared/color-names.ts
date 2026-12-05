// A readable name for a color the operator picked, for naming a color
// background until they type a name of their own: the nearest of a short list
// of everyday names. A hex code is exact but means nothing on a list of
// backgrounds; "Navy" does.
const NAMED_COLORS: ReadonlyArray<readonly [name: string, hex: string]> = [
  ['Black', '#000000'],
  ['Charcoal', '#36454f'],
  ['Gray', '#808080'],
  ['Silver', '#c0c0c0'],
  ['White', '#ffffff'],
  ['Ivory', '#fffff0'],
  ['Beige', '#f5f5dc'],
  ['Tan', '#d2b48c'],
  ['Brown', '#8b4513'],
  ['Maroon', '#800000'],
  ['Dark Red', '#8b0000'],
  ['Red', '#e32636'],
  ['Crimson', '#dc143c'],
  ['Coral', '#ff7f50'],
  ['Orange', '#ff8c00'],
  ['Gold', '#ffd700'],
  ['Yellow', '#ffef00'],
  ['Olive', '#808000'],
  ['Lime', '#7fff00'],
  ['Green', '#228b22'],
  ['Dark Green', '#013220'],
  ['Teal', '#008080'],
  ['Turquoise', '#40e0d0'],
  ['Sky Blue', '#87ceeb'],
  ['Blue', '#1f51ff'],
  ['Royal Blue', '#4169e1'],
  ['Navy', '#000080'],
  ['Midnight Blue', '#191970'],
  ['Indigo', '#4b0082'],
  ['Purple', '#800080'],
  ['Violet', '#8f00ff'],
  ['Lavender', '#b57edc'],
  ['Magenta', '#ff00ff'],
  ['Pink', '#ffc0cb'],
  ['Rose', '#ff007f'],
];

function rgbOf(hex: string): readonly [number, number, number] | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const value = Number.parseInt(match[1]!, 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

// The "redmean" weighting: a cheap distance that follows what the eye sees
// far better than plain RGB distance does.
function distance(
  [red1, green1, blue1]: readonly [number, number, number],
  [red2, green2, blue2]: readonly [number, number, number],
): number {
  const redMean = (red1 + red2) / 2;
  const red = red1 - red2;
  const green = green1 - green2;
  const blue = blue1 - blue2;
  return (
    (2 + redMean / 256) * red * red +
    4 * green * green +
    (2 + (255 - redMean) / 256) * blue * blue
  );
}

/** The everyday name nearest to `hex` (`#rrggbb`), or null when not a color. */
export function nearestColorName(hex: string): string | null {
  const rgb = rgbOf(hex);
  if (!rgb) return null;
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const [name, named] of NAMED_COLORS) {
    const candidate = distance(rgb, rgbOf(named)!);
    if (candidate < bestDistance) {
      best = name;
      bestDistance = candidate;
    }
  }
  return best;
}

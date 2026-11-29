// How slide text looks (in default styles and slide styles) and the
// gradients a background can be. The names keep the `Theme` prefix they were
// published with. The desktop app bundles every font and draws every
// gradient itself, so presenting needs no network; a new value here needs
// the desktop to support it (it maps each value exhaustively). No migration:
// the columns are plain text.

export enum ThemeBackground {
  /** A solid colour: the background's `color`. */
  SOLID = 'solid',
  DUSK = 'dusk',
  DAWN = 'dawn',
  OCEAN = 'ocean',
  FOREST = 'forest',
  SLATE = 'slate',
}

export enum ThemeFont {
  SANS = 'sans',
  SERIF = 'serif',
  ROUNDED = 'rounded',
  CONDENSED = 'condensed',
}

export enum ThemeTextAlign {
  CENTER = 'center',
  LEFT = 'left',
}

/** Where the text sits inside its text box. */
export enum ThemeTextVerticalAlign {
  TOP = 'top',
  MIDDLE = 'middle',
  BOTTOM = 'bottom',
}

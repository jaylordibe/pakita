import type { components } from './api/openapi';

type Theme = components['schemas']['ThemeResponseDto'];
export type ThemeBackground = Theme['background'];
export type ThemeFont = Theme['font'];
export type ThemeTextBox = Theme['textBox'];

/**
 * What the projector needs to draw a theme. Resolved once when a
 * presentation starts and held with its slides, so a theme edited or
 * deleted during a service never changes what is on screen.
 */
export interface ThemeLook {
  readonly background: ThemeBackground;
  readonly backgroundColor: string;
  readonly textColor: string;
  readonly font: ThemeFont;
  /** Percent of the standard text size. */
  readonly textScale: number;
  readonly textAlign: Theme['textAlign'];
  /** Where the text is fitted on the screen, in percent of the screen. */
  readonly textBox: ThemeTextBox;
  /**
   * The theme's background on this laptop (`pakita-media://…`), drawn under
   * the text over `background`: a looping video or a still image, at most
   * one set. Null when the theme has none, or the laptop did not hold it yet
   * when the look was resolved — `background` then shows alone.
   */
  readonly backgroundVideoUrl: string | null;
  readonly backgroundImageUrl: string | null;
}

/** A theme's background media as this laptop holds it. */
export interface LocalBackground {
  readonly kind: 'video' | 'image';
  readonly url: string;
}

/**
 * The whole screen less a 5% margin, text in the middle: the box of the
 * built-in look, and of a stored theme that has none.
 */
export const FULL_SCREEN_TEXT_BOX: ThemeTextBox = Object.freeze({
  left: 5,
  top: 5,
  width: 90,
  height: 90,
  verticalAlign: 'middle',
});

/** White text on black: used when the workspace has no default theme. */
export const DEFAULT_THEME_LOOK: ThemeLook = Object.freeze({
  background: 'solid',
  backgroundColor: '#000000',
  textColor: '#ffffff',
  font: 'sans',
  textScale: 100,
  textAlign: 'center',
  textBox: FULL_SCREEN_TEXT_BOX,
  backgroundVideoUrl: null,
  backgroundImageUrl: null,
});

// Every value the API allows, mapped exhaustively: a value added to the API
// fails `pnpm typecheck` here until it is drawn.
const GRADIENTS: Record<Exclude<ThemeBackground, 'solid'>, string> = {
  dusk: 'linear-gradient(160deg, #2b1a4a 0%, #6b2d5c 55%, #c0563f 100%)',
  dawn: 'linear-gradient(160deg, #f6d6a8 0%, #e89a7a 50%, #9b5e8a 100%)',
  ocean: 'linear-gradient(160deg, #06243f 0%, #0d4a6b 55%, #1b7a8c 100%)',
  forest: 'linear-gradient(160deg, #0f2417 0%, #1f4a2c 55%, #4f7a3a 100%)',
  slate: 'linear-gradient(160deg, #1b1f27 0%, #2e3542 55%, #4a5568 100%)',
};

const FONT_STACKS: Record<ThemeFont, string> = {
  sans: "'Inter', system-ui, sans-serif",
  serif: "'Merriweather', Georgia, serif",
  rounded: "'Nunito', system-ui, sans-serif",
  condensed: "'Oswald', 'Arial Narrow', sans-serif",
};

export const BACKGROUND_LABELS: Record<ThemeBackground, string> = {
  solid: 'Solid colour',
  dusk: 'Dusk',
  dawn: 'Dawn',
  ocean: 'Ocean',
  forest: 'Forest',
  slate: 'Slate',
};

export const FONT_LABELS: Record<ThemeFont, string> = {
  sans: 'Sans (Inter)',
  serif: 'Serif (Merriweather)',
  rounded: 'Rounded (Nunito)',
  condensed: 'Condensed (Oswald)',
};

export function lookOf(
  theme: Theme,
  local: LocalBackground | null = null,
): ThemeLook {
  return Object.freeze({
    backgroundVideoUrl: local?.kind === 'video' ? local.url : null,
    backgroundImageUrl: local?.kind === 'image' ? local.url : null,
    background: theme.background,
    backgroundColor: theme.backgroundColor,
    textColor: theme.textColor,
    font: theme.font,
    textScale: theme.textScale,
    textAlign: theme.textAlign,
    textBox: Object.freeze({ ...theme.textBox }),
  });
}

/** The CSS a stage (projector or preview) applies to draw a theme. */
export function stageStyle(look: ThemeLook): {
  readonly background: string;
  readonly color: string;
  readonly fontFamily: string;
  readonly textAlign: ThemeLook['textAlign'];
} {
  return {
    background:
      look.background === 'solid'
        ? look.backgroundColor
        : GRADIENTS[look.background],
    color: look.textColor,
    fontFamily: FONT_STACKS[look.font],
    textAlign: look.textAlign,
  };
}

const VERTICAL_PLACEMENT: Record<
  ThemeTextBox['verticalAlign'],
  'start' | 'center' | 'end'
> = {
  top: 'start',
  middle: 'center',
  bottom: 'end',
};

/**
 * Where a stage (projector or preview) puts the box its text is fitted into,
 * as a share of the stage, and where the text sits inside it (`align-self`).
 */
export function textBoxStyle(look: ThemeLook): {
  readonly left: string;
  readonly top: string;
  readonly width: string;
  readonly height: string;
  readonly textPlacement: 'start' | 'center' | 'end';
} {
  const box = look.textBox;
  return {
    left: `${box.left}%`,
    top: `${box.top}%`,
    width: `${box.width}%`,
    height: `${box.height}%`,
    textPlacement: VERTICAL_PLACEMENT[box.verticalAlign],
  };
}

/**
 * The still frame of a local background video, which the operator window
 * draws once per laptop (`<sha256>.webp` beside `<sha256>.mp4|webm`). Previews
 * show it instead of playing the video; it may not exist yet.
 */
export function posterUrlOf(videoUrl: string | null): string | null {
  return videoUrl?.replace(/\.(mp4|webm)$/, '.webp') ?? null;
}

/** What a preview shows under the text: the image, or the video's frame. */
export function stillOf(look: ThemeLook): string | null {
  return look.backgroundImageUrl ?? posterUrlOf(look.backgroundVideoUrl);
}

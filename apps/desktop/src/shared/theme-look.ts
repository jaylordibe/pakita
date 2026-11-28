import type { components } from './api/openapi';

type Theme = components['schemas']['ThemeResponseDto'];
type Background = components['schemas']['BackgroundResponseDto'];
export type ThemeBackground = Theme['background'];
export type Gradient = Exclude<ThemeBackground, 'solid'>;
export type BackgroundKind = Background['kind'];
export type ThemeFont = Theme['font'];
export type ThemeTextBox = Theme['textBox'];

/**
 * How a theme draws slide text. Resolved once when a presentation starts and
 * held with its slides, so a theme edited or deleted during a service never
 * changes what is on screen. What is drawn under the text is a
 * `BackgroundLook`, a layer of its own.
 */
export interface ThemeLook {
  readonly textColor: string;
  readonly font: ThemeFont;
  /** Percent of the standard text size. */
  readonly textScale: number;
  readonly textAlign: Theme['textAlign'];
  /** Where the text is fitted on the screen, in percent of the screen. */
  readonly textBox: ThemeTextBox;
}

/**
 * What is drawn under the slide text: a saved background as this laptop can
 * show it. An image or video is drawn over `color` from its local file
 * (`pakita-media://…`); until the laptop holds the file the URL is null and
 * the colour shows alone.
 */
export interface BackgroundLook {
  readonly kind: BackgroundKind;
  readonly color: string;
  readonly gradient: Gradient | null;
  readonly videoUrl: string | null;
  readonly imageUrl: string | null;
}

/** A background's image or video as this laptop holds it. */
export interface LocalMedia {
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

/** White text: used when the workspace has no default theme. */
export const DEFAULT_THEME_LOOK: ThemeLook = Object.freeze({
  textColor: '#ffffff',
  font: 'sans',
  textScale: 100,
  textAlign: 'center',
  textBox: FULL_SCREEN_TEXT_BOX,
});

/** Black: no background chosen, or cleared. */
export const BLACK_BACKGROUND: BackgroundLook = Object.freeze({
  kind: 'solid',
  color: '#000000',
  gradient: null,
  videoUrl: null,
  imageUrl: null,
});

// Every value the API allows, mapped exhaustively: a value added to the API
// fails `pnpm typecheck` here until it is drawn.
const GRADIENTS: Record<Gradient, string> = {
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

export const GRADIENT_LABELS: Record<Gradient, string> = {
  dusk: 'Dusk',
  dawn: 'Dawn',
  ocean: 'Ocean',
  forest: 'Forest',
  slate: 'Slate',
};

export const BACKGROUND_KIND_LABELS: Record<BackgroundKind, string> = {
  solid: 'Colour',
  gradient: 'Gradient',
  image: 'Image',
  video: 'Video',
};

export const FONT_LABELS: Record<ThemeFont, string> = {
  sans: 'Sans (Inter)',
  serif: 'Serif (Merriweather)',
  rounded: 'Rounded (Nunito)',
  condensed: 'Condensed (Oswald)',
};

export function lookOf(theme: Theme): ThemeLook {
  return Object.freeze({
    textColor: theme.textColor,
    font: theme.font,
    textScale: theme.textScale,
    textAlign: theme.textAlign,
    textBox: Object.freeze({ ...theme.textBox }),
  });
}

/**
 * A saved background as this laptop can draw it: `local` is its image or
 * video file once held (and of the background's kind), else the colour.
 */
export function backgroundLookOf(
  background: Background,
  local: LocalMedia | null = null,
): BackgroundLook {
  const held = local?.kind === background.kind ? local : null;
  return Object.freeze({
    kind: background.kind,
    color: background.color,
    gradient:
      background.kind === 'gradient' &&
      background.gradient &&
      background.gradient !== 'solid'
        ? background.gradient
        : null,
    videoUrl: held?.kind === 'video' ? held.url : null,
    imageUrl: held?.kind === 'image' ? held.url : null,
  });
}

/** The CSS a stage (projector or preview) applies to draw a theme's text. */
export function textStyle(look: ThemeLook): {
  readonly color: string;
  readonly fontFamily: string;
  readonly textAlign: ThemeLook['textAlign'];
} {
  return {
    color: look.textColor,
    fontFamily: FONT_STACKS[look.font],
    textAlign: look.textAlign,
  };
}

/**
 * The CSS background of a stage: a gradient, or the colour (under an image
 * or a video, which the stage draws as layers of their own).
 */
export function backgroundStyle(background: BackgroundLook): string {
  return background.gradient
    ? GRADIENTS[background.gradient]
    : background.color;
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
export function stillOf(background: BackgroundLook): string | null {
  return background.imageUrl ?? posterUrlOf(background.videoUrl);
}

/**
 * A small swatch of a background (lists, the live strip): its image or
 * video's still frame, else its gradient or colour. The image is only set
 * when there is one, so it never clears the gradient.
 */
export function swatchStyle(
  background: BackgroundLook,
): Record<string, string> {
  const still = stillOf(background);
  return still
    ? {
        background: backgroundStyle(background),
        backgroundImage: `url(${still})`,
      }
    : { background: backgroundStyle(background) };
}

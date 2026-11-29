import type { LiveSource, LiveState, Slide } from '../../shared/ipc-contract';
import {
  BLACK_BACKGROUND,
  type ChosenBackground,
  DEFAULT_THEME_LOOK,
  type ThemeLook,
} from '../../shared/theme-look';

type ProjectorStatus = LiveState['projector'];

/**
 * What is being presented: a deck of slides fixed when the presentation
 * starts, the current slide, blackout, whether the text is hidden, and the
 * background layer under the text.
 *
 * The deck — each slide with its look and background resolved from its
 * default style and its own style — is a copy taken from the local database
 * once, at `start`. Nothing else — synchronisation included — can replace
 * it: changed content reaches the screen only when the operator starts that
 * song again. The one change made while live is the operator's own:
 * `setBackground`, a background chosen (or cleared) in the live column,
 * stays under the text until it is changed or the presentation stops, across
 * slides and across another `start`, over every slide's own. Until one is
 * chosen, each slide shows the background it carries.
 *
 * Navigation is clamped, so a key held down at either end of the deck is
 * harmless.
 */
export class LiveSession {
  private title: string | null = null;
  private source: LiveSource | null = null;
  private slides: readonly Slide[] = [];
  private index = 0;
  private isBlackout = false;
  private isTextHidden = false;
  private look: ThemeLook = DEFAULT_THEME_LOOK;
  private background: ChosenBackground = {
    look: BLACK_BACKGROUND,
    backgroundId: null,
  };
  private isBackgroundChosenLive = false;

  /**
   * `look` and `defaultBackground`: what a slide that carries none is drawn
   * with (a deck's slides carry their own; see `AppController`), unless the
   * operator has chosen a background live.
   * `source`: what it was started from, for the operator's views.
   */
  start(
    source: LiveSource,
    title: string,
    slides: readonly Slide[],
    look: ThemeLook,
    defaultBackground: ChosenBackground,
  ): void {
    this.title = title;
    this.source = Object.freeze({ ...source });
    this.look = Object.freeze({ ...look });
    this.slides = Object.freeze(
      slides.map((slide) => Object.freeze({ ...slide })),
    );
    this.index = 0;
    this.isBlackout = false;
    this.isTextHidden = false;
    if (!this.isBackgroundChosenLive) {
      this.background = Object.freeze({ ...defaultBackground });
    }
  }

  /**
   * Moving to another slide shows its text again; at either end nothing
   * changes.
   */
  next(): void {
    this.move(this.index + 1);
  }

  previous(): void {
    this.move(this.index - 1);
  }

  /** Choosing a slide shows it, even the one already live with its text hidden. */
  goTo(index: number): void {
    if (this.slides.length === 0) return;
    this.index = this.clamp(index);
    this.isTextHidden = false;
  }

  /**
   * Takes the text off the screen and leaves the background (a video plays
   * on), unlike blackout. Only while live; showing a slide brings it back.
   */
  toggleTextHidden(): void {
    if (this.title === null) return;
    this.isTextHidden = !this.isTextHidden;
  }

  private move(index: number): void {
    if (this.slides.length === 0) return;
    const target = this.clamp(index);
    if (target === this.index) return;
    this.index = target;
    this.isTextHidden = false;
  }

  private clamp(index: number): number {
    return Math.min(Math.max(index, 0), this.slides.length - 1);
  }

  /**
   * Draws another background under the text (black for a null id), the text
   * untouched. Only while presenting; it stays until changed or stopped.
   */
  setBackground(background: ChosenBackground): void {
    if (this.title === null) return;
    this.background = Object.freeze({ ...background });
    this.isBackgroundChosenLive = true;
  }

  toggleBlackout(): void {
    if (this.title === null) return;
    this.isBlackout = !this.isBlackout;
  }

  stop(): void {
    this.title = null;
    this.source = null;
    this.slides = [];
    this.index = 0;
    this.isBlackout = false;
    this.isTextHidden = false;
    this.look = DEFAULT_THEME_LOOK;
    this.background = { look: BLACK_BACKGROUND, backgroundId: null };
    this.isBackgroundChosenLive = false;
  }

  get isLive(): boolean {
    return this.title !== null;
  }

  snapshot(projector: ProjectorStatus): LiveState {
    const background =
      (!this.isBackgroundChosenLive && this.slides[this.index]?.background) ||
      this.background;
    return {
      isLive: this.isLive,
      source: this.source,
      title: this.title,
      slides: this.slides,
      index: this.index,
      isBlackout: this.isBlackout,
      isTextHidden: this.isTextHidden,
      look: this.look,
      background: background.look,
      backgroundId: background.backgroundId,
      projector: this.isLive ? projector : 'off',
    };
  }
}

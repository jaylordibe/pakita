import type {
  LiveSource,
  LiveState,
  Slide,
  Song,
} from '../../shared/ipc-contract';
import {
  BLACK_BACKGROUND,
  type ChosenBackground,
  DEFAULT_THEME_LOOK,
  type ThemeLook,
} from '../../shared/theme-look';
import { withEditedSong } from './edited-song';

type ProjectorStatus = LiveState['projector'];

/**
 * What is being presented: a deck of slides copied when the presentation
 * starts, the current slide, blackout, whether the text is hidden, and the
 * background layer under the text.
 *
 * The deck — each slide with its look resolved from its song's style (or the
 * Bible's) and its own — is a copy taken from the local database once, at `start`.
 * Synchronisation can never replace it: changed content reaches the screen
 * only when the operator starts that song again, or saves their own edit of
 * it on this laptop (`showEdit`).
 *
 * The background is the operator's alone: `setBackground`, chosen (or
 * cleared to black) in the live column, stays under the text across slides,
 * across another `start` and across `stop`, until it is changed or the app
 * closes. It is saved nowhere, and black until one is chosen.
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
  /** The background is another church's: it goes at the next Stop or start. */
  private isBackgroundForgotten = false;

  /**
   * `look`: what a slide that carries none is drawn with (a deck's slides
   * carry their own; see `AppController`).
   * `source`: what it was started from, for the operator's views.
   */
  start(
    source: LiveSource,
    title: string,
    slides: readonly Slide[],
    look: ThemeLook = DEFAULT_THEME_LOOK,
  ): void {
    this.resetForgottenBackground();
    this.setDeck(source, title, slides);
    this.look = Object.freeze({ ...look });
    this.index = 0;
    this.isBlackout = false;
    this.isTextHidden = false;
  }

  /**
   * The operator saved an edit of a song: where it is in the deck, its slides
   * are replaced, and everything else (the slide on screen, blackout, hidden
   * text, the background) stays as it is.
   */
  showEdit(
    song: Song,
    style: (slides: readonly Slide[]) => readonly Slide[],
  ): void {
    const { title, source, slides, index } = this;
    if (title === null || source === null) return;
    const edited = withEditedSong(
      { source, title, slides, index },
      song,
      style,
    );
    if (!edited) return;
    this.setDeck(edited.source, edited.title, edited.slides);
    this.index = edited.index;
  }

  private setDeck(
    source: LiveSource,
    title: string,
    slides: readonly Slide[],
  ): void {
    this.title = title;
    this.source = Object.freeze({ ...source });
    this.slides = Object.freeze(
      slides.map((slide) => Object.freeze({ ...slide })),
    );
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
   * untouched. Only while presenting; it stays, Stop included, until changed.
   */
  setBackground(background: ChosenBackground): void {
    if (this.title === null) return;
    this.background = Object.freeze({ ...background });
    this.isBackgroundForgotten = false;
  }

  /**
   * Another church or account was opened: the chosen background was the
   * previous one's. What is on screen is never changed by it; the background
   * goes when that presentation ends or another starts.
   */
  forgetBackground(): void {
    this.isBackgroundForgotten = true;
    if (!this.isLive) this.resetForgottenBackground();
  }

  private resetForgottenBackground(): void {
    if (!this.isBackgroundForgotten) return;
    this.background = { look: BLACK_BACKGROUND, backgroundId: null };
    this.isBackgroundForgotten = false;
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
    this.resetForgottenBackground();
  }

  get isLive(): boolean {
    return this.title !== null;
  }

  snapshot(projector: ProjectorStatus): LiveState {
    return {
      isLive: this.isLive,
      source: this.source,
      title: this.title,
      slides: this.slides,
      index: this.index,
      isBlackout: this.isBlackout,
      isTextHidden: this.isTextHidden,
      look: this.look,
      background: this.background.look,
      backgroundId: this.background.backgroundId,
      projector: this.isLive ? projector : 'off',
    };
  }
}

import { describe, expect, it } from 'vitest';

import { BLACK_BACKGROUND, DEFAULT_THEME_LOOK } from '../../shared/theme-look';
import { lookOfSlide } from '../../shared/slides';
import { LiveSession } from './live-session';

const look = { ...DEFAULT_THEME_LOOK, font: 'serif' as const };
const BLACK = { look: BLACK_BACKGROUND, backgroundId: null };
const SOURCE = { kind: 'passage' } as const;

const slide = (
  sectionLabel: string,
  text: string,
  isSectionStart: boolean,
) => ({
  sectionLabel,
  text,
  isSectionStart,
  isItemStart: text === 'One',
});
const slides = [
  slide('Verse 1', 'One', true),
  slide('Verse 1', 'Two', false),
  slide('Chorus', 'Three', true),
];

describe('LiveSession', () => {
  it('starts on the first slide, not blacked out', () => {
    const session = new LiveSession();
    session.start(SOURCE, 'Song', slides, look, BLACK);
    expect(session.snapshot('showing')).toMatchObject({
      isLive: true,
      source: SOURCE,
      title: 'Song',
      index: 0,
      isBlackout: false,
      isTextHidden: false,
      look,
      projector: 'showing',
    });
  });

  it('clamps navigation at both ends', () => {
    const session = new LiveSession();
    session.start(SOURCE, 'Song', slides, look, BLACK);
    session.previous();
    expect(session.snapshot('showing').index).toBe(0);
    session.next();
    session.next();
    session.next();
    expect(session.snapshot('showing').index).toBe(2);
    session.goTo(-5);
    expect(session.snapshot('showing').index).toBe(0);
    session.goTo(99);
    expect(session.snapshot('showing').index).toBe(2);
  });

  it('keeps its own copy of the deck', () => {
    const session = new LiveSession();
    const mutableSlides = slides.map((slide) => ({ ...slide }));
    session.start(SOURCE, 'Song', mutableSlides, look, BLACK);
    mutableSlides[0]!.text = 'Changed after start';
    mutableSlides.push(slide('X', 'Added', true));

    const state = session.snapshot('showing');
    expect(state.slides[0]?.text).toBe('One');
    expect(state.slides).toHaveLength(3);
    expect(Object.isFrozen(state.slides)).toBe(true);
  });

  it('toggles blackout only while live, and stop clears everything', () => {
    const session = new LiveSession();
    session.toggleBlackout();
    expect(session.snapshot('off').isBlackout).toBe(false);

    session.start(SOURCE, 'Song', slides, look, BLACK);
    session.toggleBlackout();
    expect(session.snapshot('showing').isBlackout).toBe(true);
    session.stop();
    expect(session.snapshot('showing')).toEqual({
      isLive: false,
      source: null,
      title: null,
      slides: [],
      index: 0,
      isBlackout: false,
      isTextHidden: false,
      look: DEFAULT_THEME_LOOK,
      background: BLACK_BACKGROUND,
      backgroundId: null,
      projector: 'off',
    });
  });

  it('hides the text only while live, apart from blackout, until stop', () => {
    const session = new LiveSession();
    session.toggleTextHidden();
    expect(session.snapshot('off').isTextHidden).toBe(false);

    session.start(SOURCE, 'Song', slides, look, BLACK);
    session.toggleTextHidden();
    session.toggleBlackout();
    expect(session.snapshot('showing')).toMatchObject({
      isTextHidden: true,
      isBlackout: true,
    });
    session.toggleBlackout();
    expect(session.snapshot('showing').isTextHidden).toBe(true);
    session.toggleTextHidden();
    expect(session.snapshot('showing').isTextHidden).toBe(false);

    session.toggleTextHidden();
    session.stop();
    session.start(SOURCE, 'Song', slides, look, BLACK);
    expect(session.snapshot('showing').isTextHidden).toBe(false);
  });

  it('shows the text again on another slide, not at either end', () => {
    const session = new LiveSession();
    session.start(SOURCE, 'Song', slides, look, BLACK);
    session.toggleTextHidden();
    session.previous();
    expect(session.snapshot('showing').isTextHidden).toBe(true);
    session.next();
    expect(session.snapshot('showing')).toMatchObject({
      index: 1,
      isTextHidden: false,
    });

    session.goTo(2);
    session.toggleTextHidden();
    session.next();
    expect(session.snapshot('showing').isTextHidden).toBe(true);
    // Choosing the slide already live shows it.
    session.goTo(2);
    expect(session.snapshot('showing').isTextHidden).toBe(false);
  });

  it('shows the default background until one is chosen live', () => {
    const session = new LiveSession();
    const dusk = {
      look: {
        ...BLACK_BACKGROUND,
        kind: 'gradient' as const,
        gradient: 'dusk' as const,
      },
      backgroundId: 'dusk',
    };
    const navy = {
      look: { ...BLACK_BACKGROUND, color: '#102030' },
      backgroundId: 'navy',
    };
    session.setBackground(navy);
    expect(session.snapshot('off').backgroundId).toBeNull();

    session.start(SOURCE, 'Song', slides, look, dusk);
    expect(session.snapshot('showing')).toMatchObject({
      background: dusk.look,
      backgroundId: 'dusk',
    });

    // Chosen live: the text and the slide stay, only the layer changes.
    session.goTo(1);
    session.setBackground(navy);
    expect(session.snapshot('showing')).toMatchObject({
      index: 1,
      look,
      backgroundId: 'navy',
    });
    // It stays across slides, and across another song started live.
    session.next();
    session.start(SOURCE, 'Next song', slides, look, dusk);
    expect(session.snapshot('showing').backgroundId).toBe('navy');

    // Cleared to black, still chosen; Stop ends it.
    session.setBackground(BLACK);
    expect(session.snapshot('showing')).toMatchObject({
      background: BLACK_BACKGROUND,
      backgroundId: null,
    });
    session.stop();
    session.start(SOURCE, 'Song', slides, look, dusk);
    expect(session.snapshot('showing').backgroundId).toBe('dusk');
  });

  it('draws a slide with its own style over the look it carries', () => {
    const session = new LiveSession();
    const lowerThird = { ...DEFAULT_THEME_LOOK, font: 'condensed' as const };
    const style = {
      font: 'serif' as const,
      textScale: 150,
      textColor: '#ffcc00',
      textBox: {
        left: 5,
        top: 70,
        width: 90,
        height: 25,
        verticalAlign: 'bottom' as const,
      },
      textAlign: 'left' as const,
    };
    const styled = slides.map((slide, index) =>
      index === 1
        ? { ...slide, look: lowerThird, style }
        : index === 2
          ? { ...slide, style: { textColor: '#ffcc00' } }
          : slide,
    );
    session.start(SOURCE, 'Song', styled, look, BLACK);
    const state = session.snapshot('showing');
    // The look it carries (its kind's default style), its own style over it.
    expect(lookOfSlide(state, state.slides[1])).toEqual({
      ...lowerThird,
      ...style,
    });
    // Carrying no look: the presentation's, with only what it sets.
    expect(lookOfSlide(state, state.slides[2])).toEqual({
      ...look,
      textColor: '#ffcc00',
    });
    expect(lookOfSlide(state, state.slides[0])).toEqual(look);
  });

  it('shows a slide’s own background while it is on screen, until one is chosen live', () => {
    const session = new LiveSession();
    const dusk = {
      look: { ...BLACK_BACKGROUND, kind: 'gradient' as const },
      backgroundId: 'dusk',
    };
    const navy = {
      look: { ...BLACK_BACKGROUND, color: '#102030' },
      backgroundId: 'navy',
    };
    const own = slides.map((slide, index) =>
      index === 1 ? { ...slide, background: BLACK } : slide,
    );
    session.start(SOURCE, 'Song', own, look, dusk);
    expect(session.snapshot('showing').backgroundId).toBe('dusk');
    session.goTo(1);
    expect(session.snapshot('showing')).toMatchObject({
      background: BLACK_BACKGROUND,
      backgroundId: null,
    });
    session.next();
    expect(session.snapshot('showing').backgroundId).toBe('dusk');

    // The operator's choice wins over the slide's own, until Stop.
    session.setBackground(navy);
    session.goTo(1);
    expect(session.snapshot('showing').backgroundId).toBe('navy');
  });
});

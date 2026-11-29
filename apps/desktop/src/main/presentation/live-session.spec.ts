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
    session.start(SOURCE, 'Song', slides, look, 'theme-1', BLACK);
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
    session.start(SOURCE, 'Song', slides, look, 'theme-1', BLACK);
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
    session.start(SOURCE, 'Song', mutableSlides, look, 'theme-1', BLACK);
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

    session.start(SOURCE, 'Song', slides, look, 'theme-1', BLACK);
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
      themeId: null,
      isThemeChosenLive: false,
      background: BLACK_BACKGROUND,
      backgroundId: null,
      projector: 'off',
    });
  });

  it('hides the text only while live, apart from blackout, until stop', () => {
    const session = new LiveSession();
    session.toggleTextHidden();
    expect(session.snapshot('off').isTextHidden).toBe(false);

    session.start(SOURCE, 'Song', slides, look, 'theme-1', BLACK);
    session.toggleTextHidden();
    session.toggleBlackout();
    session.changeLook(look, 'theme-2');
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
    session.start(SOURCE, 'Song', slides, look, 'theme-1', BLACK);
    expect(session.snapshot('showing').isTextHidden).toBe(false);
  });

  it('shows the text again on another slide, not at either end', () => {
    const session = new LiveSession();
    session.start(SOURCE, 'Song', slides, look, 'theme-1', BLACK);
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

  it('changes the theme on the same slide, only while live, until stop', () => {
    const session = new LiveSession();
    const evening = { ...DEFAULT_THEME_LOOK, font: 'rounded' as const };
    session.changeLook(evening, 'theme-2');
    expect(session.snapshot('off').themeId).toBeNull();

    session.start(SOURCE, 'Song', slides, look, 'theme-1', BLACK);
    session.goTo(2);
    session.toggleBlackout();
    session.changeLook(evening, 'theme-2');
    expect(session.snapshot('showing')).toMatchObject({
      index: 2,
      isBlackout: true,
      look: evening,
      themeId: 'theme-2',
    });

    session.stop();
    session.start(SOURCE, 'Song', slides, look, 'theme-1', BLACK);
    expect(session.snapshot('showing')).toMatchObject({
      look,
      themeId: 'theme-1',
    });
  });

  it('shows the theme’s default background until one is chosen live', () => {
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

    session.start(SOURCE, 'Song', slides, look, 'theme-1', dusk);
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
    session.start(SOURCE, 'Next song', slides, look, 'theme-1', dusk);
    expect(session.snapshot('showing').backgroundId).toBe('navy');

    // Cleared to black, still chosen; Stop ends it.
    session.setBackground(BLACK);
    expect(session.snapshot('showing')).toMatchObject({
      background: BLACK_BACKGROUND,
      backgroundId: null,
    });
    session.stop();
    session.start(SOURCE, 'Song', slides, look, 'theme-1', dusk);
    expect(session.snapshot('showing').backgroundId).toBe('dusk');
  });

  it('draws slides with their own theme until a theme is chosen live', () => {
    const session = new LiveSession();
    const lowerThird = { ...DEFAULT_THEME_LOOK, font: 'condensed' as const };
    const themed = slides.map((slide, index) =>
      index === 1 ? { ...slide, themeId: 'lower', look: lowerThird } : slide,
    );
    session.start(SOURCE, 'Song', themed, look, 'theme-1', BLACK);
    session.goTo(1);
    const state = session.snapshot('showing');
    expect(lookOfSlide(state, state.slides[1])).toEqual(lowerThird);
    expect(lookOfSlide(state, state.slides[0])).toEqual(look);

    const evening = { ...DEFAULT_THEME_LOOK, font: 'rounded' as const };
    session.changeLook(evening, 'theme-2');
    const chosen = session.snapshot('showing');
    expect(chosen.isThemeChosenLive).toBe(true);
    expect(lookOfSlide(chosen, chosen.slides[1])).toEqual(evening);
  });

  it('draws a slide with its own text box and alignment, over its theme, until a theme is chosen live', () => {
    const session = new LiveSession();
    const lowerThird = { ...DEFAULT_THEME_LOOK, font: 'condensed' as const };
    const layout = {
      textBox: {
        left: 5,
        top: 70,
        width: 90,
        height: 25,
        verticalAlign: 'bottom' as const,
      },
      textAlign: 'left' as const,
    };
    const laidOut = slides.map((slide, index) =>
      index === 1
        ? { ...slide, themeId: 'lower', look: lowerThird, layout }
        : index === 2
          ? { ...slide, layout }
          : slide,
    );
    session.start(SOURCE, 'Song', laidOut, look, 'theme-1', BLACK);
    const state = session.snapshot('showing');
    // Its own theme's font, its own box and alignment.
    expect(lookOfSlide(state, state.slides[1])).toEqual({
      ...lowerThird,
      textBox: layout.textBox,
      textAlign: 'left',
    });
    // No theme of its own: the presentation's, with its own box.
    expect(lookOfSlide(state, state.slides[2])).toEqual({
      ...look,
      textBox: layout.textBox,
      textAlign: 'left',
    });
    expect(lookOfSlide(state, state.slides[0])).toEqual(look);

    const evening = { ...DEFAULT_THEME_LOOK, font: 'rounded' as const };
    session.changeLook(evening, 'theme-2');
    const chosen = session.snapshot('showing');
    expect(lookOfSlide(chosen, chosen.slides[2])).toEqual(evening);
  });
});

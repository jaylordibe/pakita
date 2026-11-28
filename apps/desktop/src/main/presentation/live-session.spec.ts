import { describe, expect, it } from 'vitest';

import { DEFAULT_THEME_LOOK } from '../../shared/theme-look';
import { LiveSession } from './live-session';

const look = { ...DEFAULT_THEME_LOOK, background: 'ocean' as const };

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
    session.start('Song', slides, look, 'theme-1');
    expect(session.snapshot('showing')).toMatchObject({
      isLive: true,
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
    session.start('Song', slides, look, 'theme-1');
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
    session.start('Song', mutableSlides, look, 'theme-1');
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

    session.start('Song', slides, look, 'theme-1');
    session.toggleBlackout();
    expect(session.snapshot('showing').isBlackout).toBe(true);
    session.stop();
    expect(session.snapshot('showing')).toEqual({
      isLive: false,
      title: null,
      slides: [],
      index: 0,
      isBlackout: false,
      isTextHidden: false,
      look: DEFAULT_THEME_LOOK,
      themeId: null,
      projector: 'off',
    });
  });

  it('hides the text only while live, apart from blackout, until stop', () => {
    const session = new LiveSession();
    session.toggleTextHidden();
    expect(session.snapshot('off').isTextHidden).toBe(false);

    session.start('Song', slides, look, 'theme-1');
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
    session.start('Song', slides, look, 'theme-1');
    expect(session.snapshot('showing').isTextHidden).toBe(false);
  });

  it('shows the text again on another slide, not at either end', () => {
    const session = new LiveSession();
    session.start('Song', slides, look, 'theme-1');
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
    const evening = { ...DEFAULT_THEME_LOOK, background: 'dusk' as const };
    session.changeLook(evening, 'theme-2');
    expect(session.snapshot('off').themeId).toBeNull();

    session.start('Song', slides, look, 'theme-1');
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
    session.start('Song', slides, look, 'theme-1');
    expect(session.snapshot('showing')).toMatchObject({
      look,
      themeId: 'theme-1',
    });
  });
});

import { describe, expect, it } from 'vitest';

import type { Slide, Song } from '../../shared/ipc-contract';
import { buildSongSlides } from '../../shared/slides';
import { placeAfterEdit } from './edited-song';
import { LiveSession } from './live-session';

/** A song of one verse; each text a slide. */
const song = (id: string, ...texts: string[]): Song => ({
  id,
  workspaceId: 'church',
  title: `Song ${id}`,
  artist: null,
  styleId: null,
  isArchived: false,
  syncVersion: 1,
  createdAt: '2026-11-13T00:00:00.000Z',
  updatedAt: '2026-11-13T00:00:00.000Z',
  sections: [
    {
      id: `${id}-verse`,
      kind: 'verse',
      label: 'Verse',
      lyrics: texts.join('\n\n'),
      slideStyles: [],
      slideShortcutKeys: [],
      position: 0,
    },
  ],
  arrangements: [
    {
      id: `${id}-default`,
      name: 'Default',
      isDefault: true,
      position: 0,
      sectionIds: [`${id}-verse`],
    },
  ],
});
const slidesOf = (value: Song): Slide[] => buildSongSlides(value)!;
const asIs = (slides: readonly Slide[]): readonly Slide[] => slides;

describe('LiveSession.showEdit', () => {
  /** A, B, then A again, on B's second slide. */
  const playlist = (): LiveSession => {
    const a = slidesOf(song('a', 'A one', 'A two'));
    const b = slidesOf(song('b', 'B one', 'B two'));
    const session = new LiveSession();
    session.start(
      { kind: 'playlist', playlistId: 'p', entryStarts: [0, null, 2, 4] },
      'Sunday',
      [...a, ...b, ...a],
    );
    session.goTo(3);
    return session;
  };

  it('corrects the slide on screen and leaves all else as it was', () => {
    const session = playlist();
    session.toggleTextHidden();
    session.toggleBlackout();
    session.showEdit(song('b', 'B one', 'B too'), asIs);
    const state = session.snapshot('showing');
    expect(state).toMatchObject({
      title: 'Sunday',
      index: 3,
      isBlackout: true,
      isTextHidden: true,
    });
    expect(state.slides[3]).toMatchObject({
      text: 'B too',
      sectionLabel: 'Song b · Verse',
    });
  });

  it('follows the slide when another song of the deck grows', () => {
    const session = playlist();
    session.showEdit(song('a', 'A zero', 'A one', 'A two'), asIs);
    const state = session.snapshot('showing');
    expect(state.slides.map(({ text }) => text)).toEqual([
      ...['A zero', 'A one', 'A two'],
      ...['B one', 'B two'],
      ...['A zero', 'A one', 'A two'],
    ]);
    expect(state.index).toBe(4);
    expect(state.source).toMatchObject({ entryStarts: [0, null, 3, 5] });
  });

  it('renames a song presented alone, and falls back to its default version', () => {
    const session = new LiveSession();
    session.start(
      { kind: 'song', songId: 'a', arrangementName: 'Short' },
      'Old title',
      slidesOf(song('a', 'One')).map((slide) => ({
        ...slide,
        song: { ...slide.song!, arrangementName: 'Short' },
      })),
    );
    session.showEdit(song('a', 'One!'), asIs);
    expect(session.snapshot('showing')).toMatchObject({
      title: 'Song a',
      source: { arrangementName: 'Default' },
      slides: [{ text: 'One!' }],
    });
  });

  it('changes nothing for a song not in the deck, or when not live', () => {
    const session = playlist();
    const before = session.snapshot('showing');
    session.showEdit(song('c', 'C'), asIs);
    expect(session.snapshot('showing')).toEqual(before);
    session.stop();
    session.showEdit(song('a', 'A'), asIs);
    expect(session.isLive).toBe(false);
  });
});

describe('placeAfterEdit', () => {
  const place = (before: string[], after: string[], at: number): number =>
    placeAfterEdit(
      before.map((text) => ({ text })),
      after.map((text) => ({ text })),
      at,
    );

  it('keeps a corrected slide, also with one added before it', () => {
    expect(
      place(['a', 'in our mist', 'c'], ['a', 'in our midst', 'c'], 1),
    ).toBe(1);
    expect(
      place(['a', 'in our mist', 'c'], ['a', 'new', 'in our midst', 'c'], 1),
    ).toBe(2);
  });

  it('follows a slide that moved, and the right one of a repeat', () => {
    expect(place(['a', 'b', 'c'], ['c', 'a', 'b'], 2)).toBe(0);
    expect(place(['v', 'ch', 'w', 'ch'], ['v', 'x', 'ch', 'w', 'ch'], 3)).toBe(
      4,
    );
  });

  it('shows the slide now in the place of a deleted one, else the last', () => {
    expect(place(['a', 'b', 'c'], ['a', 'c'], 1)).toBe(1);
    expect(place(['a', 'b'], ['a'], 1)).toBe(0);
  });
});

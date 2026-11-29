import { describe, expect, it } from 'vitest';

import {
  buildPassageSlides,
  buildSongSlides,
  formatReference,
  shortcutKeysAround,
  sectionStartsAround,
  type Song,
  splitIntoSlides,
} from './slides';

const song: Song = {
  id: 'song',
  workspaceId: 'workspace',
  title: 'Amazing Grace',
  artist: null,
  isArchived: false,
  syncVersion: 1,
  createdAt: '2026-11-13T00:00:00.000Z',
  updatedAt: '2026-11-13T00:00:00.000Z',
  sections: [
    {
      id: 'verse',
      kind: 'verse',
      label: 'Verse 1',
      lyrics: 'Line one\nLine two\n\nLine three',
      slideStyles: [],
      slideShortcutKeys: [],
      position: 0,
    },
    {
      id: 'chorus',
      kind: 'chorus',
      label: 'Chorus',
      lyrics: 'Chorus line',
      slideStyles: [],
      slideShortcutKeys: [],
      position: 1,
    },
  ],
  arrangements: [
    {
      id: 'default',
      name: 'Default',
      isDefault: true,
      position: 0,
      sectionIds: ['verse', 'chorus'],
    },
    {
      id: 'choruses',
      name: 'Choruses',
      isDefault: false,
      position: 1,
      sectionIds: ['chorus', 'chorus'],
    },
  ],
};

describe('splitIntoSlides', () => {
  it('starts a new slide at every blank line, ignoring extra blank lines', () => {
    expect(splitIntoSlides('A\nB\n\nC\n \n\n\nD\n')).toEqual([
      'A\nB',
      'C',
      'D',
    ]);
  });

  it('returns no slides for whitespace', () => {
    expect(splitIntoSlides('\n \n')).toEqual([]);
  });
});

describe('buildSongSlides', () => {
  it('gives each slide its own style, by position', () => {
    const style = { textColor: '#ffcc00', backgroundId: 'black' };
    const styled = {
      ...song,
      sections: song.sections.map((section, index) =>
        index === 0 ? { ...section, slideStyles: [null, style] } : section,
      ),
    };
    const built = buildSongSlides(styled) ?? [];
    expect(built[0]?.style).toBeUndefined();
    expect(built[1]?.style).toEqual(style);
    expect(built[2]?.style).toBeUndefined();
  });

  it('uses the default arrangement when none is named', () => {
    expect(buildSongSlides(song)).toEqual([
      {
        sectionLabel: 'Verse 1',
        sectionKind: 'verse',
        text: 'Line one\nLine two',
        isSectionStart: true,
        isItemStart: true,
      },
      {
        sectionLabel: 'Verse 1',
        sectionKind: 'verse',
        text: 'Line three',
        isSectionStart: false,
        isItemStart: false,
      },
      {
        sectionLabel: 'Chorus',
        sectionKind: 'chorus',
        text: 'Chorus line',
        isSectionStart: true,
        isItemStart: false,
      },
    ]);
  });

  it('repeats a section as often as the arrangement does', () => {
    // Sung twice in a row: two sections, each with its own start.
    expect(buildSongSlides(song, 'choruses')).toEqual([
      {
        sectionLabel: 'Chorus',
        sectionKind: 'chorus',
        text: 'Chorus line',
        isSectionStart: true,
        isItemStart: true,
      },
      {
        sectionLabel: 'Chorus',
        sectionKind: 'chorus',
        text: 'Chorus line',
        isSectionStart: true,
        isItemStart: false,
      },
    ]);
  });

  it('returns null for an arrangement or section that is not the song’s', () => {
    expect(buildSongSlides(song, 'missing')).toBeNull();
    expect(
      buildSongSlides({
        ...song,
        arrangements: [
          { ...song.arrangements[0]!, sectionIds: ['verse', 'gone'] },
        ],
      }),
    ).toBeNull();
  });
});

describe('formatReference', () => {
  const verse = (chapter: number, number: number) => ({
    chapter,
    verse: number,
    text: 'x',
  });

  it('names one verse, a range in a chapter, and a range across chapters', () => {
    expect(formatReference('John', [verse(3, 16)])).toBe('John 3:16');
    expect(formatReference('John', [verse(3, 16), verse(3, 18)])).toBe(
      'John 3:16–18',
    );
    expect(formatReference('John', [verse(3, 36), verse(4, 2)])).toBe(
      'John 3:36–4:2',
    );
  });
});

describe('buildPassageSlides', () => {
  it('makes one numbered, captioned slide per verse', () => {
    expect(
      buildPassageSlides(
        { id: 't1', attribution: 'WEB (public domain)' },
        { code: 'JHN', name: 'John' },
        [{ chapter: 3, verse: 16, text: 'For God so loved the world,' }],
      ),
    ).toEqual([
      {
        sectionLabel: 'John 3:16',
        text: '16 For God so loved the world,',
        caption: 'John 3:16 · WEB (public domain)',
        verse: {
          translationId: 't1',
          bookCode: 'JHN',
          chapter: 3,
          verse: 16,
          lastVerse: 16,
        },
        isSectionStart: true,
        isItemStart: true,
      },
    ]);
  });

  it('makes the passage one section, starting at its first verse', () => {
    const slides = buildPassageSlides(
      { id: 't1', attribution: 'WEB' },
      { code: 'JHN', name: 'John' },
      [
        { chapter: 3, verse: 16, text: 'For God' },
        { chapter: 3, verse: 17, text: 'For God sent' },
      ],
    );
    expect(
      slides.map((slide) => [slide.isSectionStart, slide.isItemStart]),
    ).toEqual([
      [true, true],
      [false, false],
    ]);
  });

  it('puts several verses on a slide, numbered inline, a chapter starting a slide', () => {
    const slides = buildPassageSlides(
      { id: 't1', attribution: 'WEB' },
      { code: 'JHN', name: 'John' },
      [
        { chapter: 3, verse: 34, text: 'For he' },
        { chapter: 3, verse: 35, text: 'The Father' },
        { chapter: 3, verse: 36, text: 'One who' },
        { chapter: 4, verse: 1, text: 'Therefore' },
        { chapter: 4, verse: 2, text: 'although' },
      ],
      2,
    );
    expect(
      slides.map((slide) => [slide.text, slide.caption, slide.verse]),
    ).toEqual([
      [
        '34 For he 35 The Father',
        'John 3:34–35 · WEB',
        expect.objectContaining({ chapter: 3, verse: 34, lastVerse: 35 }),
      ],
      [
        '36 One who',
        'John 3:36 · WEB',
        expect.objectContaining({ chapter: 3, verse: 36, lastVerse: 36 }),
      ],
      [
        '1 Therefore 2 although',
        'John 4:1–2 · WEB',
        expect.objectContaining({ chapter: 4, verse: 1, lastVerse: 2 }),
      ],
    ]);
    expect(slides.map((slide) => slide.isSectionStart)).toEqual([
      true,
      false,
      false,
    ]);
  });
});

describe('sectionStartsAround', () => {
  const slide = (isSectionStart: boolean, isItemStart = false) => ({
    sectionLabel: '',
    text: '',
    isSectionStart,
    isItemStart,
  });
  // A playlist deck: a song of three sections, then a passage of two verses.
  const deck = [
    slide(true, true),
    slide(false),
    slide(true),
    slide(true),
    slide(false),
    slide(true, true),
    slide(false),
  ];

  it('lists the section starts of the item holding the slide', () => {
    expect(sectionStartsAround(deck, 0)).toEqual([0, 2, 3]);
    expect(sectionStartsAround(deck, 4)).toEqual([0, 2, 3]);
  });

  it('starts again in each item of a deck', () => {
    expect(sectionStartsAround(deck, 6)).toEqual([5]);
  });

  it('lists nothing outside the deck', () => {
    expect(sectionStartsAround(deck, -1)).toEqual([]);
    expect(sectionStartsAround(deck, 7)).toEqual([]);
    expect(sectionStartsAround([], 0)).toEqual([]);
  });

  it('lists every section, beyond the keys that reach them', () => {
    const long = Array.from({ length: 12 }, (_, position) =>
      slide(true, position === 0),
    );
    expect(sectionStartsAround(long, 11)).toHaveLength(12);
  });
});

describe('shortcutKeysAround', () => {
  const at = (isSectionStart: boolean, isItemStart = false) => ({
    sectionLabel: 'S',
    text: 'T',
    isSectionStart,
    isItemStart,
  });

  it('numbers the sections 1–9 then 0, by key and by slide', () => {
    const deck = Array.from({ length: 11 }, (_, index) =>
      at(true, index === 0),
    );
    const { byKey, bySlide } = shortcutKeysAround(deck, 3);
    expect(byKey.get('1')).toBe(0);
    expect(byKey.get('0')).toBe(9);
    expect(bySlide.get(9)).toBe('0');
    expect(bySlide.has(10)).toBe(false);
  });

  it('gives no keys outside the deck', () => {
    expect(shortcutKeysAround([], 0).byKey.size).toBe(0);
  });
});

describe('shortcutKeysAround, with keys of their own', () => {
  const at = (text: string, shortcutKey?: string, isItemStart = false) => ({
    sectionLabel: 'S',
    text,
    isSectionStart: true,
    isItemStart,
    ...(shortcutKey ? { shortcutKey } : {}),
  });

  it('uses the slides’ own keys instead of numbers', () => {
    const deck = [at('V1', 'V', true), at('V1b'), at('C', 'C'), at('B', '7')];
    const { byKey, bySlide } = shortcutKeysAround(deck, 0);
    expect(byKey.get('V')).toBe(0);
    expect(byKey.get('C')).toBe(2);
    expect(byKey.get('7')).toBe(3);
    expect(byKey.has('1')).toBe(false);
    expect(bySlide.get(2)).toBe('C');
  });

  it('goes to the next time a key is sung, else the first', () => {
    const deck = [at('C', 'C', true), at('V2'), at('C', 'C'), at('End')];
    expect(shortcutKeysAround(deck, 1).byKey.get('C')).toBe(2);
    expect(shortcutKeysAround(deck, 3).byKey.get('C')).toBe(0);
  });

  it('keeps each item of a deck to its own keys', () => {
    const deck = [at('A', 'C', true), at('B', undefined, true), at('C2')];
    expect(shortcutKeysAround(deck, 1).byKey.has('C')).toBe(false);
    // The second item has no keys of its own: its sections are numbered.
    expect(shortcutKeysAround(deck, 1).byKey.get('1')).toBe(1);
  });
});

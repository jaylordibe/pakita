import { describe, expect, it } from 'vitest';

import {
  buildPassageSlides,
  buildSongSlides,
  formatReference,
  groupAroundChosen,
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
  styleId: null,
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
        song: { id: song.id, arrangementName: 'Default', position: 0 },
        isSectionStart: true,
        isItemStart: true,
      },
      {
        sectionLabel: 'Verse 1',
        sectionKind: 'verse',
        text: 'Line three',
        song: { id: song.id, arrangementName: 'Default', position: 1 },
        isSectionStart: false,
        isItemStart: false,
      },
      {
        sectionLabel: 'Chorus',
        sectionKind: 'chorus',
        text: 'Chorus line',
        song: { id: song.id, arrangementName: 'Default', position: 2 },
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
        song: { id: song.id, arrangementName: 'Choruses', position: 0 },
        isSectionStart: true,
        isItemStart: true,
      },
      {
        sectionLabel: 'Chorus',
        sectionKind: 'chorus',
        text: 'Chorus line',
        song: { id: song.id, arrangementName: 'Choruses', position: 1 },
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

describe('buildPassageSlides', () => {
  it('makes one numbered, captioned slide per group of verses', () => {
    expect(
      buildPassageSlides(
        { id: 't1', attribution: 'WEB (public domain)' },
        { code: 'JHN', name: 'John' },
        [[{ chapter: 3, verse: 16, text: 'For God so loved the world,' }]],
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
          verses: [16],
        },
        isSectionStart: true,
        isItemStart: true,
      },
    ]);
  });

  it('puts a group’s verses together, numbered inline, the passage one section', () => {
    const slides = buildPassageSlides(
      { id: 't1', attribution: 'WEB' },
      { code: 'PSA', name: 'Psalms' },
      [
        [
          { chapter: 23, verse: 1, text: 'The Lord' },
          { chapter: 23, verse: 2, text: 'He makes' },
          { chapter: 23, verse: 4, text: 'Even though' },
        ],
        [{ chapter: 23, verse: 5, text: 'You prepare' }],
      ],
    );
    expect(
      slides.map((slide) => [
        slide.text,
        slide.caption,
        slide.verse?.verses,
        slide.isSectionStart,
      ]),
    ).toEqual([
      [
        '1 The Lord 2 He makes 4 Even though',
        'Psalms 23:1–2, 4 · WEB',
        [1, 2, 4],
        true,
      ],
      ['5 You prepare', 'Psalms 23:5 · WEB', [5], false],
    ]);
  });
});

describe('groupAroundChosen', () => {
  const chapter = [1, 2, 3, 4, 5, 6, 7, 8].map((verse) => ({
    chapter: 23,
    verse,
    text: `v${verse}`,
  }));
  const numbers = (groups: ReadonlyArray<ReadonlyArray<{ verse: number }>>) =>
    groups.map((group) => group.map((verse) => verse.verse));

  it('puts the chosen verses on one slide, the rest in steps of as many', () => {
    const { groups, chosenAt } = groupAroundChosen(chapter, new Set([5, 6, 7]));
    // Counting back from the chosen verses: what is left over comes first.
    expect(numbers(groups)).toEqual([[1], [2, 3, 4], [5, 6, 7], [8]]);
    expect(chosenAt).toBe(2);
  });

  it('reads one verse at a time from one chosen verse', () => {
    const { groups, chosenAt } = groupAroundChosen(chapter, new Set([3]));
    expect(numbers(groups)).toEqual([[1], [2], [3], [4], [5], [6], [7], [8]]);
    expect(chosenAt).toBe(2);
  });

  it('leaves out the verses skipped between chosen ones', () => {
    const { groups, chosenAt } = groupAroundChosen(chapter, new Set([1, 3]));
    expect(numbers(groups)).toEqual([[1, 3], [4, 5], [6, 7], [8]]);
    expect(chosenAt).toBe(0);
  });
});

describe('formatReference', () => {
  const verse = (chapter: number, number: number) => ({
    chapter,
    verse: number,
    text: '',
  });
  it('names a verse, a range, a range across chapters and gaps', () => {
    expect(formatReference('John', [verse(3, 16)])).toBe('John 3:16');
    expect(
      formatReference('John', [verse(3, 16), verse(3, 17), verse(3, 18)]),
    ).toBe('John 3:16–18');
    expect(formatReference('John', [verse(3, 36), verse(4, 1)])).toBe(
      'John 3:36–4:1',
    );
    expect(
      formatReference('John', [
        verse(3, 16),
        verse(3, 17),
        verse(3, 18),
        verse(3, 20),
      ]),
    ).toBe('John 3:16–18, 20');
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

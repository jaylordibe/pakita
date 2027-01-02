import { describe, expect, it } from 'vitest';

import {
  blankSlide,
  type EditorSlide,
  type EditorVersion,
  isCopyOf,
  lyricsTextOf,
  slidesFromLyricsText,
  slidesInOrder,
  songContentOf,
} from './song-slides';

const parts = [
  {
    key: 'v1',
    kind: 'verse' as const,
    label: 'Verse 1',
    lyrics: 'One\n\nTwo',
    slideShortcutKeys: ['V'],
  },
  {
    key: 'c',
    kind: 'chorus' as const,
    label: 'Chorus',
    lyrics: 'Sing',
    slideStyles: [{ textColor: '#ffcc00' }],
    slideShortcutKeys: ['C'],
  },
];

const version = (name: string, order: string[]): EditorVersion => ({
  name,
  slides: slidesInOrder(parts, order),
});

describe('slidesInOrder', () => {
  it('gives every slide of every part, each time it is sung', () => {
    const slides = slidesInOrder(parts, ['v1', 'c', 'c']);
    expect(slides.map((slide) => slide.text)).toEqual([
      'One',
      'Two',
      'Sing',
      'Sing',
    ]);
    expect(slides[2]).toMatchObject({
      style: { textColor: '#ffcc00' },
      shortcutKey: 'C',
    });
    expect(new Set(slides.map((slide) => slide.uid)).size).toBe(4);
    expect(isCopyOf(slides[2]!, slides[3]!)).toBe(true);
    expect(isCopyOf(slides[0]!, slides[1]!)).toBe(false);
  });
});

describe('songContentOf', () => {
  it('stores a repeat once, sung each time, as it was read', () => {
    const content = songContentOf([version('Default', ['v1', 'c', 'c'])], 0);
    expect(content.sections.map((section) => section.lyrics)).toEqual([
      'One\n\nTwo',
      'Sing',
    ]);
    expect(content.arrangements).toEqual([
      {
        name: 'Default',
        isDefault: true,
        sectionKeys: ['part-1', 'part-2', 'part-2'],
      },
    ]);
    expect(content.sections[0]?.slideShortcutKeys).toEqual(['V', null]);
    expect(content.duplicateKeys).toEqual([]);
  });

  it('keeps a slide moved, edited or renamed as its own part', () => {
    const slides = slidesInOrder(parts, ['v1', 'c']);
    // The chorus moved first, its words changed, and the second verse
    // slide named as a part of its own.
    const [one, two, sing] = slides;
    sing!.text = 'Sing out';
    two!.label = 'Verse 2';
    const content = songContentOf(
      [{ name: 'Default', slides: [sing!, one!, two!] }],
      0,
    );
    expect(
      content.sections.map((section) => [section.label, section.lyrics]),
    ).toEqual([
      ['Chorus', 'Sing out'],
      ['Verse 1', 'One'],
      ['Verse 2', 'Two'],
    ]);
  });

  it('shares the parts of every version, the default read first', () => {
    const content = songContentOf(
      [version('Short', ['c']), version('Full', ['v1', 'c'])],
      1,
    );
    expect(content.sections.map((section) => section.label)).toEqual([
      'Verse 1',
      'Chorus',
    ]);
    expect(content.arrangements[0]).toEqual({
      name: 'Short',
      isDefault: false,
      sectionKeys: ['part-2'],
    });
  });

  it('finds a key on two different slides', () => {
    const slides = slidesInOrder(parts, ['v1', 'c', 'c']);
    slides[3]!.text = 'Sing again';
    const content = songContentOf([{ name: 'Default', slides }], 0);
    expect(content.duplicateKeys).toEqual(['C']);
  });
});

describe('editing all the lyrics as text', () => {
  const slide = (
    label: string,
    kind: EditorSlide['kind'],
    text: string,
  ): EditorSlide => ({ ...blankSlide(label, kind), text });

  it('writes each part under its name, a blank line between slides', () => {
    expect(
      lyricsTextOf([
        slide('Verse 1', 'verse', 'One\nTwo'),
        slide('Verse 1', 'verse', 'Three'),
        slide('Chorus', 'chorus', 'Sing'),
      ]),
    ).toBe('[Verse 1]\nOne\nTwo\n\nThree\n\n[Chorus]\nSing');
  });

  it('reads the text back into the same slides', () => {
    const before = [
      slide('Verse 1', 'verse', 'One\nTwo'),
      slide('Verse 1', 'verse', 'Three'),
      slide('Opening', 'custom', 'Hello'),
      slide('Chorus', 'chorus', 'Sing'),
    ];
    const after = slidesFromLyricsText(lyricsTextOf(before), before);
    expect(after.map(({ label, kind, text }) => [label, kind, text])).toEqual(
      before.map(({ label, kind, text }) => [label, kind, text]),
    );
  });

  it('does not name an opening plain verse, and reads it back as one', () => {
    const before = [
      slide('Verse', 'verse', 'One'),
      slide('Verse', 'verse', 'Two'),
      slide('Chorus', 'chorus', 'Sing'),
      slide('Verse', 'verse', 'Three'),
    ];
    const text = lyricsTextOf(before);
    expect(text).toBe('One\n\nTwo\n\n[Chorus]\nSing\n\n[Verse]\nThree');
    expect(
      slidesFromLyricsText(text, before).map(({ label, kind }) => [
        label,
        kind,
      ]),
    ).toEqual(before.map(({ label, kind }) => [label, kind]));
    // A new song has nothing to delete first.
    expect(lyricsTextOf([slide('Verse', 'verse', '')])).toBe('');
  });

  it('starts a slide at each blank line, as typed', () => {
    const before = [slide('Verse', 'verse', 'One\nTwo\nThree')];
    const after = slidesFromLyricsText(
      '[Verse]\nOne\n\nTwo\nThree\n\n\n[Chorus 2]\nSing',
      before,
    );
    expect(after.map(({ label, kind, text }) => [label, kind, text])).toEqual([
      ['Verse', 'verse', 'One'],
      ['Verse', 'verse', 'Two\nThree'],
      ['Chorus 2', 'chorus', 'Sing'],
    ]);
  });

  it('keeps each slide’s key and look at its place, words changed or not', () => {
    const before = [
      { ...slide('Verse', 'verse', 'One'), shortcutKey: '1' },
      slide('Chorus', 'chorus', 'Sing'),
      {
        ...slide('Chorus', 'chorus', 'Sing'),
        style: { textColor: '#ff0000' },
      },
    ];
    // A typo fixed in the verse; the chorus sung twice, as before.
    const after = slidesFromLyricsText(
      '[Verse]\nOne!\n\n[Chorus]\nSing\n\n[Chorus]\nSing',
      before,
    );
    expect(after.map((entry) => entry.shortcutKey)).toEqual(['1', null, null]);
    expect(after.map((entry) => entry.style)).toEqual([
      null,
      null,
      { textColor: '#ff0000' },
    ]);
  });

  it('puts lyrics before any part name in the first part', () => {
    const after = slidesFromLyricsText('One\n\nTwo', [
      slide('Intro', 'intro', 'x'),
    ]);
    expect(after.map(({ label, kind }) => [label, kind])).toEqual([
      ['Intro', 'intro'],
      ['Intro', 'intro'],
    ]);
    expect(slidesFromLyricsText('[Verse]\n\n', [])).toEqual([]);
  });
});

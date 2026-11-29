import { describe, expect, it } from 'vitest';

import {
  type EditorVersion,
  isCopyOf,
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

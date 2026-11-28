import { describe, expect, it } from 'vitest';

import { importLyrics, stanzaBreaksFromHtml } from './lyrics-import';
import { splitIntoSlides } from './slides';

// Pastes in the shapes churches copy lyrics in, each with what Pakita should
// make of it. Every change to the importer is checked against all of them.
// The words are invented (never a real song's), so nothing copyrighted is
// kept in the repository; only the shapes matter.

interface Expected {
  readonly title: string | null;
  /** Label, kind and the line count of each slide. */
  readonly sections: ReadonlyArray<readonly [string, string, number[]]>;
  /** The sung order, by label. */
  readonly sung: readonly string[];
  /** What was set aside, as written. */
  readonly setAside: readonly string[];
}

function summary(text: string, linesPerSlide = 4): Expected {
  const result = importLyrics(text, { linesPerSlide });
  const labelOf = (key: string) =>
    result.sections.find((section) => section.key === key)!.label;
  return {
    title: result.title,
    sections: result.sections.map((section) => [
      section.label,
      section.kind,
      splitIntoSlides(section.lyrics).map((slide) => slide.split('\n').length),
    ]),
    sung: result.sequence.map(labelOf),
    setAside: result.notices.map((notice) => notice.text),
  };
}

const stanza = (word: string, count: number) =>
  Array.from({ length: count }, (_, index) => `${word} line ${index + 1}`);

const lines = (...parts: Array<string | string[]>) => parts.flat().join('\n');

describe('example pastes', () => {
  it('a SongSelect copy: title, plain headings, licence footer', () => {
    expect(
      summary(
        lines(
          'Morning Light',
          '',
          'Verse 1',
          stanza('Sunrise', 4),
          '',
          'Chorus',
          stanza('Rejoice', 4),
          '',
          'Verse 2',
          stanza('Noonday', 4),
          '',
          'CCLI Song # 1000001',
          'First Writer | Second Writer',
          'Public Domain',
          'For use solely with the SongSelect® Terms of Use. All rights reserved. www.ccli.com',
          'CCLI License # 1000002',
        ),
      ),
    ).toEqual({
      title: 'Morning Light',
      sections: [
        ['Verse 1', 'verse', [4]],
        ['Chorus', 'chorus', [4]],
        ['Verse 2', 'verse', [4]],
      ],
      sung: ['Verse 1', 'Chorus', 'Verse 2'],
      setAside: [
        'CCLI Song # 1000001',
        'First Writer | Second Writer',
        'Public Domain',
        'For use solely with the SongSelect® Terms of Use. All rights reserved. www.ccli.com',
        'CCLI License # 1000002',
      ],
    });
  });

  it('a lyrics site: "… Lyrics" title, bracketed headings, suggestions list', () => {
    expect(
      summary(
        lines(
          'Morning Light Lyrics',
          '',
          '[Verse 1]',
          stanza('Sunrise', 4),
          '',
          '[Chorus]',
          stanza('Rejoice', 2),
          'You might also like',
          'Another Song Title',
          'Yet Another Title',
          '',
          '[Chorus]',
        ),
      ),
    ).toEqual({
      title: 'Morning Light',
      sections: [
        ['Verse 1', 'verse', [4]],
        ['Chorus', 'chorus', [2]],
      ],
      sung: ['Verse 1', 'Chorus', 'Chorus'],
      setAside: [
        'You might also like',
        'Another Song Title',
        'Yet Another Title',
      ],
    });
  });

  it('a word-processor document: Windows line endings, no headings', () => {
    const text = lines(
      'Still Waters',
      '',
      stanza('Valley', 4),
      '',
      stanza('Refuge', 3),
      '',
      stanza('Harbour', 4),
      '',
      stanza('Refuge', 3),
    ).replace(/\n/gu, '\r\n');
    expect(summary(text)).toEqual({
      title: 'Still Waters',
      sections: [
        ['Verse', 'verse', [4]],
        ['Chorus', 'chorus', [3]],
        ['Verse', 'verse', [4]],
      ],
      sung: ['Verse', 'Chorus', 'Verse', 'Chorus'],
      setAside: [],
    });
  });

  it('short-form headings with a counted repeat', () => {
    expect(
      summary(
        lines(
          'V1:',
          stanza('Sunrise', 2),
          'C:',
          stanza('Rejoice', 2),
          'V2:',
          stanza('Noonday', 2),
          'C x2',
        ),
      ),
    ).toEqual({
      title: null,
      sections: [
        ['Verse 1', 'verse', [2]],
        ['Chorus', 'chorus', [2]],
        ['Verse 2', 'verse', [2]],
      ],
      sung: ['Verse 1', 'Chorus', 'Verse 2', 'Chorus', 'Chorus'],
      setAside: [],
    });
  });

  it('written repeat instructions, never projected', () => {
    expect(
      summary(
        lines(
          '[Verse 1]',
          stanza('Sunrise', 4),
          '',
          '[Chorus]',
          stanza('Rejoice', 4),
          '',
          'Repeat Chorus',
          '',
          '[Bridge]',
          stanza('Higher', 2),
          '',
          '(Repeat x2)',
          '',
          'Chorus again',
          '',
          'Repeat the tag',
        ),
      ),
    ).toEqual({
      title: null,
      sections: [
        ['Verse 1', 'verse', [4]],
        ['Chorus', 'chorus', [4]],
        ['Bridge', 'bridge', [2]],
      ],
      sung: [
        'Verse 1',
        'Chorus',
        'Chorus',
        'Bridge',
        'Bridge',
        'Bridge',
        'Chorus',
      ],
      setAside: ['Repeat the tag'],
    });
  });

  it('long stanzas: shared evenly, never a stray line', () => {
    expect(
      summary(
        lines(
          '[Verse 1]',
          stanza('Sunrise', 5),
          '',
          '[Verse 2]',
          stanza('Noonday', 7),
        ),
      ).sections,
    ).toEqual([
      ['Verse 1', 'verse', [3, 2]],
      ['Verse 2', 'verse', [4, 3]],
    ]);
  });

  it('long lines: fewer to a slide, so the text stays large', () => {
    const long = (index: number) =>
      `A very long sung line that keeps going on and on, number ${index}`;
    expect(
      summary(lines('[Verse 1]', [1, 2, 3, 4].map(long))).sections,
    ).toEqual([['Verse 1', 'verse', [2, 2]]]);
  });

  it('a pre-chorus and a tag, kept as named sections', () => {
    expect(
      summary(
        lines(
          '[Verse 1]',
          stanza('Sunrise', 2),
          '',
          '[Pre-Chorus]',
          stanza('Rising', 2),
          '',
          '[Chorus]',
          stanza('Rejoice', 2),
          '',
          '[Tag]',
          stanza('Amen', 1),
        ),
      ).sections,
    ).toEqual([
      ['Verse 1', 'verse', [2]],
      ['Pre-Chorus', 'custom', [2]],
      ['Chorus', 'chorus', [2]],
      ['Tag', 'custom', [1]],
    ]);
  });

  it('credit lines at the start are set aside, the lyrics kept', () => {
    const result = summary(
      lines('Words and Music by Some Writer', '', stanza('Sunrise', 4)),
    );
    expect(result.setAside).toEqual(['Words and Music by Some Writer']);
    expect(result.sections).toEqual([['Verse', 'verse', [4]]]);
  });

  it('a lyrics panel whose text copy lost its stanza breaks', () => {
    const plain = lines(stanza('Sunrise', 4), stanza('Rejoice', 4));
    const html = lines(stanza('Sunrise', 4), '', stanza('Rejoice', 4));
    const restored = stanzaBreaksFromHtml(plain, html);
    expect(restored).not.toBeNull();
    expect(summary(restored!).sections).toEqual([
      ['Verse', 'verse', [4]],
      ['Verse', 'verse', [4]],
    ]);
  });

  it('words in any script, kept exactly as written', () => {
    const text = lines(
      '[Chorus]',
      '찬양해 주님을',
      'Purihin ang Panginoon',
      'Gloire à toi',
    );
    const result = importLyrics(text, { linesPerSlide: 4 });
    expect(result.sections[0]!.lyrics).toBe(
      '찬양해 주님을\nPurihin ang Panginoon\nGloire à toi',
    );
  });

  it('a lyric that mentions a section word is still a lyric', () => {
    expect(
      summary(
        lines(
          stanza('Sunrise', 2),
          'We repeat your praise again',
          'The bridge across the river',
        ),
      ).sections,
    ).toEqual([['Verse', 'verse', [4]]]);
  });

  it('respects a smaller slide size', () => {
    expect(
      summary(lines('[Verse 1]', stanza('Sunrise', 6)), 2).sections,
    ).toEqual([['Verse 1', 'verse', [2, 2, 2]]]);
  });
});

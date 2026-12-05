import { describe, expect, it } from 'vitest';

import {
  importLyrics,
  isMetadataLine,
  longLinesOf,
  normalizeLyrics,
  paginate,
  stanzaBreaksFromHtml,
  parseHeader,
  parseRepeat,
} from './lyrics-import';
import { splitIntoSlides } from './slides';

const four = { linesPerSlide: 4 };

/** The song as the projector would show it: [label, slides] in sung order. */
function sung(text: string, options = four) {
  const result = importLyrics(text, options);
  return result.sequence.map((key) => {
    const section = result.sections.find((candidate) => candidate.key === key)!;
    return [section.label, splitIntoSlides(section.lyrics)] as const;
  });
}

describe('parseHeader', () => {
  it.each([
    ['[Verse 1]', 'verse', 'Verse 1'],
    ['VERSE 1', 'verse', 'Verse 1'],
    ['Verse 1:', 'verse', 'Verse 1'],
    ['verse', 'verse', 'Verse'],
    ['[Chorus]', 'chorus', 'Chorus'],
    ['(Chorus)', 'chorus', 'Chorus'],
    ['Bridge:', 'bridge', 'Bridge'],
    ['Intro', 'intro', 'Intro'],
    ['[Outro]', 'outro', 'Outro'],
    ['Pre-Chorus', 'custom', 'Pre-Chorus'],
    ['[PreChorus]', 'custom', 'Pre-Chorus'],
    ['pre chorus:', 'custom', 'Pre-Chorus'],
    ['Refrain', 'custom', 'Refrain'],
    ['[Tag]', 'custom', 'Tag'],
    ['Instrumental', 'custom', 'Instrumental'],
    ['[V1]', 'verse', 'Verse 1'],
    ['C:', 'chorus', 'Chorus'],
  ])('reads %s', (line, kind, label) => {
    expect(parseHeader(line)).toMatchObject({ kind, label, times: 1 });
  });

  it.each([
    ['Chorus x2', 2],
    ['[Chorus x3]', 3],
    ['Chorus (x2)', 2],
    ['Chorus 2x', 2],
    ['Chorus ×2', 2],
  ])('reads how often %s is sung', (line, times) => {
    expect(parseHeader(line)).toMatchObject({ label: 'Chorus', times });
  });

  it('keeps lyrics written after the colon', () => {
    expect(parseHeader('Chorus: Holy, holy, holy')).toMatchObject({
      label: 'Chorus',
      firstLine: 'Holy, holy, holy',
    });
  });

  it.each([
    'Chorus of angels singing',
    'The bridge between us',
    'Verse by verse we read',
    'C',
    'B 2',
    'V',
    'Intro to Your love',
    '[Holy]',
  ])('does not take the lyric %s for a heading', (line) => {
    expect(parseHeader(line)).toBeNull();
  });
});

describe('normalizeLyrics', () => {
  it('normalises line endings, trims lines and keeps one blank line', () => {
    expect(
      normalizeLyrics('\uFEFF  \r\nLine one  \r\n\r\n\r\n\rLine\u200B two\n\n'),
    ).toEqual(['Line one', '', 'Line two']);
  });

  it('keeps punctuation, case and every script as written', () => {
    const lines = [
      'Dakilang pag-ibig, ‘di ko maunawaan!',
      '주 하나님 지으신 모든 세계',
      'Ô Dieu, que ta grâce est grande…',
      'Святий, святий, святий',
    ];
    expect(normalizeLyrics(lines.join('\n'))).toEqual(lines);
  });

  it('joins a decomposed accent into one letter', () => {
    expect(normalizeLyrics('gra\u0301ce')).toEqual(['gráce']);
  });
});

describe('paginate', () => {
  const lines = ['1', '2', '3', '4', '5', '6'];

  it.each([
    [2, ['1\n2', '3\n4', '5\n6']],
    [3, ['1\n2\n3', '4\n5\n6']],
    // The fewest slides, shared evenly: never four lines and a stray two.
    [4, ['1\n2\n3', '4\n5\n6']],
    [6, ['1\n2\n3\n4\n5\n6']],
  ])('cuts six lines into slides of at most %i', (size, slides) => {
    expect(splitIntoSlides(paginate(lines, size))).toEqual(slides);
  });

  it.each([
    [5, [3, 2]],
    [7, [4, 3]],
    [8, [4, 4]],
    [9, [3, 3, 3]],
  ])(
    'shares %i lines evenly, the earlier slides a line longer',
    (count, sizes) => {
      const stanza = Array.from({ length: count }, (_, index) => `${index}`);
      expect(
        splitIntoSlides(paginate(stanza, 4)).map(
          (slide) => slide.split('\n').length,
        ),
      ).toEqual(sizes);
    },
  );

  it('puts fewer long lines on a slide, so they stay large', () => {
    const long = 'x'.repeat(45);
    expect(
      splitIntoSlides(paginate([long, long, long, long], 4)).map(
        (slide) => slide.split('\n').length,
      ),
    ).toEqual([2, 2]);
    // A line longer than a whole slide's budget is never split.
    const huge = 'y'.repeat(300);
    expect(splitIntoSlides(paginate([huge], 4))).toEqual([huge]);
  });

  it('keeps a short section on one slide', () => {
    expect(paginate(['a', 'b'], 4)).toBe('a\nb');
  });

  it('keeps the breaks the lyrics already have', () => {
    expect(splitIntoSlides(paginate(['a', 'b', '', 'c'], 4))).toEqual([
      'a\nb',
      'c',
    ]);
  });

  it('never makes an empty slide', () => {
    expect(paginate(['', 'a', '', '', 'b', ''], 2)).toBe('a\n\nb');
    expect(paginate([], 4)).toBe('');
  });
});

describe('importLyrics', () => {
  it('reads labelled sections, keeping a long verse as one section', () => {
    const text = [
      '[Verse 1]',
      'One',
      'Two',
      'Three',
      'Four',
      'Five',
      'Six',
      '',
      '[Chorus]',
      'Sing',
      'Praise',
    ].join('\n');
    expect(sung(text)).toEqual([
      ['Verse 1', ['One\nTwo\nThree', 'Four\nFive\nSix']],
      ['Chorus', ['Sing\nPraise']],
    ]);
    expect(importLyrics(text, four).sections).toHaveLength(2);
  });

  it('sings a chorus again where an empty heading names it', () => {
    const text = [
      'Verse 1:',
      'First verse',
      '',
      'Chorus:',
      'The chorus',
      '',
      'Verse 2:',
      'Second verse',
      '',
      'Chorus',
      '',
      'Bridge:',
      'The bridge',
      '',
      '[Chorus x2]',
    ].join('\n');
    const result = importLyrics(text, four);
    expect(result.sections.map((section) => section.label)).toEqual([
      'Verse 1',
      'Chorus',
      'Verse 2',
      'Bridge',
    ]);
    expect(sung(text).map(([label]) => label)).toEqual([
      'Verse 1',
      'Chorus',
      'Verse 2',
      'Chorus',
      'Bridge',
      'Chorus',
      'Chorus',
    ]);
  });

  it('links a chorus written out again in full', () => {
    const text =
      '[Chorus]\nSame\nWords\n\n[Verse]\nOther\n\n[Chorus]\nSame\nWords';
    const result = importLyrics(text, four);
    expect(result.sections).toHaveLength(2);
    expect(result.sequence).toEqual(['paste-1', 'paste-2', 'paste-1']);
  });

  it('turns unlabelled stanzas into verses, and a repeated one into the chorus', () => {
    const text =
      'Verse one a\nVerse one b\n\nChorus a\nChorus b\n\nVerse two\n\nChorus a\nChorus b';
    const result = importLyrics(text, four);
    expect(result.sections.map(({ kind, label }) => [kind, label])).toEqual([
      ['verse', 'Verse'],
      ['chorus', 'Chorus'],
      ['verse', 'Verse'],
    ]);
    expect(result.sequence).toEqual([
      'paste-1',
      'paste-2',
      'paste-3',
      'paste-2',
    ]);
  });

  it('keeps lyrics before the first heading', () => {
    expect(
      sung('Opening line\nSecond line\n\n[Chorus]\nSing').map(
        ([label]) => label,
      ),
    ).toEqual(['Verse', 'Chorus']);
  });

  it('reads a line on its own at the start as the title, never a slide', () => {
    for (const [text, title] of [
      ['Amazing Grace Lyrics\n\n[Verse 1]\nAmazing grace', 'Amazing Grace'],
      ['It Is Well\n\nWhen peace like a river\nAttendeth my way', 'It Is Well'],
    ] as const) {
      const result = importLyrics(text, four);
      expect(result.title).toBe(title);
      expect(result.sections.map((section) => section.lyrics)).not.toContain(
        title,
      );
    }
    // One line, then a one-line stanza: a short song, not a title.
    expect(importLyrics('Hallelujah\n\nHallelujah', four).title).toBeNull();
    // A whole sentence is a lyric, however it is laid out.
    expect(
      importLyrics(
        `${'A first line far too long to be any song’s title, surely'} indeed\n\nNext\nLines`,
        four,
      ).title,
    ).toBeNull();
  });

  it('sets aside credit lines at the start and end, and says so', () => {
    const text = [
      'Words and Music by Someone',
      '',
      'Real lyric',
      '© 2020 Some Publishing',
      'CCLI Song # 12345',
    ].join('\n');
    const result = importLyrics(text, four);
    expect(result.sections.map((section) => section.lyrics)).toEqual([
      'Real lyric',
    ]);
    expect(result.notices).toEqual([
      { reason: 'metadata', text: 'Words and Music by Someone' },
      { reason: 'metadata', text: '© 2020 Some Publishing' },
      { reason: 'metadata', text: 'CCLI Song # 12345' },
    ]);
  });

  it('keeps credit lines as lyrics when asked', () => {
    const result = importLyrics('Real lyric\n© 2020 Someone', {
      ...four,
      keepsMetadata: true,
    });
    expect(result.notices).toEqual([]);
    expect(result.sections[0]!.lyrics).toBe('Real lyric\n© 2020 Someone');
  });

  it('still reads the title when credit lines are kept as lyrics', () => {
    const result = importLyrics(
      'Amazing Grace\n\n[Verse 1]\nAmazing grace\n\n© 2020 Someone',
      { ...four, keepsMetadata: true },
    );
    expect(result.title).toBe('Amazing Grace');
    expect(
      result.sections.map((section) => section.lyrics).join('\n'),
    ).not.toContain('Amazing Grace\n');
    expect(result.sections.at(-1)!.lyrics).toContain('© 2020 Someone');
  });

  it("sets aside a lyrics site's suggested songs, up to the next blank line", () => {
    const text = [
      '[Chorus]',
      'One way, Jesus',
      'You might also like',
      'Christ Is Mine Forevermore',
      'Planetshakers',
      '',
      '[Bridge]',
      'You are the Way',
    ].join('\n');
    const result = importLyrics(text, four);
    expect(result.sections.map((section) => section.lyrics)).toEqual([
      'One way, Jesus',
      'You are the Way',
    ]);
    expect(result.notices.map((notice) => notice.text)).toEqual([
      'You might also like',
      'Christ Is Mine Forevermore',
      'Planetshakers',
    ]);
  });

  it('keeps a lyric the suggestions were stuck to, and stops at a heading', () => {
    const text = [
      '[Chorus]',
      'That I could live forYou might also like',
      'Some Other Song',
      '[Bridge]',
      'You are the Way',
    ].join('\n');
    const result = importLyrics(text, four);
    expect(result.sections.map((section) => section.lyrics)).toEqual([
      'That I could live for',
      'You are the Way',
    ]);
    expect(result.notices.map((notice) => notice.text)).toEqual([
      'You might also like',
      'Some Other Song',
    ]);
  });

  it('keeps a lyric that only ends with the same words', () => {
    const result = importLyrics('All the songs you might also like', four);
    expect(result.notices).toEqual([]);
  });

  it('does not set aside a credit-like line in the middle of the song', () => {
    const result = importLyrics('First\n\nWritten by His hand\n\nLast', four);
    expect(result.notices).toEqual([]);
    expect(result.sections).toHaveLength(3);
  });

  it('lists a heading with no lyrics instead of dropping it', () => {
    const result = importLyrics(
      '[Intro]\n\n[Verse]\nWords\n\n[Instrumental]',
      four,
    );
    expect(result.sections.map((section) => section.label)).toEqual(['Verse']);
    expect(result.notices).toEqual([
      { reason: 'no-lyrics', text: 'Intro' },
      { reason: 'no-lyrics', text: 'Instrumental' },
    ]);
  });

  it.each(['', '   ', '\n\n\r\n', '[Chorus]'])(
    'makes no sections from %j',
    (text) => {
      expect(importLyrics(text, four).sections).toEqual([]);
    },
  );

  it('loses no word of the paste', () => {
    const text = '[Verse 1]\nA b c\nd e f\ng\nh\ni\n\n[Chorus]\nj k\nl';
    const words = (value: string) => value.split(/\s+/u).filter(Boolean);
    const lyrics = importLyrics(text, { linesPerSlide: 2 })
      .sections.map((section) => section.lyrics)
      .join('\n');
    expect(words(lyrics)).toEqual(words(text.replace(/\[[^\]]+\]/gu, '')));
  });

  it('gives the same result every time', () => {
    const text = '[Verse]\na\nb\nc\n\n[Chorus]\nd\n\nChorus';
    expect(importLyrics(text, four)).toEqual(importLyrics(text, four));
  });
});

describe('isMetadataLine', () => {
  it.each([
    '© 2020',
    'Copyright 1999',
    'CCLI License 1',
    'Lyrics by A',
    'Words & Music by B',
  ])('recognises %s', (line) => expect(isMetadataLine(line)).toBe(true));
  it.each(['Copy the love', 'Music fills the air'])('leaves %s', (line) =>
    expect(isMetadataLine(line)).toBe(false),
  );
});

describe('longLinesOf', () => {
  it('flags lines that may wrap, counting characters not bytes', () => {
    const long = 'This line is certainly longer than forty characters';
    expect(longLinesOf(`Short\n${long}`)).toEqual([long]);
    expect(longLinesOf('주'.repeat(40))).toEqual([]);
  });
});

describe('stanzaBreaksFromHtml', () => {
  const plain = 'Line one\r\nLine two\r\nLine three\r\nLine four';

  it('adds the stanza breaks the HTML has, keeping the plain words', () => {
    expect(
      stanzaBreaksFromHtml(
        plain,
        '\n\nLine  one\nLine two\n\n\n\nLine three\nLine four\n\n',
      ),
    ).toBe('Line one\nLine two\n\nLine three\nLine four');
  });

  it('keeps a blank line made by two line breaks inside one block', () => {
    expect(
      stanzaBreaksFromHtml(
        plain,
        'Line one\nLine two\n\nLine three\nLine four',
      ),
    ).toBe('Line one\nLine two\n\nLine three\nLine four');
  });

  it('pastes the plain text when it already has a blank line', () => {
    expect(
      stanzaBreaksFromHtml('Line one\n\nLine two', 'Line one\n\nLine two'),
    ).toBeNull();
  });

  it('pastes the plain text when the HTML has no breaks', () => {
    expect(
      stanzaBreaksFromHtml(plain, 'Line one\nLine two\nLine three\nLine four'),
    ).toBeNull();
  });

  it('pastes the plain text when any line differs from the HTML', () => {
    expect(
      stanzaBreaksFromHtml(plain, 'Line one\nLine two\n\nLine 3\nLine four'),
    ).toBeNull();
    expect(
      stanzaBreaksFromHtml(plain, 'Line one\nLine two\n\nLine three'),
    ).toBeNull();
  });

  it('pastes the plain text when every block is a single line', () => {
    expect(
      stanzaBreaksFromHtml(
        plain,
        'Line one\n\nLine two\n\nLine three\n\nLine four',
      ),
    ).toBeNull();
  });
});

describe('repeat instructions', () => {
  const labelled = [
    '[Verse 1]',
    'First verse',
    '',
    '[Chorus]',
    'The chorus',
    '',
  ];

  it.each([
    'Repeat Chorus',
    'repeat the chorus',
    'Chorus again',
    '(Repeat Chorus)',
    '[Repeat chorus]',
    'Repeat C',
  ])('sings the named section again for “%s”, never as a lyric', (line) => {
    const result = importLyrics([...labelled, line].join('\n'), four);
    expect(result.sequence).toEqual(['paste-1', 'paste-2', 'paste-2']);
    expect(result.sections.map((section) => section.lyrics)).toEqual([
      'First verse',
      'The chorus',
    ]);
    expect(result.notices).toEqual([]);
  });

  it('repeats the section just sung for a bare “Repeat”, as often as asked', () => {
    for (const [line, times] of [
      ['Repeat', 1],
      ['(Repeat x2)', 2],
      ['Repeat 3x', 3],
    ] as const) {
      const result = importLyrics([...labelled, line].join('\n'), four);
      expect(result.sequence).toEqual([
        'paste-1',
        'paste-2',
        ...Array<string>(times).fill('paste-2'),
      ]);
    }
  });

  it('finds the chorus of an unlabelled paste once it has been sung twice', () => {
    const result = importLyrics(
      ['A verse', '', 'Holy, holy', '', 'Holy, holy', '', 'Repeat chorus'].join(
        '\n',
      ),
      four,
    );
    expect(result.sections.map((section) => section.kind)).toEqual([
      'verse',
      'chorus',
    ]);
    expect(result.sequence).toEqual([
      'paste-1',
      'paste-2',
      'paste-2',
      'paste-2',
    ]);
  });

  it('sets aside an instruction naming a section the paste does not have', () => {
    const result = importLyrics(
      [...labelled, 'Repeat the bridge'].join('\n'),
      four,
    );
    expect(result.sequence).toEqual(['paste-1', 'paste-2']);
    expect(result.notices).toEqual([
      { reason: 'no-section', text: 'Repeat the bridge' },
    ]);
  });

  it('starts a new section with the lyrics after an instruction', () => {
    const result = importLyrics(
      ['Verse 1:', 'First', 'Repeat', 'After it'].join('\n'),
      four,
    );
    expect(result.sections.map((section) => section.lyrics)).toEqual([
      'First',
      'After it',
    ]);
    expect(result.sequence).toEqual(['paste-1', 'paste-1', 'paste-2']);
  });

  it('leaves a lyric that only mentions repeating alone', () => {
    expect(parseRepeat('We repeat your name')).toBeNull();
    expect(parseRepeat('Again and again')).toBeNull();
    expect(parseRepeat('Repeat after me, Lord')).toBeNull();
  });
});

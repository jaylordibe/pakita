import type { SectionKind } from './song-sections';
import { kindName } from './song-sections';

// Turns pasted lyrics into a song's sections and sung order, without changing
// a word: it only decides where sections start and where slides break.
//
// A slide break is a blank line inside a section's lyrics, the one way Pakita
// marks slides (`splitIntoSlides`), so the editor and the projector need
// nothing new, and the operator moves a break by moving the blank line.

/** The longest paste accepted, in characters. */
export const MAX_PASTE_LENGTH = 50_000;

/**
 * The longest HTML copy of the clipboard read alongside its text, in
 * characters. A web page's copy carries markup and inline styles, several
 * times the text's length; a larger one is ignored and the text used alone.
 */
export const MAX_PASTE_HTML_LENGTH = 1_000_000;

/** The slide sizes offered, in lines; the default is 4. */
export const LINES_PER_SLIDE_CHOICES = [2, 3, 4, 6] as const;
export type LinesPerSlide = (typeof LINES_PER_SLIDE_CHOICES)[number];
export const DEFAULT_LINES_PER_SLIDE: LinesPerSlide = 4;

/**
 * A line longer than this may wrap on the projector. It is only a warning:
 * how much fits depends on the style, and the line is never changed.
 */
export const LONG_LINE_LENGTH = 40;

export interface ImportedSection {
  readonly key: string;
  readonly kind: SectionKind;
  readonly label: string;
  /** Slides separated by a blank line. */
  readonly lyrics: string;
}

/** Text that was not imported as lyrics, always shown to the operator. */
export interface ImportNotice {
  /**
   * `metadata`: a credit, licence or suggestions line. `no-lyrics`: a heading
   * with nothing under it to sing. `no-section`: an instruction to repeat a
   * section the paste does not have.
   */
  readonly reason: 'metadata' | 'no-lyrics' | 'no-section';
  readonly text: string;
}

export interface LyricsImport {
  readonly sections: readonly ImportedSection[];
  /** Section keys in sung order; a section sung again appears again. */
  readonly sequence: readonly string[];
  readonly notices: readonly ImportNotice[];
  /** The song's title, when the paste starts with one; never a lyric. */
  readonly title: string | null;
}

export interface ImportOptions {
  readonly linesPerSlide: number;
  /**
   * Keep credit and copyright lines, and a lyrics site's "You might also
   * like" list, as lyrics instead of setting them aside.
   */
  readonly keepsMetadata?: boolean;
}

interface HeaderName {
  readonly kind: SectionKind;
  readonly name: string;
}

// Words that open a section, written in full. Kinds the API has map to that
// kind; any other becomes a custom section named as written.
const SECTION_WORDS: Readonly<Record<string, HeaderName>> = {
  verse: { kind: 'verse', name: 'Verse' },
  chorus: { kind: 'chorus', name: 'Chorus' },
  bridge: { kind: 'bridge', name: 'Bridge' },
  intro: { kind: 'intro', name: 'Intro' },
  outro: { kind: 'outro', name: 'Outro' },
  ending: { kind: 'outro', name: 'Ending' },
  prechorus: { kind: 'custom', name: 'Pre-Chorus' },
  postchorus: { kind: 'custom', name: 'Post-Chorus' },
  refrain: { kind: 'custom', name: 'Refrain' },
  tag: { kind: 'custom', name: 'Tag' },
  interlude: { kind: 'custom', name: 'Interlude' },
  instrumental: { kind: 'custom', name: 'Instrumental' },
};

// Short forms, recognised only in brackets or before a colon ("[V1]", "C:"),
// where they cannot be an ordinary lyric line.
const SHORT_WORDS: Readonly<Record<string, HeaderName>> = {
  v: SECTION_WORDS['verse']!,
  c: SECTION_WORDS['chorus']!,
  b: SECTION_WORDS['bridge']!,
  pc: SECTION_WORDS['prechorus']!,
};

const WORD = String.raw`(pre[- ]?chorus|post[- ]?chorus|verse|chorus|bridge|intro|outro|ending|refrain|tag|interlude|instrumental|pc|v|c|b)`;
// "1", "2", "x2", "2x", "(x2)", "×2": a number and/or how many times it is sung.
const NUMBER = String.raw`(?:\s*(\d{1,2}))?`;
const TIMES = String.raw`(?:\s*\(?\s*(?:[x×]\s*(\d)|(\d)\s*[x×])\s*\)?)?`;
const BRACKETED = new RegExp(
  String.raw`^[[({]\s*${WORD}${NUMBER}${TIMES}\s*:?\s*[\])}]\s*$`,
  'iu',
);
const WITH_COLON = new RegExp(
  String.raw`^${WORD}${NUMBER}${TIMES}\s*:\s*(.*)$`,
  'iu',
);
const ALONE = new RegExp(String.raw`^${WORD}${NUMBER}${TIMES}$`, 'iu');

interface Header {
  readonly kind: SectionKind;
  readonly label: string;
  readonly baseName: string;
  readonly times: number;
  /** Lyrics written on the header's own line, after a colon. */
  readonly firstLine: string | null;
}

/** Reads a line that is only a section heading, or returns null. */
export function parseHeader(line: string): Header | null {
  const bracketed = BRACKETED.exec(line);
  const withColon = bracketed ? null : WITH_COLON.exec(line);
  const alone = bracketed || withColon ? null : ALONE.exec(line);
  const match = bracketed ?? withColon ?? alone;
  if (!match) return null;
  const word = match[1]!.toLowerCase().replace(/[- ]/gu, '');
  // A bare short form ("C", "B 2") is too likely to be a lyric, unless it
  // says how often it is sung ("C x2").
  const isCounted = match[3] !== undefined || match[4] !== undefined;
  const named =
    SECTION_WORDS[word] ??
    (alone && !isCounted ? undefined : SHORT_WORDS[word]);
  if (!named) return null;
  const number = match[2];
  const times = Number(match[3] ?? match[4] ?? 1);
  const rest = withColon ? (match[5] ?? '').trim() : '';
  return {
    kind: named.kind,
    label: number ? `${named.name} ${number}` : named.name,
    baseName: named.name,
    times: Math.max(1, times),
    firstLine: rest === '' ? null : rest,
  };
}

// "Repeat", "Repeat chorus", "Repeat the bridge x2", "Chorus again",
// "(Repeat)", "[Repeat Chorus 2x]": an instruction to sing a section again,
// never a lyric. Alone on its line, like a heading.
const REPEAT = new RegExp(
  String.raw`^[[({]?\s*(?:repeat(?:\s+(?:the\s+)?${WORD}${NUMBER})?|${WORD}${NUMBER}\s+again)${TIMES}\s*:?\s*[\])}]?$`,
  'iu',
);

interface Repeat {
  /** The section named ("Chorus", "Verse 2"); null: the one just sung. */
  readonly label: string | null;
  readonly baseName: string | null;
  readonly kind: SectionKind | null;
  readonly times: number;
  /** The line as written, for a notice when nothing matches. */
  readonly text: string;
}

/** Reads a line that is only an instruction to repeat, or returns null. */
export function parseRepeat(line: string): Repeat | null {
  const match = REPEAT.exec(line);
  if (!match) return null;
  // The section word: after "repeat" (groups 1–2) or before "again" (3–4).
  const word = (match[1] ?? match[3])?.toLowerCase().replace(/[- ]/gu, '');
  const number = match[2] ?? match[4];
  const times = Math.max(1, Number(match[5] ?? match[6] ?? 1));
  if (word === undefined) {
    return { label: null, baseName: null, kind: null, times, text: line };
  }
  const named =
    SECTION_WORDS[word] ?? (match[1] ? SHORT_WORDS[word] : undefined);
  if (!named) return null;
  return {
    label: number ? `${named.name} ${number}` : named.name,
    baseName: named.name,
    kind: named.kind,
    times,
    text: line,
  };
}

// Credit and licence lines, as lyrics sites and CCLI SongSelect copy them.
// The last alternative is SongSelect's author list ("A | B"), and only ever
// matches at the very start or end of a paste (takeMetadata).
const METADATA = new RegExp(
  String.raw`^(?:©|\(c\)\s|copyright\b|ccli\b|all rights reserved|public domain$|for use solely with\b|(?:words|lyrics|music|words\s*(?:and|&)\s*music)\s+by\b|written\s+by\b|composed\s+by\b|\S.*\s\|\s.*\S$)`,
  'iu',
);

/** Whether a line is a credit or copyright line rather than a lyric. */
export function isMetadataLine(line: string): boolean {
  return METADATA.test(line);
}

/**
 * Line endings to "\n", each line trimmed, runs of blank lines to one, and
 * invisible marks a paste can carry (byte-order mark, zero-width space)
 * removed. Words, punctuation, case and letters are kept as they are.
 */
export function normalizeLyrics(text: string): string[] {
  const lines = text
    .normalize('NFC')
    .replace(/\r\n?|[\u2028\u2029]/gu, '\n')
    .replace(/[\uFEFF\u200B]/gu, '')
    .replace(/\u00A0/gu, ' ')
    .split('\n')
    .map((line) => line.trim());
  const kept: string[] = [];
  for (const line of lines) {
    if (line === '' && (kept.length === 0 || kept.at(-1) === '')) continue;
    kept.push(line);
  }
  while (kept.at(-1) === '') kept.pop();
  return kept;
}

/**
 * Cuts lyrics into slides of at most `linesPerSlide` lines, and at most
 * `linesPerSlide` × `LONG_LINE_LENGTH` characters, so long lines get fewer
 * per slide and stay large on screen. Each stanza takes the fewest slides
 * that fit, its lines shared evenly (the earlier slides take any extra), so
 * no slide is left with a stray line. A blank line the lyrics already have
 * stays a break; a line is never split; no slide is empty.
 */
export function paginate(
  lines: readonly string[],
  linesPerSlide: number,
): string {
  const size = Math.max(1, Math.floor(linesPerSlide));
  const budget = size * LONG_LINE_LENGTH;
  const slides: string[] = [];
  let block: string[] = [];
  const flush = (): void => {
    if (block.length > 0) slides.push(...splitEvenly(block, size, budget));
    block = [];
  };
  for (const line of lines) {
    if (line === '') flush();
    else block.push(line);
  }
  flush();
  return slides.join('\n\n');
}

const lengthOf = (line: string) => [...line].length;

/** A stanza in the fewest even slides within both limits. */
function splitEvenly(
  stanza: readonly string[],
  size: number,
  budget: number,
): string[] {
  for (
    let count = Math.ceil(stanza.length / size);
    count < stanza.length;
    count += 1
  ) {
    const slides = evenSlides(stanza, count);
    const fits = slides.every(
      (slide) =>
        slide.length <= size &&
        (slide.length === 1 ||
          slide.reduce((total, line) => total + lengthOf(line), 0) <= budget),
    );
    if (fits) return slides.map((slide) => slide.join('\n'));
  }
  return stanza.map((line) => line);
}

/** The lines in `count` consecutive slides, the earlier ones a line longer. */
function evenSlides(stanza: readonly string[], count: number): string[][] {
  const base = Math.floor(stanza.length / count);
  const extra = stanza.length % count;
  const slides: string[][] = [];
  let start = 0;
  for (let index = 0; index < count; index += 1) {
    const length = base + (index < extra ? 1 : 0);
    slides.push(stanza.slice(start, start + length));
    start += length;
  }
  return slides;
}

/** The lines of some lyrics that may wrap on the projector. */
export function longLinesOf(lyrics: string): string[] {
  return lyrics
    .split('\n')
    .filter((line) => [...line].length > LONG_LINE_LENGTH);
}

interface Block {
  readonly header: Header | null;
  readonly lines: string[];
  /** An instruction to sing a section again: no lyrics of its own. */
  readonly repeat?: Repeat;
}

/** Sets aside credit and copyright lines at the very start and end only. */
function takeMetadata(lines: string[], notices: ImportNotice[]): string[] {
  let start = 0;
  let end = lines.length;
  const atStart: string[] = [];
  const atEnd: string[] = [];
  while (
    start < end &&
    (lines[start] === '' || isMetadataLine(lines[start]!))
  ) {
    if (lines[start] !== '') atStart.push(lines[start]!);
    start += 1;
  }
  while (
    end > start &&
    (lines[end - 1] === '' || isMetadataLine(lines[end - 1]!))
  ) {
    if (lines[end - 1] !== '') atEnd.unshift(lines[end - 1]!);
    end -= 1;
  }
  for (const text of [...atStart, ...atEnd]) {
    notices.push({ reason: 'metadata', text });
  }
  return lines.slice(start, end);
}

// A lyrics website's "You might also like" list of other songs, copied with
// the lyrics: on a line of its own, or stuck to the end of a lyric line.
const SUGGESTIONS = /^(.*\S)?You might also like$/u;

/**
 * Sets aside a "You might also like" line and the suggested songs under it,
 * up to the next blank line or heading. A lyric it was stuck to is kept.
 */
function takeSuggestions(
  lines: readonly string[],
  notices: ImportNotice[],
): string[] {
  const kept: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const match = SUGGESTIONS.exec(lines[index]!);
    if (!match) {
      kept.push(lines[index]!);
      continue;
    }
    if (match[1]) kept.push(match[1]);
    notices.push({ reason: 'metadata', text: 'You might also like' });
    while (
      index + 1 < lines.length &&
      lines[index + 1] !== '' &&
      parseHeader(lines[index + 1]!) === null
    ) {
      index += 1;
      notices.push({ reason: 'metadata', text: lines[index]! });
    }
  }
  return kept;
}

function trimBlank(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start] === '') start += 1;
  while (end > start && lines[end - 1] === '') end -= 1;
  return lines.slice(start, end);
}

/** Splits the lines into blocks: at headings, or else at blank lines. */
function toBlocks(lines: readonly string[]): Block[] {
  const repeats = lines.map(parseRepeat);
  const headers = lines.map((line, index) =>
    repeats[index] ? null : parseHeader(line),
  );
  if (headers.every((header) => header === null)) {
    const blocks: Block[] = [];
    let current: string[] = [];
    const flush = (): void => {
      if (current.length > 0) blocks.push({ header: null, lines: current });
      current = [];
    };
    [...lines, ''].forEach((line, index) => {
      const repeat = repeats[index];
      if (repeat) {
        flush();
        blocks.push({ header: null, lines: [], repeat });
      } else if (line !== '') current.push(line);
      else flush();
    });
    return blocks;
  }
  const blocks: Block[] = [];
  let current: Block = { header: null, lines: [] };
  lines.forEach((line, index) => {
    const header = headers[index];
    const repeat = repeats[index];
    if (repeat) {
      // Lyrics after it, until the next heading, are a section of their own.
      blocks.push(current, { header: null, lines: [], repeat });
      current = { header: null, lines: [] };
      return;
    }
    if (!header) {
      current.lines.push(line);
      return;
    }
    blocks.push(current);
    current = {
      header,
      lines: header.firstLine === null ? [] : [header.firstLine],
    };
  });
  blocks.push(current);
  return blocks
    .map((block) => ({ ...block, lines: trimBlank(block.lines) }))
    .filter(
      (block) =>
        block.header !== null || block.repeat || block.lines.length > 0,
    );
}

interface Draft {
  key: string;
  kind: SectionKind;
  label: string;
  baseName: string;
  lines: string[];
  /** Named by the paste ("[Chorus]"), not given a name by the importer. */
  isLabelled: boolean;
}

const sameLines = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((line, index) => line === b[index]);
const withoutBreaks = (lines: readonly string[]) =>
  lines.filter((line) => line !== '');

/** Reads pasted lyrics into sections, their sung order and what was left out. */
export function importLyrics(
  text: string,
  options: ImportOptions,
): LyricsImport {
  const notices: ImportNotice[] = [];
  const normalized = normalizeLyrics(text);
  // Keeping the listed lines as lyrics keeps the credits and suggestions;
  // the first line is still read as the title.
  const { title, lines } = takeTitle(
    options.keepsMetadata
      ? normalized
      : takeMetadata(takeSuggestions(normalized, notices), notices),
  );

  const drafts: Draft[] = [];
  const sequence: string[] = [];
  const sing = (key: string, times: number): void => {
    for (let count = 0; count < times; count += 1) sequence.push(key);
  };

  for (const { header, lines: blockLines, repeat } of toBlocks(lines)) {
    if (repeat) {
      const named = repeat.label?.toLowerCase();
      const target =
        named === undefined
          ? drafts.find((draft) => draft.key === sequence.at(-1))
          : (drafts.find((draft) => draft.label.toLowerCase() === named) ??
            drafts.findLast(
              (draft) =>
                draft.baseName === repeat.baseName ||
                (repeat.kind !== 'custom' && draft.kind === repeat.kind),
            ));
      if (target) sing(target.key, repeat.times);
      else notices.push({ reason: 'no-section', text: repeat.text });
      continue;
    }
    const words = withoutBreaks(blockLines);
    if (header && words.length === 0) {
      // "[Chorus]" with nothing under it: sing that section again.
      const label = header.label.toLowerCase();
      const earlier =
        drafts.find((draft) => draft.label.toLowerCase() === label) ??
        drafts.findLast(
          (draft) => draft.isLabelled && draft.baseName === header.baseName,
        );
      if (earlier) sing(earlier.key, header.times);
      else notices.push({ reason: 'no-lyrics', text: header.label });
      continue;
    }
    const same = drafts.find(
      (draft) =>
        sameLines(withoutBreaks(draft.lines), words) &&
        (!header || draft.kind === header.kind),
    );
    if (same) {
      // Unnamed lyrics sung again are the chorus.
      if (!header && !same.isLabelled && same.kind === 'verse') {
        same.kind = 'chorus';
        same.label = kindName('chorus');
        same.baseName = kindName('chorus');
      }
      sing(same.key, header?.times ?? 1);
      continue;
    }
    const draft: Draft = {
      key: `paste-${drafts.length + 1}`,
      kind: header?.kind ?? 'verse',
      label: header?.label ?? kindName('verse'),
      baseName: header?.baseName ?? kindName('verse'),
      lines: blockLines,
      isLabelled: header !== null,
    };
    drafts.push(draft);
    sing(draft.key, header?.times ?? 1);
  }

  return {
    sections: drafts.map(({ key, kind, label, lines: draftLines }) => ({
      key,
      kind,
      label,
      lyrics: paginate(draftLines, options.linesPerSlide),
    })),
    sequence,
    notices,
    title,
  };
}

// The longest first line read as a title; a longer one is a lyric.
const MAX_TITLE_LENGTH = 60;

/**
 * A title on the paste's first line, as SongSelect, lyrics sites and most
 * documents put it: one line on its own, then a blank line, then either a
 * heading or a stanza of more than one line. A site's "… Lyrics" suffix is
 * dropped from it.
 */
function takeTitle(lines: string[]): { title: string | null; lines: string[] } {
  const [first, gap, next, after] = lines;
  const isTitle =
    first !== undefined &&
    gap === '' &&
    next !== undefined &&
    lengthOf(first) <= MAX_TITLE_LENGTH &&
    parseHeader(first) === null &&
    parseRepeat(first) === null &&
    (parseHeader(next) !== null || (after !== undefined && after !== ''));
  if (!isTitle) return { title: null, lines };
  return {
    title: first.replace(/\s+lyrics$/iu, '') || first,
    lines: lines.slice(2),
  };
}

const comparable = (line: string) => line.replace(/\s+/gu, ' ');

/**
 * The stanza breaks a web page shows but its plain-text copy loses. Pages
 * such as Google's lyrics panel put each stanza in its own block, spaced
 * apart by style alone, so the copied text runs every line together; the
 * HTML copy keeps the blocks. `htmlText` is that HTML read as text (a line
 * per line break, a blank line between blocks).
 *
 * Returns the plain text with a blank line wherever the HTML breaks a
 * stanza, or null to paste the plain text as it is: when it already has a
 * blank line, when the HTML's lines differ from it in any word, or when
 * every block is one line (a document that makes each line a paragraph).
 * The words always come from the plain text.
 */
export function stanzaBreaksFromHtml(
  plain: string,
  htmlText: string,
): string | null {
  const plainLines = normalizeLyrics(plain);
  if (plainLines.includes('')) return null;
  const htmlLines = normalizeLyrics(htmlText);
  const htmlWords = withoutBreaks(htmlLines);
  if (
    htmlWords.length !== plainLines.length ||
    htmlWords.length === htmlLines.length ||
    !htmlWords.every(
      (line, index) => comparable(line) === comparable(plainLines[index]!),
    )
  ) {
    return null;
  }
  const isOneLineEach = htmlLines.every(
    (line, index) =>
      line === '' ||
      ((index === 0 || htmlLines[index - 1] === '') &&
        (index === htmlLines.length - 1 || htmlLines[index + 1] === '')),
  );
  if (isOneLineEach) return null;
  let next = 0;
  return htmlLines
    .map((line) => (line === '' ? '' : plainLines[next++]!))
    .join('\n');
}

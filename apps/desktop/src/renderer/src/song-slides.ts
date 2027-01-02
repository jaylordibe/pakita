import {
  type SlideStyle,
  type SongSectionKind,
  splitIntoSlides,
} from '../../shared/slides';
import { parseHeader } from '../../shared/lyrics-import';
import { kindName } from '../../shared/song-sections';

// The song editor works as a presentation editor does: a song is a list of
// slides, each standing on its own, in the order they are sung. A song is
// stored as parts (sections, each a run of slides) and the order they are
// sung in (arrangements, which may sing a part twice). These turn one into
// the other: a part becomes its slides, once per time it is sung; on save,
// neighbouring slides of the same part name and kind become one part, and a
// part identical to another is stored once and sung twice.

/** One slide in the editor. */
export interface EditorSlide {
  /** Identifies the slide while it is edited; never stored. */
  readonly uid: string;
  /** The part of the song it belongs to, e.g. "Chorus". */
  label: string;
  kind: SongSectionKind;
  text: string;
  style: SlideStyle | null;
  /** One press, while the song is live, shows this slide. */
  shortcutKey: string | null;
}

/** One version of the song (an arrangement): its own list of slides. */
export interface EditorVersion {
  name: string;
  slides: EditorSlide[];
}

/** A part as the server sends it, or as pasted lyrics are read. */
export interface SourcePart {
  readonly key: string;
  readonly kind: SongSectionKind;
  readonly label: string;
  readonly lyrics: string;
  readonly slideStyles?: ReadonlyArray<SlideStyle | null>;
  readonly slideShortcutKeys?: ReadonlyArray<string | null>;
}

let uidCount = 0;
export const nextSlideUid = (): string => `slide-${(uidCount += 1)}`;

/** A new, empty slide in the given part. */
export function blankSlide(label: string, kind: SongSectionKind): EditorSlide {
  return {
    uid: nextSlideUid(),
    label,
    kind,
    text: '',
    style: null,
    shortcutKey: null,
  };
}

/** The slides of a version: every part's slides, each time it is sung. */
export function slidesInOrder(
  parts: readonly SourcePart[],
  order: readonly string[],
): EditorSlide[] {
  const byKey = new Map(parts.map((part) => [part.key, part]));
  return order.flatMap((key) => {
    const part = byKey.get(key);
    if (!part) return [];
    return splitIntoSlides(part.lyrics).map((text, index) => ({
      uid: nextSlideUid(),
      label: part.label,
      kind: part.kind,
      text,
      style: part.slideStyles?.[index] ?? null,
      shortcutKey: part.slideShortcutKeys?.[index] ?? null,
    }));
  });
}

/** A slide's words as stored: a blank line inside would make two slides. */
export function wordsOf(text: string): string {
  return text.replace(/\n[ \t]*\n+/g, '\n').trim();
}

/** The same words in the same part: a repeat of the slide. */
export function isCopyOf(slide: EditorSlide, other: EditorSlide): boolean {
  return (
    slide.uid !== other.uid &&
    slide.kind === other.kind &&
    slide.label.trim() === other.label.trim() &&
    wordsOf(slide.text) === wordsOf(other.text)
  );
}

export interface SongContent {
  readonly sections: Array<{
    key: string;
    kind: SongSectionKind;
    label: string;
    lyrics: string;
    slideStyles: Array<SlideStyle | null>;
    slideShortcutKeys: Array<string | null>;
  }>;
  readonly arrangements: Array<{
    name: string;
    isDefault: boolean;
    sectionKeys: string[];
  }>;
  /** Keys that would show two different slides: to fix before saving. */
  readonly duplicateKeys: string[];
}

/**
 * The parts and orders that store these versions. The default version is
 * read first, so the parts are listed as it sings them.
 */
export function songContentOf(
  versions: readonly EditorVersion[],
  defaultIndex: number,
): SongContent {
  const sections: SongContent['sections'] = [];
  const keyByContent = new Map<string, string>();
  const orders: string[][] = versions.map(() => []);
  const reading = [
    defaultIndex,
    ...versions
      .map((_, index) => index)
      .filter((index) => index !== defaultIndex),
  ];
  for (const versionIndex of reading) {
    const version = versions[versionIndex];
    if (!version) continue;
    for (const run of runsOf(version.slides)) {
      const label = run[0]!.label.trim() || kindName(run[0]!.kind);
      const kind = run[0]!.kind;
      const part = {
        kind,
        label,
        lyrics: run.map((slide) => wordsOf(slide.text)).join('\n\n'),
        // Plain copies: the editor's are reactive, which IPC cannot send.
        slideStyles: run.map((slide) => plainStyle(slide.style)),
        slideShortcutKeys: run.map((slide) => slide.shortcutKey),
      };
      const content = JSON.stringify(part);
      let key = keyByContent.get(content);
      if (!key) {
        key = `part-${sections.length + 1}`;
        keyByContent.set(content, key);
        sections.push({ key, ...part });
      }
      orders[versionIndex]!.push(key);
    }
  }
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const section of sections) {
    for (const key of section.slideShortcutKeys) {
      if (key === null) continue;
      if (seen.has(key)) duplicates.add(key);
      seen.add(key);
    }
  }
  return {
    sections,
    arrangements: versions.map((version, index) => ({
      name: version.name.trim(),
      isDefault: index === defaultIndex,
      sectionKeys: orders[index]!,
    })),
    duplicateKeys: [...duplicates],
  };
}

/**
 * A version's slides as one text, to edit the whole song at once: each part
 * opens with its name in brackets, and a blank line starts the next slide.
 * A song opening with a plain "Verse" (what an untagged slide is) does not say
 * so: lyrics before any name are read back into that first part.
 */
export function lyricsTextOf(slides: readonly EditorSlide[]): string {
  return runsOf(slides)
    .map((run, index) => {
      const first = run[0]!;
      const name = partName(first);
      const isUntagged =
        index === 0 && first.kind === 'verse' && name === kindName('verse');
      const words = run.map((slide) => wordsOf(slide.text)).join('\n\n');
      return (isUntagged ? words : `[${name}]\n${words}`).trim();
    })
    .join('\n\n');
}

const BRACKETED_NAME = /^\[([^\]]+)\]$/u;

/**
 * The slides a song's text describes (see `lyricsTextOf`): a line in
 * brackets starts a part of that name, a blank line the next slide. Each
 * slide keeps the look and shortcut key of the slide at its place before
 * (the same part, sung the same time, at the same position), so changing a
 * slide's words keeps them. A part's kind is the kind it had, else the one
 * its name says ("Chorus 2"), else custom.
 */
export function slidesFromLyricsText(
  text: string,
  previous: readonly EditorSlide[],
): EditorSlide[] {
  const before = new Map<string, EditorSlide[]>();
  const kindByName = new Map<string, SongSectionKind>();
  const occurrences = new Map<string, number>();
  const placeOf = (name: string): string => {
    const lower = name.toLowerCase();
    const occurrence = occurrences.get(lower) ?? 0;
    occurrences.set(lower, occurrence + 1);
    return `${lower}#${occurrence}`;
  };
  for (const run of runsOf(previous)) {
    const name = partName(run[0]!);
    kindByName.set(name.toLowerCase(), run[0]!.kind);
    before.set(placeOf(name), run);
  }
  occurrences.clear();

  const first = previous[0];
  const parts: Array<{ name: string; slides: string[][] }> = [];
  let part: (typeof parts)[number] | null = null;
  let lines: string[] = [];
  const endSlide = (): void => {
    if (lines.length === 0) return;
    if (!part) {
      part = { name: first ? partName(first) : kindName('verse'), slides: [] };
      parts.push(part);
    }
    part.slides.push(lines);
    lines = [];
  };
  for (const raw of text.replace(/\r\n?/gu, '\n').split('\n')) {
    const line = raw.trim();
    const named = BRACKETED_NAME.exec(line)?.[1]?.trim();
    if (named) {
      endSlide();
      part = { name: named, slides: [] };
      parts.push(part);
    } else if (line === '') {
      endSlide();
    } else {
      lines.push(line);
    }
  }
  endSlide();

  return parts.flatMap(({ name, slides }) => {
    if (slides.length === 0) return [];
    const kind =
      kindByName.get(name.toLowerCase()) ??
      parseHeader(`[${name}]`)?.kind ??
      'custom';
    const had = before.get(placeOf(name)) ?? [];
    return slides.map((slideLines, position) => ({
      uid: nextSlideUid(),
      label: name,
      kind,
      text: slideLines.join('\n'),
      style: had[position]?.style ?? null,
      shortcutKey: had[position]?.shortcutKey ?? null,
    }));
  });
}

/** A part's name as the operator sees it. */
function partName(slide: EditorSlide): string {
  return slide.label.trim() || kindName(slide.kind);
}

/** A slide's style as a plain object, or null when it sets nothing. */
export function plainStyle(style: SlideStyle | null): SlideStyle | null {
  if (!style) return null;
  const plain: SlideStyle = {
    ...style,
    ...(style.textBox && { textBox: { ...style.textBox } }),
  };
  return Object.keys(plain).length > 0 ? plain : null;
}

/**
 * Neighbouring slides of the same part name and kind: one part each. A slide
 * that repeats its part's first slide starts the part again (a chorus sung
 * twice in a row is two of the same part, not one twice as long).
 */
function runsOf(slides: readonly EditorSlide[]): EditorSlide[][] {
  const runs: EditorSlide[][] = [];
  for (const slide of slides) {
    const first = runs.at(-1)?.[0];
    if (
      first &&
      first.kind === slide.kind &&
      first.label.trim() === slide.label.trim() &&
      !isCopyOf(slide, first)
    ) {
      runs.at(-1)!.push(slide);
    } else {
      runs.push([slide]);
    }
  }
  return runs;
}

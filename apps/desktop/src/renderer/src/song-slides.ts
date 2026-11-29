import {
  type SlideLayout,
  type SongSectionKind,
  splitIntoSlides,
} from '../../shared/slides';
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
  themeId: string | null;
  layout: SlideLayout | null;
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
  readonly slideThemeIds?: ReadonlyArray<string | null>;
  readonly slideLayouts?: ReadonlyArray<SlideLayout | null>;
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
    themeId: null,
    layout: null,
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
      themeId: part.slideThemeIds?.[index] ?? null,
      layout: part.slideLayouts?.[index] ?? null,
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
    slideThemeIds: Array<string | null>;
    slideLayouts: Array<SlideLayout | null>;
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
        slideThemeIds: run.map((slide) => slide.themeId),
        // Plain copies: the editor's are reactive, which IPC cannot send.
        slideLayouts: run.map((slide) =>
          slide.layout
            ? {
                textBox: { ...slide.layout.textBox },
                textAlign: slide.layout.textAlign,
              }
            : null,
        ),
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

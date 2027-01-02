import { apiConstraints } from './api/constraints';
import type { components } from './api/openapi';
import type { ThemeLook } from './theme-look';

export type Song = components['schemas']['SongResponseDto'];
export type SongSectionKind = Song['sections'][number]['kind'];
/**
 * How a slide looks where it differs from its song's style: any of a
 * style's settings. What is drawn under it is chosen live.
 */
export type SlideStyle = components['schemas']['SlideStyleDto'];

/** One screen of text on the projector. */
export interface Slide {
  /** The section it comes from, e.g. "Chorus" — shown to the operator only. */
  readonly sectionLabel: string;
  /** A song section's kind (verse, chorus…), which the operator sees as its colour. */
  readonly sectionKind?: SongSectionKind;
  readonly text: string;
  /** Shown small beneath the text, e.g. a Bible reference and attribution. */
  readonly caption?: string;
  /** For a Bible verse: which one, so the Bible page can follow what is live. */
  readonly verse?: SlideVerse;
  /** For a song's slide: which one, so it can be opened to edit. */
  readonly song?: SlideSong;
  /** The first slide of a section as sung (a section sung twice starts twice). */
  readonly isSectionStart: boolean;
  /** The first slide of a song or passage, which a playlist deck joins up. */
  readonly isItemStart: boolean;
  /**
   * Its song's style, or the Bible's default, resolved from the laptop's
   * copy when the presentation starts; absent before then.
   */
  readonly look?: ThemeLook;
  /** How the slide looks where it differs from that. */
  readonly style?: SlideStyle;
  /** The key that shows this slide while its song is live; absent: none. */
  readonly shortcutKey?: string;
}

/**
 * The keys a slide can be given — 1–9, 0 and the letters but B and T, which
 * the live controls use — as the API publishes them.
 */
export const SHORTCUT_KEY = new RegExp(
  apiConstraints.SongSectionInputDto.slideShortcutKeys.itemPattern,
);

/**
 * How a live slide is drawn: its song's or the Bible's style (the presentation's
 * when the slide carries none), with the slide's own style over it.
 */
export function lookOfSlide(
  state: { readonly look: ThemeLook },
  slide: Slide | undefined,
): ThemeLook {
  return withStyle(slide?.look ?? state.look, slide?.style);
}

/** A look with a slide's own style over it, where the slide sets one. */
export function withStyle(
  look: ThemeLook,
  style: SlideStyle | null | undefined,
): ThemeLook {
  if (!style) return look;
  return {
    ...look,
    ...(style.font !== undefined && { font: style.font }),
    ...(style.textScale !== undefined && { textScale: style.textScale }),
    ...(style.textColor !== undefined && { textColor: style.textColor }),
    ...(style.textAlign !== undefined && { textAlign: style.textAlign }),
    ...(style.textBox !== undefined && { textBox: style.textBox }),
  };
}

export interface SlideSong {
  readonly id: string;
  /** By name: an upload gives arrangements new ids. */
  readonly arrangementName: string;
  /** Its place among the arrangement's slides. */
  readonly position: number;
}

export interface SlideVerse {
  readonly translationId: string;
  readonly bookCode: string;
  readonly chapter: number;
  /** The verses on the slide, in order (one chapter; gaps possible). */
  readonly verses: readonly number[];
}

/**
 * Splits a section's lyrics into slides: a blank line starts a new slide.
 * Line endings were normalised by the server; surrounding blank lines and
 * whitespace-only lines are ignored.
 */
export function splitIntoSlides(lyrics: string): string[] {
  return lyrics
    .split(/\n[ \t]*\n/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);
}

/**
 * The slides of one arrangement of a song, in presentation order. Returns
 * null when the arrangement does not belong to the song (a stale reference).
 */
export function buildSongSlides(
  song: Song,
  arrangementId?: string,
): Slide[] | null {
  const arrangement = arrangementId
    ? song.arrangements.find((candidate) => candidate.id === arrangementId)
    : song.arrangements.find((candidate) => candidate.isDefault);
  if (!arrangement) {
    return null;
  }
  const sectionsById = new Map(
    song.sections.map((section) => [section.id, section]),
  );
  const slides: Slide[] = [];
  for (const sectionId of arrangement.sectionIds) {
    const section = sectionsById.get(sectionId);
    if (!section) {
      return null;
    }
    splitIntoSlides(section.lyrics).forEach((text, position) => {
      slides.push({
        sectionLabel: section.label,
        sectionKind: section.kind,
        text,
        song: {
          id: song.id,
          arrangementName: arrangement.name,
          position: slides.length,
        },
        isSectionStart: position === 0,
        isItemStart: slides.length === 0,
        ...(section.slideStyles[position]
          ? { style: section.slideStyles[position] }
          : {}),
        ...(section.slideShortcutKeys[position]
          ? { shortcutKey: section.slideShortcutKeys[position] }
          : {}),
      });
    });
  }
  return slides;
}

export interface PassageVerse {
  readonly chapter: number;
  readonly verse: number;
  readonly text: string;
}

/**
 * "John 3:16", "John 3:16–18", "John 3:16–4:2", or with gaps in one chapter
 * "John 3:16–18, 20".
 */
export function formatReference(
  bookName: string,
  verses: readonly PassageVerse[],
): string {
  const first = verses[0];
  const last = verses.at(-1);
  if (!first || !last) return bookName;
  if (first.chapter !== last.chapter) {
    return `${bookName} ${first.chapter}:${first.verse}–${last.chapter}:${last.verse}`;
  }
  // Runs of consecutive verses: 16–18, 20.
  const runs: Array<[number, number]> = [];
  for (const { verse } of verses) {
    const run = runs.at(-1);
    if (run && verse === run[1] + 1) run[1] = verse;
    else runs.push([verse, verse]);
  }
  const numbers = runs
    .map(([low, high]) => (low === high ? `${low}` : `${low}–${high}`))
    .join(', ');
  return `${bookName} ${first.chapter}:${numbers}`;
}

/**
 * A passage's slides, one per group of verses (each group within one
 * chapter), each verse numbered inline, each slide captioned with its
 * reference and the translation's attribution (which its licence may require
 * on screen). However many verses a slide holds, its text shrinks to fit the
 * Bible style's box, as every slide's does.
 */
export function buildPassageSlides(
  translation: { readonly id: string; readonly attribution: string },
  book: { readonly code: string; readonly name: string },
  groups: ReadonlyArray<readonly PassageVerse[]>,
): Slide[] {
  return groups.flatMap((group, position) => {
    const first = group[0];
    if (!first) return [];
    const reference = formatReference(book.name, group);
    // A passage is one section: its first slide.
    return [
      {
        isSectionStart: position === 0,
        isItemStart: position === 0,
        sectionLabel: reference,
        text: group.map((verse) => `${verse.verse} ${verse.text}`).join(' '),
        caption: `${reference} · ${translation.attribution}`,
        verse: {
          translationId: translation.id,
          bookCode: book.code,
          chapter: first.chapter,
          verses: group.map((verse) => verse.verse),
        },
      },
    ];
  });
}

/** One verse a slide: a reading in a playlist. */
export const oneVerseEach = (
  verses: readonly PassageVerse[],
): PassageVerse[][] => verses.map((verse) => [verse]);

/**
 * A chapter as read from verses chosen in it: the chosen verses together on
 * one slide, and the rest of the chapter in steps of as many verses — before
 * them counting back from them, after them counting on — so Previous and Next
 * read on in the same rhythm. Verses left out between chosen ones are not
 * shown. `chosenAt` is the slide of the chosen verses.
 */
export function groupAroundChosen(
  chapter: readonly PassageVerse[],
  chosen: ReadonlySet<number>,
): { groups: PassageVerse[][]; chosenAt: number } {
  const picked = chapter.filter((verse) => chosen.has(verse.verse));
  const first = picked[0];
  const last = picked.at(-1);
  if (!first || !last) return { groups: oneVerseEach(chapter), chosenAt: 0 };
  const size = picked.length;
  const before = chapter.filter((verse) => verse.verse < first.verse);
  const after = chapter.filter((verse) => verse.verse > last.verse);
  const groupsBefore: PassageVerse[][] = [];
  for (let end = before.length; end > 0; end -= size) {
    groupsBefore.unshift(before.slice(Math.max(0, end - size), end));
  }
  const groupsAfter: PassageVerse[][] = [];
  for (let start = 0; start < after.length; start += size) {
    groupsAfter.push(after.slice(start, start + size));
  }
  return {
    groups: [...groupsBefore, picked, ...groupsAfter],
    chosenAt: groupsBefore.length,
  };
}

/** The most sections the number keys reach: 1–9, then 0 for the 10th. */
export const MAX_SECTION_KEYS = 10;

/**
 * The first slide of each section of the song or passage that holds `index`,
 * in the order it is sung: what the live number keys jump to. A deck joins
 * several items (a playlist); the numbering starts again in each.
 */
export function sectionStartsAround(
  slides: readonly Slide[],
  index: number,
): number[] {
  if (index < 0 || index >= slides.length) return [];
  let start = index;
  while (start > 0 && !slides[start]!.isItemStart) start -= 1;
  const starts: number[] = [];
  for (let position = start; position < slides.length; position += 1) {
    if (position > start && slides[position]!.isItemStart) break;
    if (slides[position]!.isSectionStart) starts.push(position);
  }
  return starts;
}

/**
 * The live shortcut keys of the song or passage holding `index`: by key
 * (the slide a press shows) and by slide (the key it shows). When any of its
 * slides has a key of its own, those are the keys; otherwise 1–9 then 0 go
 * to its sections in the order they are sung. A key on a section sung twice
 * goes to the next time it is sung after the slide on screen, else the first.
 */
export function shortcutKeysAround(
  slides: readonly Slide[],
  index: number,
): {
  readonly byKey: ReadonlyMap<string, number>;
  readonly bySlide: ReadonlyMap<number, string>;
} {
  const byKey = new Map<string, number>();
  const bySlide = new Map<number, string>();
  if (index < 0 || index >= slides.length) return { byKey, bySlide };
  let start = index;
  while (start > 0 && !slides[start]!.isItemStart) start -= 1;
  let end = start + 1;
  while (end < slides.length && !slides[end]!.isItemStart) end += 1;
  for (let position = start; position < end; position += 1) {
    const key = slides[position]!.shortcutKey;
    if (!key) continue;
    bySlide.set(position, key);
    const chosen = byKey.get(key);
    // The next time it is sung after the slide on screen, else the first.
    if (chosen === undefined || (chosen <= index && position > index)) {
      byKey.set(key, position);
    }
  }
  if (bySlide.size > 0) return { byKey, bySlide };
  sectionStartsAround(slides, index)
    .slice(0, MAX_SECTION_KEYS)
    .forEach((slideIndex, position) => {
      const key = String((position + 1) % 10);
      byKey.set(key, slideIndex);
      bySlide.set(slideIndex, key);
    });
  return { byKey, bySlide };
}

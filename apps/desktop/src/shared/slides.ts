import { apiConstraints } from './api/constraints';
import type { components } from './api/openapi';
import type { ThemeLook } from './theme-look';

export type Song = components['schemas']['SongResponseDto'];
export type SongSectionKind = Song['sections'][number]['kind'];
/** A slide's own text box and alignment, drawn instead of its theme's. */
export type SlideLayout = components['schemas']['SlideLayoutDto'];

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
  /** The first slide of a section as sung (a section sung twice starts twice). */
  readonly isSectionStart: boolean;
  /** The first slide of a song or passage, which a playlist deck joins up. */
  readonly isItemStart: boolean;
  /** The slide's own theme (a song section's slide theme); null: none. */
  readonly themeId?: string | null;
  /**
   * That theme's look, resolved from the laptop's copy when the presentation
   * starts; absent when it has none, or the laptop does not hold it.
   */
  readonly look?: ThemeLook;
  /** The slide's own text box and alignment; absent: its theme's. */
  readonly layout?: SlideLayout;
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
 * How a live slide is drawn: a theme the operator chose live draws every
 * slide as it is; otherwise the slide's own theme, else the presentation's,
 * with the slide's own text box and alignment over it when it has them.
 */
export function lookOfSlide(
  state: {
    readonly look: ThemeLook;
    readonly isThemeChosenLive: boolean;
  },
  slide: Slide | undefined,
): ThemeLook {
  if (state.isThemeChosenLive) return state.look;
  return withLayout(slide?.look ?? state.look, slide?.layout);
}

/** A look with a slide's own text box and alignment, when it has them. */
export function withLayout(
  look: ThemeLook,
  layout: SlideLayout | null | undefined,
): ThemeLook {
  return layout
    ? { ...look, textBox: layout.textBox, textAlign: layout.textAlign }
    : look;
}

export interface SlideVerse {
  readonly translationId: string;
  readonly bookCode: string;
  readonly chapter: number;
  readonly verse: number;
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
        isSectionStart: position === 0,
        isItemStart: slides.length === 0,
        themeId: section.slideThemeIds[position] ?? null,
        ...(section.slideLayouts[position]
          ? { layout: section.slideLayouts[position] }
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

/** "John 3:16", "John 3:16–18" or "John 3:16–4:2". */
export function formatReference(
  bookName: string,
  verses: readonly PassageVerse[],
): string {
  const first = verses[0];
  const last = verses.at(-1);
  if (!first || !last) return bookName;
  const start = `${bookName} ${first.chapter}:${first.verse}`;
  if (first === last) return start;
  return first.chapter === last.chapter
    ? `${start}–${last.verse}`
    : `${start}–${last.chapter}:${last.verse}`;
}

/**
 * One slide per verse, numbered, each captioned with its reference and the
 * translation's attribution (which its licence may require on screen).
 */
export function buildPassageSlides(
  translation: { readonly id: string; readonly attribution: string },
  book: { readonly code: string; readonly name: string },
  verses: readonly PassageVerse[],
): Slide[] {
  return verses.map((verse, position) => {
    const reference = formatReference(book.name, [verse]);
    // A passage is one section: its first verse.
    return {
      isSectionStart: position === 0,
      isItemStart: position === 0,
      sectionLabel: reference,
      text: `${verse.verse} ${verse.text}`,
      caption: `${reference} · ${translation.attribution}`,
      verse: {
        translationId: translation.id,
        bookCode: book.code,
        chapter: verse.chapter,
        verse: verse.verse,
      },
    };
  });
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

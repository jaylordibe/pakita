import type { LiveSource, Slide, Song } from '../../shared/ipc-contract';
import { buildSongSlides } from '../../shared/slides';
import { playlistLabels } from './playlist-deck';

interface Deck {
  readonly source: LiveSource;
  readonly title: string;
  readonly slides: readonly Slide[];
  readonly index: number;
}

/**
 * A live deck with one of its songs replaced by the operator's edit of it, each
 * time it is in the deck, and the slide on screen kept (`placeAfterEdit`).
 * Null when the song is not in the deck. `style` gives slides their look.
 */
export function withEditedSong(
  deck: Deck,
  song: Song,
  style: (slides: readonly Slide[]) => readonly Slide[],
): Deck | null {
  const slides: Slide[] = [];
  const startAfter = new Map<number, number>();
  let { source, index } = deck;
  let isInDeck = false;
  for (let start = 0; start < deck.slides.length; ) {
    let end = start + 1;
    while (end < deck.slides.length && !deck.slides[end]!.isItemStart) end += 1;
    const before = deck.slides.slice(start, end);
    startAfter.set(start, slides.length);
    const held = before[0]!.song;
    const edited =
      held?.id === song.id ? slidesOf(song, held.arrangementName) : null;
    const after = edited ? style(edited) : before;
    if (edited) {
      isInDeck = true;
      if (source.kind === 'song') {
        source = {
          ...source,
          arrangementName: edited[0]!.song!.arrangementName,
        };
      }
    }
    if (deck.index >= start && deck.index < end) {
      const at = deck.index - start;
      index = slides.length + (edited ? placeAfterEdit(before, after, at) : at);
    }
    slides.push(
      ...(edited && source.kind === 'playlist'
        ? playlistLabels(song, after)
        : after),
    );
    start = end;
  }
  if (!isInDeck) return null;
  return {
    source:
      source.kind === 'playlist'
        ? {
            ...source,
            entryStarts: source.entryStarts.map((start) =>
              start === null ? null : (startAfter.get(start) ?? null),
            ),
          }
        : source,
    title: source.kind === 'song' ? song.title : deck.title,
    slides,
    index,
  };
}

/** The version presented, by name; the default when the edit removed it. */
function slidesOf(song: Song, arrangementName: string): Slide[] | null {
  const named = song.arrangements.find(
    (arrangement) => arrangement.name === arrangementName,
  );
  const slides = buildSongSlides(song, named?.id);
  return slides && slides.length > 0 ? slides : null;
}

/**
 * Where the slide at `at` is after an edit. Slides unchanged at the start and
 * at the end keep their places from there; among those between, it is the one
 * sharing the most words with it (the nearest of equals), so a slide added
 * beside a corrected one is not taken for it. Deleted: the one now in its
 * place, else the last.
 */
export function placeAfterEdit(
  before: ReadonlyArray<Pick<Slide, 'text'>>,
  after: ReadonlyArray<Pick<Slide, 'text'>>,
  at: number,
): number {
  const shorter = Math.min(before.length, after.length);
  let head = 0;
  while (head < shorter && before[head]!.text === after[head]!.text) head += 1;
  let tail = 0;
  while (
    tail < shorter - head &&
    before.at(-1 - tail)!.text === after.at(-1 - tail)!.text
  ) {
    tail += 1;
  }
  if (at < head) return at;
  if (at >= before.length - tail) return at + after.length - before.length;
  const words = wordsOf(before[at]!.text);
  let best = { place: Math.min(at, after.length - 1), shared: 0 };
  for (let place = head; place < after.length - tail; place += 1) {
    const others = wordsOf(after[place]!.text);
    const shared =
      [...words].filter((word) => others.has(word)).length /
      Math.max(words.size, others.size, 1);
    const isNearer = Math.abs(place - at) < Math.abs(best.place - at);
    if (
      shared > best.shared ||
      (shared > 0 && shared === best.shared && isNearer)
    ) {
      best = { place, shared };
    }
  }
  return best.place;
}

const wordsOf = (text: string): Set<string> =>
  new Set(text.toLowerCase().match(/[\p{L}\p{N}'’]+/gu) ?? []);

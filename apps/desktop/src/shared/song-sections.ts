import type { SongInput } from './ipc-contract';

// A section is named after its kind ("Verse", "Chorus") until the person
// types a name of their own. There is no number: the editor shows each
// section's place in the order, and a long verse may span several sections.

export type SectionKind = SongInput['sections'][number]['kind'];

/** "verse" → "Verse": a section's name until the person gives it one. */
export function kindName(kind: SectionKind): string {
  return kind.charAt(0).toUpperCase() + kind.slice(1);
}

/**
 * The tags a slide can be given: what its part of the song is called, and the
 * kind it is stored as. The server has no kind of its own for some
 * (Pre-Chorus, Tag…): those are custom parts told apart by their name.
 */
export const SECTION_TAGS: ReadonlyArray<{
  readonly name: string;
  readonly kind: SectionKind;
}> = [
  { name: 'Verse', kind: 'verse' },
  { name: 'Pre-Chorus', kind: 'custom' },
  { name: 'Chorus', kind: 'chorus' },
  { name: 'Post-Chorus', kind: 'custom' },
  { name: 'Refrain', kind: 'custom' },
  { name: 'Bridge', kind: 'bridge' },
  { name: 'Tag', kind: 'custom' },
  { name: 'Intro', kind: 'intro' },
  { name: 'Interlude', kind: 'custom' },
  { name: 'Instrumental', kind: 'custom' },
  { name: 'Outro', kind: 'outro' },
  { name: 'Ending', kind: 'outro' },
  { name: 'Custom', kind: 'custom' },
];

/**
 * The tag a part has: the one its name says, numbered or not ("Chorus 2"),
 * else the one its kind is called by.
 */
export function tagOf(label: string, kind: SectionKind): string {
  const name = label
    .trim()
    .replace(/\s*\d+$/u, '')
    .toLowerCase();
  const named = SECTION_TAGS.find(
    (tag) => tag.kind === kind && tag.name.toLowerCase() === name,
  );
  return named?.name ?? kindName(kind);
}

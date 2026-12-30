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
 * A section's name after its kind changes: a name that is still just the old
 * kind's (or empty) follows the new kind; a name the person typed is kept.
 */
export function nameForKind(
  label: string,
  from: SectionKind,
  to: SectionKind,
): string {
  const name = label.trim();
  return name === '' || name === kindName(from) ? kindName(to) : label;
}

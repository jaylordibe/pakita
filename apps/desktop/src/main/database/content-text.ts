import type { UnsentKind } from '../../shared/ipc-contract';

/** JSON with every object's keys in order, so equal content is equal text. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry !== null && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.entries(entry).sort(([first], [second]) =>
            first < second ? -1 : 1,
          ),
        )
      : entry,
  );
}

interface Positioned {
  readonly position: number;
}
const inOrder = <Entry extends Positioned>(entries: readonly Entry[]) =>
  [...entries].sort((first, second) => first.position - second.position);

/** A by-slide list without the nulls after its last entry, as stored. */
function withoutTrailingGaps(entries: readonly unknown[]): unknown[] {
  const kept = [...entries];
  while (kept.length > 0 && kept.at(-1) === null) kept.pop();
  return kept;
}

interface SongContent {
  readonly title: string;
  readonly artist: string | null;
  /** Absent in a copy stored before songs had one. */
  readonly styleId?: string | null;
  readonly sections: ReadonlyArray<
    Positioned & {
      readonly id: string;
      readonly kind: string;
      readonly label: string;
      readonly lyrics: string;
      readonly slideStyles: readonly unknown[];
      readonly slideShortcutKeys: readonly unknown[];
    }
  >;
  readonly arrangements: ReadonlyArray<
    Positioned & {
      readonly name: string;
      readonly isDefault: boolean;
      readonly sectionIds: readonly string[];
    }
  >;
}

/**
 * What a person would call the content of a song, playlist, background or style, as
 * text to compare: without ids the server gives anew at every save, versions
 * and dates. Two copies with the same text need no choice between them.
 */
export function contentTextOf(kind: UnsentKind, payload: unknown): string {
  if (kind === 'song') {
    const song = payload as SongContent;
    const sections = inOrder(song.sections);
    const places = new Map(sections.map((section, at) => [section.id, at]));
    return canonicalJson({
      title: song.title,
      artist: song.artist,
      styleId: song.styleId ?? null,
      sections: sections.map((section) => ({
        kind: section.kind,
        label: section.label,
        lyrics: section.lyrics,
        slideStyles: withoutTrailingGaps(section.slideStyles),
        slideShortcutKeys: withoutTrailingGaps(section.slideShortcutKeys),
      })),
      arrangements: inOrder(song.arrangements).map((arrangement) => ({
        name: arrangement.name,
        isDefault: arrangement.isDefault,
        sections: arrangement.sectionIds.map((id) => places.get(id) ?? null),
      })),
    });
  }
  const ignored = new Set([
    'id',
    'workspaceId',
    'syncVersion',
    'createdAt',
    'updatedAt',
    'position',
  ]);
  const kept = (entry: object) =>
    Object.fromEntries(
      Object.entries(entry).filter(([field]) => !ignored.has(field)),
    );
  const content = payload as { items?: ReadonlyArray<Positioned & object> };
  return canonicalJson({
    ...kept(content),
    ...(content.items && { items: inOrder(content.items).map(kept) }),
  });
}

import { randomUUID } from 'node:crypto';

import type {
  Background,
  BackgroundInput,
  PlaylistInput,
  Song,
  SongInput,
  Style,
  StyleInput,
} from '../../shared/ipc-contract';
import type { components } from '../../shared/api/openapi';

// What the server will answer to a save, composed here so the change can be
// shown and presented before it is uploaded. The server normalises the same
// way (its DTOs' transforms); once uploaded, its own copy replaces this one.
// `syncVersion` is filled in where the change is stored (UnsentStore).

type Playlist = components['schemas']['PlaylistResponseDto'];
type SlideStyles = Song['sections'][number]['slideStyles'];

export interface LocalItem<Held> {
  readonly id: string;
  readonly workspaceId: string;
  /** The item as it was before this save; null for a new one. */
  readonly held: Held | null;
  readonly now: Date;
}

const datesOf = (item: LocalItem<{ createdAt: string }>) => ({
  createdAt: item.held?.createdAt ?? item.now.toISOString(),
  updatedAt: item.now.toISOString(),
});

export function composeSong(input: SongInput, item: LocalItem<Song>): Song {
  const heldById = new Map(
    (item.held?.sections ?? []).map((section) => [section.id, section]),
  );
  const idByKey = new Map(
    input.sections.map((section) => [section.key, randomUUID() as string]),
  );
  const arrangements = input.arrangements ?? [
    {
      name: 'Default',
      isDefault: true,
      sectionKeys: input.sections.map((section) => section.key),
    },
  ];
  return {
    id: item.id,
    workspaceId: item.workspaceId,
    title: input.title.trim(),
    artist: input.artist?.trim() || null,
    isArchived: item.held?.isArchived ?? false,
    // Left out, a song keeps the style it had, as on the server.
    styleId:
      input.styleId === undefined
        ? (item.held?.styleId ?? null)
        : input.styleId,
    syncVersion: 0,
    ...datesOf(item),
    sections: input.sections.map((section, position) => {
      const held = heldById.get(section.key);
      return {
        id: idByKey.get(section.key)!,
        kind: section.kind,
        label: section.label.trim(),
        lyrics: section.lyrics.replace(/\r\n?/g, '\n').trim(),
        // Left out, a section keeps what it had, as on the server.
        slideStyles: [
          ...(section.slideStyles ?? held?.slideStyles ?? []),
        ] as SlideStyles,
        slideShortcutKeys: [
          ...(section.slideShortcutKeys ?? held?.slideShortcutKeys ?? []),
        ],
        position,
      };
    }),
    arrangements: arrangements.map((arrangement, position) => ({
      id: randomUUID(),
      name: arrangement.name.trim(),
      isDefault: arrangement.isDefault,
      position,
      sectionIds: arrangement.sectionKeys.flatMap(
        (key) => idByKey.get(key) ?? [],
      ),
    })),
  };
}

export function composePlaylist(
  input: PlaylistInput,
  item: LocalItem<Playlist>,
): Playlist {
  return {
    id: item.id,
    workspaceId: item.workspaceId,
    name: input.name.trim(),
    serviceDate: input.serviceDate,
    syncVersion: 0,
    ...datesOf(item),
    items: input.items.map((entry, position) => ({
      id: randomUUID(),
      position,
      kind: entry.kind,
      songId: entry.kind === 'song' ? (entry.songId ?? null) : null,
      arrangementName:
        entry.kind === 'song' ? (entry.arrangementName ?? null) : null,
      bibleTranslationId:
        entry.kind === 'passage' ? (entry.bibleTranslationId ?? null) : null,
      bookCode: entry.kind === 'passage' ? (entry.bookCode ?? null) : null,
      startChapter:
        entry.kind === 'passage' ? (entry.startChapter ?? null) : null,
      startVerse: entry.kind === 'passage' ? (entry.startVerse ?? null) : null,
      endChapter: entry.kind === 'passage' ? (entry.endChapter ?? null) : null,
      endVerse: entry.kind === 'passage' ? (entry.endVerse ?? null) : null,
    })),
  };
}

export function composeBackground(
  input: BackgroundInput,
  item: LocalItem<Background>,
): Background {
  const isMedia = input.kind === 'image' || input.kind === 'video';
  return {
    id: item.id,
    workspaceId: item.workspaceId,
    name: input.name.trim(),
    kind: input.kind,
    color: input.color.toLowerCase(),
    gradient: input.kind === 'gradient' ? (input.gradient ?? null) : null,
    mediaId: isMedia ? (input.mediaId ?? null) : null,
    syncVersion: 0,
    ...datesOf(item),
  };
}

/**
 * Its default flags say only what this save chooses; which style holds each
 * default is worked out where they are read (`ContentStore.listStyles`).
 */
export function composeStyle(input: StyleInput, item: LocalItem<Style>): Style {
  return {
    id: item.id,
    workspaceId: item.workspaceId,
    name: input.name.trim(),
    textColor: input.textColor.toLowerCase(),
    font: input.font,
    textScale: input.textScale,
    textAlign: input.textAlign,
    textBox: { ...input.textBox },
    isSongDefault: input.isSongDefault ?? false,
    isBibleDefault: input.isBibleDefault ?? false,
    syncVersion: 0,
    ...datesOf(item),
  };
}

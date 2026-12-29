import { z } from 'zod';

import { bibleContentSchema } from '../api/api-schemas';

// Messages between the main process and the database worker thread. Both
// sides validate what they receive, so a malformed message is an error, not
// undefined behaviour. Song payloads were validated by the main process
// against the API schema before they were sent here.

const requestId = z.number().int().nonnegative();
const workspaceId = z.string().min(1);
const translationId = z.string().min(1);
const bookCode = z.string().regex(/^[A-Z0-9]{3}$/);
const positive = z.number().int().positive();
const versePosition = z.object({ chapter: positive, verse: positive });

export const syncedSongChangeSchema = z.object({
  id: z.string().min(1),
  syncVersion: z.number().int().positive(),
  isDeleted: z.boolean(),
  song: z
    .object({
      title: z.string(),
      artist: z.string().nullable(),
      isArchived: z.boolean(),
    })
    .passthrough()
    .nullable(),
});

export const syncedStyleChangeSchema = z.object({
  id: z.string().min(1),
  syncVersion: z.number().int().positive(),
  isDeleted: z.boolean(),
  style: z.object({ name: z.string() }).passthrough().nullable(),
});

export const syncedBackgroundChangeSchema = z.object({
  id: z.string().min(1),
  syncVersion: z.number().int().positive(),
  isDeleted: z.boolean(),
  background: z.object({ name: z.string() }).passthrough().nullable(),
});

export const syncedMediaChangeSchema = z.object({
  id: z.string().min(1),
  syncVersion: z.number().int().positive(),
  isDeleted: z.boolean(),
  media: z
    .object({ name: z.string(), sha256: z.string().regex(/^[0-9a-f]{64}$/) })
    .passthrough()
    .nullable(),
});

export const syncedPlaylistChangeSchema = z.object({
  id: z.string().min(1),
  syncVersion: z.number().int().positive(),
  isDeleted: z.boolean(),
  playlist: z
    .object({ name: z.string(), serviceDate: z.string().nullable() })
    .passthrough()
    .nullable(),
});

const unsentKind = z.enum(['song', 'playlist', 'background', 'style']);
const unsentProblem = z.enum(['conflict', 'deleted', 'refused']);
const unsentState = z.enum(['waiting', ...unsentProblem.options]);
const unsentItem = { workspaceId, kind: unsentKind, id: z.string().min(1) };
const revision = z.number().int().positive();

export const DatabaseWorkerRequest = z.discriminatedUnion('type', [
  z.object({ requestId, type: z.literal('health') }),
  z.object({ requestId, type: z.literal('close') }),
  z.object({ requestId, type: z.literal('getSyncState'), workspaceId }),
  z.object({
    requestId,
    type: z.literal('applySyncPage'),
    workspaceId,
    epoch: z.string().min(1),
    nextCursor: z.number().int().nonnegative(),
    songs: z.array(syncedSongChangeSchema),
    styles: z.array(syncedStyleChangeSchema),
    backgrounds: z.array(syncedBackgroundChangeSchema),
    media: z.array(syncedMediaChangeSchema),
    playlists: z.array(syncedPlaylistChangeSchema),
  }),
  z.object({
    requestId,
    type: z.literal('beginResync'),
    workspaceId,
    epoch: z.string().min(1),
  }),
  z.object({ requestId, type: z.literal('finishResync'), workspaceId }),
  z.object({
    requestId,
    type: z.literal('listSongs'),
    workspaceId,
    search: z.string().max(200).default(''),
    isArchived: z.boolean().default(false),
  }),
  z.object({
    requestId,
    type: z.literal('getSong'),
    workspaceId,
    songId: z.string().min(1),
  }),
  z.object({ requestId, type: z.literal('listStyles'), workspaceId }),
  z.object({ requestId, type: z.literal('listBackgrounds'), workspaceId }),
  z.object({ requestId, type: z.literal('listMedia'), workspaceId }),
  z.object({ requestId, type: z.literal('listMediaHashes') }),
  z.object({ requestId, type: z.literal('listPlaylists'), workspaceId }),
  z.object({
    requestId,
    type: z.literal('getPlaylist'),
    workspaceId,
    playlistId: z.string().min(1),
  }),
  z.object({
    requestId,
    type: z.literal('saveUnsent'),
    ...unsentItem,
    isNew: z.boolean(),
    expectedVersion: revision.optional(),
    input: z.unknown(),
    payload: z.record(z.string(), z.unknown()),
  }),
  z.object({ requestId, type: z.literal('deleteUnsent'), ...unsentItem }),
  z.object({ requestId, type: z.literal('listUploads'), workspaceId }),
  z.object({
    requestId,
    type: z.literal('markSending'),
    ...unsentItem,
    revision,
  }),
  z.object({
    requestId,
    type: z.literal('markSent'),
    ...unsentItem,
    revision,
    syncVersion: z.number().int().nonnegative().nullable(),
  }),
  z.object({
    requestId,
    type: z.literal('setUnsentProblem'),
    ...unsentItem,
    revision,
    problem: unsentProblem,
    message: z.string().nullable(),
  }),
  z.object({ requestId, type: z.literal('reconcileUnsent'), workspaceId }),
  z.object({
    requestId,
    type: z.literal('resolveUnsent'),
    ...unsentItem,
    choice: z.enum(['keep', 'discard']),
    newId: z.string().min(1),
  }),
  z.object({ requestId, type: z.literal('countUnsent') }),
  z.object({ requestId, type: z.literal('listUnsent'), workspaceId }),
  z.object({ requestId, type: z.literal('listBibleTranslations') }),
  z.object({
    requestId,
    type: z.literal('replaceBibleTranslation'),
    content: bibleContentSchema,
  }),
  z.object({
    requestId,
    type: z.literal('removeBibleTranslation'),
    translationId,
  }),
  z.object({ requestId, type: z.literal('listBibleBooks'), translationId }),
  z.object({
    requestId,
    type: z.literal('getBiblePassage'),
    translationId,
    bookCode,
    start: versePosition,
    end: versePosition,
  }),
  z.object({
    requestId,
    type: z.literal('searchBible'),
    translationId,
    search: z.string().max(200),
  }),
]);
export type DatabaseWorkerRequest = z.infer<typeof DatabaseWorkerRequest>;
export type DatabaseWorkerRequestInput = z.input<typeof DatabaseWorkerRequest>;

export const DatabaseWorkerResponse = z.discriminatedUnion('isSuccess', [
  z.object({ requestId, isSuccess: z.literal(true), result: z.unknown() }),
  z.object({
    requestId,
    isSuccess: z.literal(false),
    errorMessage: z.string(),
  }),
]);
export type DatabaseWorkerResponse = z.infer<typeof DatabaseWorkerResponse>;

export const DatabaseHealthResult = z.object({
  journalMode: z.string(),
  schemaVersion: z.number().int().nonnegative(),
  latestSchemaVersion: z.number().int().nonnegative(),
});

export const SyncStateResult = z
  .object({
    epoch: z.string(),
    cursor: z.number().int().nonnegative(),
    isResyncing: z.boolean(),
  })
  .nullable();

export const SongSummaryResult = z.array(
  z.object({
    id: z.string(),
    title: z.string(),
    artist: z.string().nullable(),
    isArchived: z.boolean(),
    unsent: unsentState.nullable(),
  }),
);

export const BackgroundsResult = z.array(
  z.object({ background: z.unknown(), unsent: unsentState.nullable() }),
);

const defaultFlags = {
  isSongDefault: z.boolean(),
  isBibleDefault: z.boolean(),
};
export const StylesResult = z.array(
  z.object({
    style: z.unknown(),
    unsent: unsentState.nullable(),
    songCount: z.number().int().nonnegative(),
    claims: z.object(defaultFlags),
  }),
);

export const SavedPayloadResult = z.record(z.string(), z.unknown()).nullable();

export const UploadsResult = z.array(
  z.object({
    kind: unsentKind,
    id: z.string(),
    revision,
    baseVersion: z.number().int().nullable(),
    input: z.unknown(),
    problem: unsentProblem.nullable(),
  }),
);

export const SendingStateResult = z.enum([
  'sending',
  'unconfirmed',
  'superseded',
]);

export const UnsentCountsResult = z.array(
  z.object({
    workspaceId: z.string(),
    unsentCount: z.number().int().positive(),
    problemCount: z.number().int().nonnegative(),
  }),
);

export const UnsentChangesResult = z.array(
  z.object({
    kind: unsentKind,
    id: z.string(),
    name: z.string(),
    isDeletion: z.boolean(),
    state: unsentState,
    message: z.string().nullable(),
  }),
);

export const DatabaseWorkerData = z.object({ databasePath: z.string().min(1) });

export const BibleTranslationsResult = z.array(
  z.object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    languageCode: z.string(),
    attribution: z.string(),
    contentHash: z.string(),
    verseCount: z.number().int().nonnegative(),
  }),
);

export const BibleBooksResult = z.array(
  z.object({
    code: z.string(),
    name: z.string(),
    position: z.number().int().nonnegative(),
    chapterCount: z.number().int().positive(),
  }),
);

const storedVerse = z.object({
  bookCode: z.string(),
  chapter: z.number().int().positive(),
  verse: z.number().int().positive(),
  text: z.string(),
});

export const BiblePassageResult = z.array(storedVerse);

export const BibleSearchResult = z.array(
  storedVerse.extend({ bookName: z.string() }),
);

/** Every workspace's video hashes: what the media folder may keep. */
export const MediaHashesResult = z.array(z.string().regex(/^[0-9a-f]{64}$/));

export const PlaylistSummaryResult = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    serviceDate: z.string().nullable(),
    unsent: unsentState.nullable(),
  }),
);

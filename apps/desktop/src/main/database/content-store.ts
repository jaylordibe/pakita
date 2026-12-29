import type Database from 'better-sqlite3';
import type { z } from 'zod';

import type { UnsentState } from '../../shared/ipc-contract';
import { UnsentStore } from './unsent-store';

import type {
  syncedBackgroundChangeSchema,
  syncedMediaChangeSchema,
  syncedPlaylistChangeSchema,
  syncedSongChangeSchema,
  syncedDefaultStyleChangeSchema,
} from './worker-protocol';

type SyncedSongChange = z.infer<typeof syncedSongChangeSchema>;
type SyncedDefaultStyleChange = z.infer<typeof syncedDefaultStyleChangeSchema>;
type SyncedBackgroundChange = z.infer<typeof syncedBackgroundChangeSchema>;
type SyncedMediaChange = z.infer<typeof syncedMediaChangeSchema>;
type SyncedPlaylistChange = z.infer<typeof syncedPlaylistChangeSchema>;

export interface SyncPage {
  readonly epoch: string;
  readonly nextCursor: number;
  readonly songs: readonly SyncedSongChange[];
  readonly defaultStyles: readonly SyncedDefaultStyleChange[];
  readonly backgrounds: readonly SyncedBackgroundChange[];
  readonly media: readonly SyncedMediaChange[];
  readonly playlists: readonly SyncedPlaylistChange[];
}

export interface SyncState {
  readonly epoch: string;
  readonly cursor: number;
  /** A full resynchronisation is under way (see `beginResync`). */
  readonly isResyncing: boolean;
}

export interface SongSummary {
  readonly id: string;
  readonly title: string;
  readonly artist: string | null;
  readonly isArchived: boolean;
  readonly unsent: UnsentState | null;
}

export interface PlaylistSummary {
  readonly id: string;
  readonly name: string;
  readonly serviceDate: string | null;
  readonly unsent: UnsentState | null;
}

type ContentKind = 'song' | 'background' | 'media' | 'playlist';
type ContentTable = 'songs' | 'backgrounds' | 'media' | 'playlists';

/** Lower-cased title and artist, for a simple case-insensitive search. */
const searchTextOf = (title: string, artist: string | null) =>
  `${title} ${artist ?? ''}`.toLowerCase();

/** As SQLite's NOCASE orders: ASCII letters without case. */
function compareNoCase(first: string, second: string): number {
  const fold = (text: string) =>
    text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  const [left, right] = [fold(first), fold(second)];
  return left < right ? -1 : left > right ? 1 : 0;
}

const escapeLike = (term: string) => term.replace(/[\\%_]/g, '\\$&');

/**
 * The laptop's copy of a workspace's content — songs, default styles,
 * backgrounds, background videos and playlists.
 * Runs in the database worker thread; every write is one transaction, so an
 * interrupted synchronisation leaves the last complete page — and its cursor
 * — behind, never half a page.
 *
 * A full resynchronisation (the server's history was replaced) never empties
 * the library: the old copy stays presentable while the new history arrives,
 * and only `finishResync` removes what the new history no longer contains.
 *
 * Changes saved on this laptop and not uploaded yet are kept apart
 * (`unsent`); the reads below show them over the synchronised copy.
 */
export class ContentStore {
  readonly unsent: UnsentStore;

  constructor(private readonly database: Database.Database) {
    this.unsent = new UnsentStore(database);
  }

  getSyncState(workspaceId: string): SyncState | null {
    const row = this.database
      .prepare(
        `SELECT epoch, cursor, is_resyncing AS isResyncing
         FROM workspace_sync_states WHERE workspace_id = ?`,
      )
      .get(workspaceId) as
      | { epoch: string; cursor: number; isResyncing: number }
      | undefined;
    return row ? { ...row, isResyncing: row.isResyncing === 1 } : null;
  }

  /** Starts rebuilding the workspace's copy from a new server history. */
  beginResync(workspaceId: string, epoch: string): void {
    this.database.transaction(() => {
      this.database
        .prepare('DELETE FROM resync_seen WHERE workspace_id = ?')
        .run(workspaceId);
      this.database
        .prepare(
          `INSERT INTO workspace_sync_states (workspace_id, epoch, cursor, last_synced_at, is_resyncing)
           VALUES (?, ?, 0, ?, 1)
           ON CONFLICT (workspace_id) DO UPDATE SET
             epoch = excluded.epoch, cursor = 0, is_resyncing = 1`,
        )
        .run(workspaceId, epoch, new Date().toISOString());
    })();
  }

  /**
   * Applies one page of the server's changes and advances the cursor, in one
   * transaction. Normally a change older than what the laptop holds is
   * ignored, so a page applied twice (after a crash) changes nothing. During
   * a resynchronisation the new history wins outright — a restored server
   * reuses version numbers — and everything it contains is recorded.
   */
  applySyncPage(workspaceId: string, page: SyncPage): void {
    const upsertSong = this.database.prepare(`
      INSERT INTO songs (id, workspace_id, sync_version, title, artist, is_archived, search_text, payload)
      VALUES (@id, @workspaceId, @syncVersion, @title, @artist, @isArchived, @searchText, @payload)
      ON CONFLICT (id) DO UPDATE SET
        sync_version = excluded.sync_version,
        title = excluded.title,
        artist = excluded.artist,
        is_archived = excluded.is_archived,
        search_text = excluded.search_text,
        payload = excluded.payload
      WHERE songs.workspace_id = excluded.workspace_id
        AND (@isResyncing = 1 OR excluded.sync_version > songs.sync_version)
    `);
    const upsertDefaultStyle = this.database.prepare(`
      INSERT INTO default_styles (workspace_id, kind, sync_version, payload)
      VALUES (@workspaceId, @kind, @syncVersion, @payload)
      ON CONFLICT (workspace_id, kind) DO UPDATE SET
        sync_version = excluded.sync_version,
        payload = excluded.payload
      WHERE @isResyncing = 1 OR excluded.sync_version > default_styles.sync_version
    `);
    const upsertBackground = this.database.prepare(`
      INSERT INTO backgrounds (id, workspace_id, sync_version, name, payload)
      VALUES (@id, @workspaceId, @syncVersion, @name, @payload)
      ON CONFLICT (id) DO UPDATE SET
        sync_version = excluded.sync_version,
        name = excluded.name,
        payload = excluded.payload
      WHERE backgrounds.workspace_id = excluded.workspace_id
        AND (@isResyncing = 1 OR excluded.sync_version > backgrounds.sync_version)
    `);
    const upsertMedia = this.database.prepare(`
      INSERT INTO media (id, workspace_id, sync_version, name, sha256, payload)
      VALUES (@id, @workspaceId, @syncVersion, @name, @sha256, @payload)
      ON CONFLICT (id) DO UPDATE SET
        sync_version = excluded.sync_version,
        name = excluded.name,
        sha256 = excluded.sha256,
        payload = excluded.payload
      WHERE media.workspace_id = excluded.workspace_id
        AND (@isResyncing = 1 OR excluded.sync_version > media.sync_version)
    `);
    const upsertPlaylist = this.database.prepare(`
      INSERT INTO playlists (id, workspace_id, sync_version, name, service_date, payload)
      VALUES (@id, @workspaceId, @syncVersion, @name, @serviceDate, @payload)
      ON CONFLICT (id) DO UPDATE SET
        sync_version = excluded.sync_version,
        name = excluded.name,
        service_date = excluded.service_date,
        payload = excluded.payload
      WHERE playlists.workspace_id = excluded.workspace_id
        AND (@isResyncing = 1 OR excluded.sync_version > playlists.sync_version)
    `);
    const removeFrom = (table: ContentTable) =>
      this.database.prepare(
        `DELETE FROM ${table} WHERE id = @id AND workspace_id = @workspaceId
           AND (@isResyncing = 1 OR sync_version < @syncVersion)`,
      );
    const remove = {
      song: removeFrom('songs'),
      background: removeFrom('backgrounds'),
      media: removeFrom('media'),
      playlist: removeFrom('playlists'),
    };
    const markSeen = this.database.prepare(
      'INSERT OR IGNORE INTO resync_seen (workspace_id, kind, id) VALUES (?, ?, ?)',
    );
    const saveState = this.database.prepare(`
      INSERT INTO workspace_sync_states (workspace_id, epoch, cursor, last_synced_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT (workspace_id) DO UPDATE SET
        epoch = excluded.epoch,
        cursor = excluded.cursor,
        last_synced_at = excluded.last_synced_at
    `);

    this.database.transaction(() => {
      const isResyncing = this.getSyncState(workspaceId)?.isResyncing ? 1 : 0;
      const apply = (
        kind: ContentKind,
        change: { id: string; syncVersion: number; isDeleted: boolean },
        content: object | null,
        upsert: () => void,
      ) => {
        if (change.isDeleted || content === null) {
          remove[kind].run({
            id: change.id,
            workspaceId,
            isResyncing,
            syncVersion: change.syncVersion,
          });
          return;
        }
        upsert();
        if (isResyncing) markSeen.run(workspaceId, kind, change.id);
      };
      const common = (change: { id: string; syncVersion: number }) => ({
        id: change.id,
        workspaceId,
        isResyncing,
        syncVersion: change.syncVersion,
      });

      for (const change of page.songs) {
        apply('song', change, change.song, () =>
          upsertSong.run({
            ...common(change),
            title: change.song!.title,
            artist: change.song!.artist,
            isArchived: change.song!.isArchived ? 1 : 0,
            searchText: searchTextOf(change.song!.title, change.song!.artist),
            payload: JSON.stringify(change.song),
          }),
        );
      }
      // Never deleted: a style changes in place, one per kind.
      for (const change of page.defaultStyles) {
        const { kind } = change.defaultStyle;
        upsertDefaultStyle.run({
          workspaceId,
          kind,
          isResyncing,
          syncVersion: change.syncVersion,
          payload: JSON.stringify(change.defaultStyle),
        });
        if (isResyncing) markSeen.run(workspaceId, 'defaultStyle', kind);
      }
      for (const change of page.backgrounds) {
        apply('background', change, change.background, () =>
          upsertBackground.run({
            ...common(change),
            name: change.background!.name,
            payload: JSON.stringify(change.background),
          }),
        );
      }
      for (const change of page.media) {
        apply('media', change, change.media, () =>
          upsertMedia.run({
            ...common(change),
            name: change.media!.name,
            sha256: change.media!.sha256,
            payload: JSON.stringify(change.media),
          }),
        );
      }
      for (const change of page.playlists) {
        apply('playlist', change, change.playlist, () =>
          upsertPlaylist.run({
            ...common(change),
            name: change.playlist!.name,
            serviceDate: change.playlist!.serviceDate,
            payload: JSON.stringify(change.playlist),
          }),
        );
      }
      saveState.run(
        workspaceId,
        page.epoch,
        page.nextCursor,
        new Date().toISOString(),
      );
    })();
  }

  /**
   * Completes a resynchronisation: removes what the new history does not
   * contain, in the same transaction that ends resync mode.
   */
  finishResync(workspaceId: string): void {
    this.database.transaction(() => {
      for (const [table, kind] of [
        ['songs', 'song'],
        ['backgrounds', 'background'],
        ['media', 'media'],
        ['playlists', 'playlist'],
      ] as const) {
        this.database
          .prepare(
            `DELETE FROM ${table} WHERE workspace_id = ? AND id NOT IN
               (SELECT id FROM resync_seen WHERE workspace_id = ? AND kind = ?)`,
          )
          .run(workspaceId, workspaceId, kind);
      }
      // A kind the new history never set is the built-in look again.
      this.database
        .prepare(
          `DELETE FROM default_styles WHERE workspace_id = ? AND kind NOT IN
             (SELECT id FROM resync_seen WHERE workspace_id = ? AND kind = 'defaultStyle')`,
        )
        .run(workspaceId, workspaceId);
      this.database
        .prepare('DELETE FROM resync_seen WHERE workspace_id = ?')
        .run(workspaceId);
      this.database
        .prepare(
          'UPDATE workspace_sync_states SET is_resyncing = 0 WHERE workspace_id = ?',
        )
        .run(workspaceId);
    })();
  }

  listSongs(
    workspaceId: string,
    search: string,
    isArchived: boolean,
  ): SongSummary[] {
    const rows = this.database
      .prepare(
        `SELECT id, title, artist FROM songs
         WHERE workspace_id = ? AND is_archived = ?
           AND search_text LIKE ? ESCAPE '\\'
         ORDER BY title COLLATE NOCASE
         LIMIT 1000`,
      )
      .all(
        workspaceId,
        isArchived ? 1 : 0,
        `%${escapeLike(search.trim().toLowerCase())}%`,
      ) as Array<Pick<SongSummary, 'id' | 'title' | 'artist'>>;
    const overlay = this.unsent.overlay(workspaceId, 'song');
    const synced = rows
      .filter((row) => !overlay.has(row.id))
      .map((row) => ({ ...row, isArchived, unsent: null }));
    if (overlay.size === 0) return synced;
    const term = search.trim().toLowerCase();
    const changed = [...overlay].flatMap(([id, { payload, unsent }]) => {
      if (!payload) return [];
      const song = payload as unknown as Omit<SongSummary, 'unsent'>;
      const { title, artist } = song;
      const isListed =
        song.isArchived === isArchived &&
        searchTextOf(title, artist).includes(term);
      return isListed ? [{ id, title, artist, isArchived, unsent }] : [];
    });
    return [...synced, ...changed].sort((first, second) =>
      compareNoCase(first.title, second.title),
    );
  }

  /** The song as this laptop has it, or null if it does not. */
  getSong(workspaceId: string, songId: string): unknown {
    return this.payloadOf('song', workspaceId, songId);
  }

  /**
   * The workspace's default style of a kind as this laptop has it, or null
   * when it never set one (the built-in look).
   */
  getDefaultStyle(workspaceId: string, kind: string): unknown {
    const changed = this.unsent.overlay(workspaceId, 'defaultStyle').get(kind);
    if (changed) return changed.payload;
    const row = this.database
      .prepare(
        'SELECT payload FROM default_styles WHERE workspace_id = ? AND kind = ?',
      )
      .get(workspaceId, kind) as { payload: string } | undefined;
    return row ? (JSON.parse(row.payload) as unknown) : null;
  }

  /**
   * The saved backgrounds as this laptop has them (validate before use), each
   * with its `unsent` state.
   */
  listBackgrounds(
    workspaceId: string,
  ): Array<{ background: unknown; unsent: UnsentState | null }> {
    const rows = this.database
      .prepare(
        `SELECT id, name, payload FROM backgrounds WHERE workspace_id = ?
         ORDER BY name COLLATE NOCASE LIMIT 1000`,
      )
      .all(workspaceId) as Array<{ id: string; name: string; payload: string }>;
    const overlay = this.unsent.overlay(workspaceId, 'background');
    const synced = rows
      .filter((row) => !overlay.has(row.id))
      .map((row) => ({
        name: row.name,
        background: JSON.parse(row.payload) as unknown,
        unsent: null,
      }));
    const changed = [...overlay.values()].flatMap(({ payload, unsent }) =>
      payload
        ? [{ name: String(payload.name), background: payload, unsent }]
        : [],
    );
    return [...synced, ...changed]
      .sort((first, second) => compareNoCase(first.name, second.name))
      .map(({ background, unsent }) => ({ background, unsent }));
  }

  /** The workspace's videos as the server sent them (validate before use). */
  listMedia(workspaceId: string): unknown[] {
    const rows = this.database
      .prepare(
        `SELECT payload FROM media WHERE workspace_id = ?
         ORDER BY name COLLATE NOCASE LIMIT 1000`,
      )
      .all(workspaceId) as Array<{ payload: string }>;
    return rows.map((row) => JSON.parse(row.payload) as unknown);
  }

  /**
   * The SHA-256 of every video any workspace on this laptop holds: a file in
   * the media folder named by none of them is no longer needed.
   */
  listMediaHashes(): string[] {
    return (
      this.database
        .prepare('SELECT DISTINCT sha256 FROM media')
        .all() as Array<{
        sha256: string;
      }>
    ).map((row) => row.sha256);
  }

  /** Newest service first; undated playlists last. */
  listPlaylists(workspaceId: string): PlaylistSummary[] {
    const rows = this.database
      .prepare(
        `SELECT id, name, service_date AS serviceDate FROM playlists
         WHERE workspace_id = ?
         ORDER BY service_date IS NULL, service_date DESC, name COLLATE NOCASE
         LIMIT 1000`,
      )
      .all(workspaceId) as Array<Omit<PlaylistSummary, 'unsent'>>;
    const overlay = this.unsent.overlay(workspaceId, 'playlist');
    const synced = rows
      .filter((row) => !overlay.has(row.id))
      .map((row) => ({ ...row, unsent: null }));
    if (overlay.size === 0) return synced;
    const changed = [...overlay].flatMap(([id, { payload, unsent }]) => {
      if (!payload) return [];
      const { name, serviceDate } = payload as unknown as PlaylistSummary;
      return [{ id, name, serviceDate, unsent }];
    });
    // As the query orders them; an ISO date sorts as text.
    return [...synced, ...changed].sort(
      (first, second) =>
        Number(first.serviceDate === null) -
          Number(second.serviceDate === null) ||
        -compareNoCase(first.serviceDate ?? '', second.serviceDate ?? '') ||
        compareNoCase(first.name, second.name),
    );
  }

  /** The playlist as this laptop has it, or null. */
  getPlaylist(workspaceId: string, playlistId: string): unknown {
    return this.payloadOf('playlist', workspaceId, playlistId);
  }

  private payloadOf(
    kind: 'song' | 'playlist',
    workspaceId: string,
    id: string,
  ): unknown {
    const changed = this.unsent.overlay(workspaceId, kind).get(id);
    if (changed) return changed.payload;
    const row = this.database
      .prepare(`SELECT payload FROM ${kind}s WHERE id = ? AND workspace_id = ?`)
      .get(id, workspaceId) as { payload: string } | undefined;
    return row ? (JSON.parse(row.payload) as unknown) : null;
  }
}

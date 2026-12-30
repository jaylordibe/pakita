import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';

import { LIBRARY_LIST_LIMIT } from '../../shared/ipc-contract';
import { MIGRATIONS, migrateDatabase } from './migrations';
import { ContentStore, type SyncPage } from './content-store';

const songChange = (
  id: string,
  syncVersion: number,
  title: string,
  extra: { artist?: string | null; isArchived?: boolean } = {},
) => ({
  id,
  syncVersion,
  isDeleted: false,
  song: {
    id,
    title,
    artist: extra.artist ?? null,
    isArchived: extra.isArchived ?? false,
    sections: [],
  },
});

describe('ContentStore', () => {
  let store: ContentStore;
  const apply = (
    workspaceId: string,
    epoch: string,
    nextCursor: number,
    songs: SyncPage['songs'],
    extras: Partial<
      Pick<SyncPage, 'styles' | 'backgrounds' | 'media' | 'playlists'>
    > = {},
  ) =>
    store.applySyncPage(workspaceId, {
      epoch,
      nextCursor,
      songs,
      styles: [],
      backgrounds: [],
      media: [],
      playlists: [],
      ...extras,
    });

  beforeEach(() => {
    const database = new Database(':memory:');
    migrateDatabase(database);
    store = new ContentStore(database);
  });

  it('applies a page and remembers the cursor and epoch', () => {
    apply('workspace', 'epoch-1', 2, [
      songChange('a', 1, 'Amazing Grace', { artist: 'John Newton' }),
      songChange('b', 2, 'Be Thou My Vision'),
    ]);

    expect(store.getSyncState('workspace')).toEqual({
      epoch: 'epoch-1',
      cursor: 2,
      isResyncing: false,
    });
    expect(
      store.listSongs('workspace', '', false).map((song) => song.title),
    ).toEqual(['Amazing Grace', 'Be Thou My Vision']);
    expect(store.getSong('workspace', 'a')).toMatchObject({
      title: 'Amazing Grace',
    });
  });

  it('ignores a change older than the one already held (a page applied twice)', () => {
    apply('workspace', 'epoch-1', 3, [songChange('a', 3, 'New')]);
    apply('workspace', 'epoch-1', 1, [songChange('a', 1, 'Old')]);

    expect(store.getSong('workspace', 'a')).toMatchObject({ title: 'New' });
  });

  it('removes a deleted song, but not a newer copy of it', () => {
    apply('workspace', 'epoch-1', 1, [songChange('a', 1, 'A')]);
    apply('workspace', 'epoch-1', 2, [
      { id: 'a', syncVersion: 2, isDeleted: true, song: null },
    ]);
    expect(store.getSong('workspace', 'a')).toBeNull();

    apply('workspace', 'epoch-1', 5, [songChange('b', 5, 'B')]);
    apply('workspace', 'epoch-1', 4, [
      { id: 'b', syncVersion: 4, isDeleted: true, song: null },
    ]);
    expect(store.getSong('workspace', 'b')).not.toBeNull();
  });

  it('lists up to the limit, and one more when there are more to find', () => {
    const songs = Array.from({ length: LIBRARY_LIST_LIMIT + 5 }, (_, index) =>
      songChange(`song-${index}`, index + 1, `Song ${index}`),
    );
    apply('workspace', 'epoch-1', songs.length, songs);

    expect(store.listSongs('workspace', '', false)).toHaveLength(
      LIBRARY_LIST_LIMIT + 1,
    );
    expect(store.listSongs('workspace', 'Song 1004', false)).toHaveLength(1);
  });

  it('searches title and artist, case-insensitively, treating % and _ literally', () => {
    apply('workspace', 'epoch-1', 3, [
      songChange('a', 1, 'Amazing Grace', { artist: 'John Newton' }),
      songChange('b', 2, '100% Yes'),
      songChange('c', 3, 'Holy', { isArchived: true }),
    ]);

    expect(
      store.listSongs('workspace', 'NEWTON', false).map((song) => song.id),
    ).toEqual(['a']);
    expect(
      store.listSongs('workspace', '100%', false).map((song) => song.id),
    ).toEqual(['b']);
    expect(store.listSongs('workspace', '_', false)).toEqual([]);
    expect(
      store.listSongs('workspace', '', true).map((song) => song.id),
    ).toEqual(['c']);
  });

  it('keeps workspaces apart: a song id never overwrites another workspace’s row', () => {
    apply('one', 'epoch-1', 1, [songChange('a', 1, 'A')]);
    apply('two', 'epoch-2', 5, [songChange('a', 5, 'Imposter')]);

    expect(store.getSong('one', 'a')).toMatchObject({ title: 'A' });
    expect(store.getSong('two', 'a')).toBeNull();
  });

  it('resynchronises without ever emptying the library', () => {
    apply('workspace', 'old', 3, [
      songChange('kept', 1, 'Kept, old text'),
      songChange('gone', 2, 'Only in the old history'),
      songChange('other', 3, 'Other'),
    ]);

    store.beginResync('workspace', 'new');
    // Restored history reuses lower version numbers; it still wins.
    apply('workspace', 'new', 1, [songChange('kept', 1, 'Kept, new text')]);
    // Interrupted here: everything is still presentable.
    expect(
      store
        .listSongs('workspace', '', false)
        .map((song) => song.id)
        .sort(),
    ).toEqual(['gone', 'kept', 'other']);
    expect(store.getSyncState('workspace')).toMatchObject({
      epoch: 'new',
      cursor: 1,
      isResyncing: true,
    });

    apply('workspace', 'new', 2, [songChange('other', 2, 'Other')]);
    store.finishResync('workspace');

    expect(
      store
        .listSongs('workspace', '', false)
        .map((song) => song.id)
        .sort(),
    ).toEqual(['kept', 'other']);
    expect(store.getSong('workspace', 'kept')).toMatchObject({
      title: 'Kept, new text',
    });
    expect(store.getSyncState('workspace')?.isResyncing).toBe(false);
  });

  it('applies a page all or nothing', () => {
    expect(() =>
      apply('workspace', 'epoch-1', 2, [
        songChange('a', 1, 'A'),
        // NOT NULL title violated mid-page.
        {
          ...songChange('b', 2, 'B'),
          song: {
            ...songChange('b', 2, 'B').song,
            title: null as unknown as string,
          },
        },
      ]),
    ).toThrow();
    expect(store.getSong('workspace', 'a')).toBeNull();
    expect(store.getSyncState('workspace')).toBeNull();
  });

  const style = (
    id: string,
    syncVersion: number,
    flags: { isSongDefault?: boolean; isBibleDefault?: boolean } = {},
    font = 'sans',
  ) => ({
    id,
    syncVersion,
    isDeleted: false,
    style: {
      id,
      name: id,
      font,
      isSongDefault: false,
      isBibleDefault: false,
      ...flags,
    },
  });
  type Listed = {
    id: string;
    font: string;
    isSongDefault: boolean;
    isBibleDefault: boolean;
  };
  const listed = () =>
    store.listStyles('workspace').map((row) => row.style as Listed);
  /** Which styles are the defaults, for songs then the Bible. */
  const defaults = () => [
    listed()
      .filter((row) => row.isSongDefault)
      .map((row) => row.id),
    listed()
      .filter((row) => row.isBibleDefault)
      .map((row) => row.id),
  ];
  const playlist = (
    id: string,
    version: number,
    serviceDate: string | null,
  ) => ({
    id,
    syncVersion: version,
    isDeleted: false,
    playlist: { id, name: `Service ${id}`, serviceDate, items: [] },
  });

  it('keeps styles and playlists, and lists services newest first', () => {
    apply('workspace', 'epoch-1', 5, [], {
      styles: [
        style('Songs', 1, { isSongDefault: true }, 'serif'),
        style('Bible', 2, { isBibleDefault: true }),
      ],
      playlists: [
        playlist('p1', 3, '2026-11-08'),
        playlist('p2', 4, '2026-11-15'),
        playlist('p3', 5, null),
      ],
    });
    expect(listed().map((row) => row.id)).toEqual(['Bible', 'Songs']);
    expect(defaults()).toEqual([['Songs'], ['Bible']]);
    expect(store.listStyles('other')).toEqual([]);
    expect(store.listPlaylists('workspace').map((row) => row.id)).toEqual([
      'p2',
      'p1',
      'p3',
    ]);

    // A newer change replaces it; a page applied again changes nothing.
    const isSongDefault = true;
    apply('workspace', 'epoch-1', 6, [], {
      styles: [style('Songs', 6, { isSongDefault }, 'rounded')],
    });
    apply('workspace', 'epoch-1', 6, [], {
      styles: [style('Songs', 1, { isSongDefault }, 'serif')],
    });
    expect(listed()[1]).toMatchObject({ id: 'Songs', font: 'rounded' });

    apply('workspace', 'epoch-1', 7, [], {
      styles: [{ ...style('Bible', 7), isDeleted: true, style: null }],
    });
    expect(listed().map((row) => row.id)).toEqual(['Songs']);
  });

  it('has one default while a page carries only half of a change of default', () => {
    apply('workspace', 'epoch-1', 2, [], {
      styles: [style('old', 1, { isSongDefault: true }), style('new', 2)],
    });
    // The new default arrives first, then the old one without its flag.
    apply('workspace', 'epoch-1', 3, [], {
      styles: [style('new', 3, { isSongDefault: true })],
    });
    expect(defaults()[0]).toEqual(['new']);
    apply('workspace', 'epoch-1', 4, [], { styles: [style('old', 4)] });
    expect(defaults()[0]).toEqual(['new']);
  });

  it('counts the songs that name a style, as this laptop has them', () => {
    const named = (id: string, version: number, styleId: string | null) => {
      const change = songChange(id, version, id);
      return { ...change, song: { ...change.song, styleId } };
    };
    apply(
      'workspace',
      'epoch-1',
      5,
      [named('a', 2, 's'), named('b', 3, 's'), named('c', 4, 's')],
      { styles: [style('s', 1), style('t', 5)] },
    );
    const save = (id: string, styleId: string | null, isNew = false) => {
      const payload = named(id, 1, styleId).song;
      store.unsent.save({
        workspaceId: 'workspace',
        kind: 'song',
        id,
        isNew,
        input: { styleId },
        payload,
      });
    };
    save('a', 't');
    save('new', 't', true);
    store.unsent.delete('workspace', 'song', 'b');
    expect(
      store
        .listStyles('workspace')
        .map((row) => [(row.style as Listed).id, row.songCount]),
    ).toEqual([
      ['s', 1],
      ['t', 2],
    ]);
  });

  it('forgets styles and playlists the new history lacks when a resync finishes', () => {
    apply('workspace', 'old', 3, [], {
      styles: [style('Songs', 1), style('gone', 2)],
      playlists: [playlist('gone-playlist', 3, null)],
    });
    store.beginResync('workspace', 'new');
    apply('workspace', 'new', 1, [], {
      styles: [style('Songs', 1, {}, 'rounded')],
    });
    // The old copy stays presentable until the new history is complete.
    expect(listed()).toHaveLength(2);
    store.finishResync('workspace');
    expect(listed()).toMatchObject([{ id: 'Songs', font: 'rounded' }]);
    expect(store.listPlaylists('workspace')).toEqual([]);
  });

  it('carries an interrupted resync’s progress across migration 4', () => {
    const database = new Database(':memory:');
    migrateDatabase(database, MIGRATIONS.slice(0, 3));
    database.exec(
      `INSERT INTO resync_seen_songs (workspace_id, song_id) VALUES ('workspace', 'song-1')`,
    );
    database.exec(
      `INSERT INTO workspace_sync_states (workspace_id, epoch, cursor, last_synced_at)
       VALUES ('workspace', 'epoch', 50, 'now')`,
    );
    migrateDatabase(database, MIGRATIONS.slice(0, 4));
    expect(
      database
        .prepare('SELECT cursor FROM workspace_sync_states')
        .pluck()
        .get(),
    ).toBe(0);
    expect(database.prepare('SELECT * FROM resync_seen').all()).toEqual([
      { workspace_id: 'workspace', kind: 'song', id: 'song-1' },
    ]);
  });

  describe('background videos', () => {
    const hash = (digit: string) => digit.repeat(64);
    const media = (
      id: string,
      syncVersion: number,
      name: string,
      sha256: string,
      isDeleted = false,
    ) => ({
      id,
      syncVersion,
      isDeleted,
      media: isDeleted ? null : { id, name, sha256, contentType: 'video/mp4' },
    });

    it('keeps videos by name, and every workspace’s hashes once', () => {
      apply('workspace', 'epoch', 2, [], {
        media: [
          media('m1', 1, 'Waves', hash('a')),
          media('m2', 2, 'Clouds', hash('b')),
        ],
      });
      apply('other', 'epoch', 1, [], {
        media: [media('m3', 1, 'Waves too', hash('a'))],
      });
      expect(store.listMedia('workspace')).toEqual([
        expect.objectContaining({ id: 'm2', name: 'Clouds' }),
        expect.objectContaining({ id: 'm1', name: 'Waves' }),
      ]);
      expect(store.listMediaHashes().sort()).toEqual([hash('a'), hash('b')]);
    });

    it('ending a resynchronisation that is not under way removes nothing', () => {
      apply('workspace', 'epoch', 2, [songChange('a', 1, 'A')], {
        media: [media('m1', 2, 'Waves', hash('a'))],
        playlists: [
          {
            id: 'p1',
            syncVersion: 2,
            isDeleted: false,
            playlist: { id: 'p1', name: 'Sunday', serviceDate: null },
          },
        ],
      });
      store.finishResync('workspace');
      expect(store.listSongs('workspace', '', false)).toHaveLength(1);
      expect(store.listMedia('workspace')).toHaveLength(1);
      expect(store.listPlaylists('workspace')).toHaveLength(1);
    });

    it('removes a deleted video, and one the new history lacks', () => {
      apply('workspace', 'old', 2, [], {
        media: [
          media('kept', 1, 'Kept', hash('a')),
          media('gone', 2, 'Gone', hash('b')),
        ],
      });
      apply('workspace', 'old', 3, [], {
        media: [media('gone', 3, 'Gone', hash('b'), true)],
      });
      expect(store.listMediaHashes()).toEqual([hash('a')]);

      apply('workspace', 'old', 4, [], {
        media: [media('later', 4, 'Later', hash('c'))],
      });
      store.beginResync('workspace', 'new');
      apply('workspace', 'new', 1, [], {
        media: [media('kept', 1, 'Kept', hash('a'))],
      });
      store.finishResync('workspace');
      expect(store.listMedia('workspace')).toEqual([
        expect.objectContaining({ id: 'kept' }),
      ]);
    });
  });
});

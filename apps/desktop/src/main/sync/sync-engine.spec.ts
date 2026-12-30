import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ServerUnreachableError,
  UnexpectedResponseError,
} from '../api/api-client';
import type { SyncChanges } from '../api/api-schemas';
import { migrateDatabase } from '../database/migrations';
import { ContentStore, type SyncPage } from '../database/content-store';
import { SyncEngine, type SyncStatus } from './sync-engine';

const song = (id: string, syncVersion: number, title: string) => ({
  id,
  syncVersion,
  isDeleted: false,
  song: {
    id,
    workspaceId: 'workspace',
    title,
    artist: null,
    isArchived: false,
    styleId: null,
    syncVersion,
    createdAt: '2026-11-13T00:00:00.000Z',
    updatedAt: '2026-11-13T00:00:00.000Z',
    sections: [],
    arrangements: [],
  },
});

/** A fake server holding a list of changes, paged like the real feed. */
function fakeServer(epoch: string, changes: ReturnType<typeof song>[]) {
  const server = { epoch, changes, requests: [] as number[], isDown: false };
  const fetchChanges = async (
    _workspaceId: string,
    cursor: number,
    limit: number,
  ): Promise<SyncChanges> => {
    server.requests.push(cursor);
    if (server.isDown) throw new ServerUnreachableError(new Error('down'));
    const after = server.changes.filter(
      (change) => change.syncVersion > cursor,
    );
    const page = after.slice(0, limit);
    const latestVersion = Math.max(
      0,
      ...server.changes.map((change) => change.syncVersion),
    );
    return {
      epoch: server.epoch,
      latestVersion,
      nextCursor: page.at(-1)?.syncVersion ?? cursor,
      hasMore: after.length > limit,
      songs: page,
      styles: [],
      backgrounds: [],
      media: [],
      playlists: [],
    };
  };
  return { server, fetchChanges };
}

describe('SyncEngine', () => {
  let store: ContentStore;
  let statuses: SyncStatus[];
  let findIncompatibility: ReturnType<
    typeof vi.fn<() => Promise<string | null>>
  >;

  // The engine talks to the worker through DatabaseClient; here the same
  // ContentStore runs in-process.
  const database = () => ({
    getSyncState: async (workspaceId: string) =>
      store.getSyncState(workspaceId),
    applySyncPage: async (workspaceId: string, page: SyncPage) =>
      store.applySyncPage(workspaceId, page),
    beginResync: async (workspaceId: string, epoch: string) =>
      store.beginResync(workspaceId, epoch),
    finishResync: async (workspaceId: string) =>
      store.finishResync(workspaceId),
    reconcileUnsent: async (workspaceId: string) =>
      store.unsent.reconcile(workspaceId),
    countUnsent: async () => store.unsent.counts(),
  });

  const engineFor = (
    fetchChanges: ReturnType<typeof fakeServer>['fetchChanges'],
    syncBibleTranslations: () => Promise<boolean> = async () => false,
  ) =>
    new SyncEngine(
      {
        fetchChanges,
        database: database() as never,
        uploadUnsent: async () => false,
        syncBibleTranslations,
        findIncompatibility,
        now: () => new Date('2026-11-13T10:00:00.000Z'),
      },
      (status) => statuses.push(status),
    );

  beforeEach(() => {
    const sqlite = new Database(':memory:');
    migrateDatabase(sqlite);
    store = new ContentStore(sqlite);
    statuses = [];
    findIncompatibility = vi.fn(async () => null);
  });

  it('records the songs as synchronised when only the Bible fails', async () => {
    const { fetchChanges } = fakeServer('epoch-1', [song('song-1', 1, 'One')]);
    const engine = engineFor(fetchChanges, async () => {
      throw new Error('checksum mismatch');
    });
    await engine.syncWorkspace('workspace');
    const failed = {
      state: 'idle',
      lastSyncedAt: '2026-11-13T10:00:00.000Z',
      message: 'Bible translations were not updated: checksum mismatch',
    };
    await vi.waitFor(() => expect(statuses.at(-1)).toEqual(failed));
    // Still said after the next synchronisation, until a Bible run succeeds.
    await expect(engine.syncWorkspace('workspace')).resolves.toEqual(failed);
    expect(store.listSongs('workspace', '', false)).toHaveLength(1);
  });

  it('pulls every page and then only what changed since', async () => {
    const changes = Array.from({ length: 120 }, (_unused, index) =>
      song(`song-${index}`, index + 1, `Song ${index}`),
    );
    const { server, fetchChanges } = fakeServer('epoch-1', changes);
    const engine = engineFor(fetchChanges);

    await expect(engine.syncWorkspace('workspace')).resolves.toMatchObject({
      state: 'idle',
      lastSyncedAt: '2026-11-13T10:00:00.000Z',
    });
    expect(server.requests).toEqual([0, 100]);
    expect(store.listSongs('workspace', '', false)).toHaveLength(120);

    server.changes.push(song('song-0', 121, 'Renamed'));
    server.requests = [];
    await engine.syncWorkspace('workspace');
    expect(server.requests).toEqual([120]);
    expect(store.getSong('workspace', 'song-0')).toMatchObject({
      title: 'Renamed',
    });
  });

  it('rebuilds its copy when the server history was replaced', async () => {
    const { server, fetchChanges } = fakeServer('epoch-1', [
      song('a', 1, 'A'),
      song('b', 2, 'B'),
    ]);
    const engine = engineFor(fetchChanges);
    await engine.syncWorkspace('workspace');

    // A backup from before song B was restored: new epoch, older history.
    server.epoch = 'epoch-2';
    server.changes = [song('a', 1, 'A')];
    server.requests = [];
    await engine.syncWorkspace('workspace');

    expect(server.requests).toEqual([2, 0]);
    expect(store.getSong('workspace', 'b')).toBeNull();
    expect(store.getSyncState('workspace')).toEqual({
      epoch: 'epoch-2',
      cursor: 1,
      isResyncing: false,
    });
  });

  it('keeps the old copy presentable when a resync is interrupted, then resumes it', async () => {
    const { server, fetchChanges } = fakeServer('epoch-1', [
      song('a', 1, 'A'),
      song('b', 2, 'B'),
    ]);
    const engine = engineFor(fetchChanges);
    await engine.syncWorkspace('workspace');

    server.epoch = 'epoch-2';
    server.changes = Array.from({ length: 110 }, (_unused, index) =>
      song(`new-${index}`, index + 1, `New ${index}`),
    );
    // The connection drops after the first page of the new history.
    let calls = 0;
    const flaky: typeof fetchChanges = async (...callArguments) => {
      calls += 1;
      if (calls === 3) throw new ServerUnreachableError(new Error('gone'));
      return fetchChanges(...callArguments);
    };
    await expect(
      engineFor(flaky).syncWorkspace('workspace'),
    ).resolves.toMatchObject({
      state: 'offline',
    });
    // Nothing presentable was lost: old songs and the first new page.
    expect(store.getSong('workspace', 'a')).not.toBeNull();
    expect(store.getSong('workspace', 'b')).not.toBeNull();
    expect(store.listSongs('workspace', '', false)).toHaveLength(102);

    // Online again: the resync resumes and completes.
    await engineFor(fetchChanges).syncWorkspace('workspace');
    expect(store.listSongs('workspace', '', false)).toHaveLength(110);
    expect(store.getSong('workspace', 'a')).toBeNull();
    expect(store.getSyncState('workspace')?.isResyncing).toBe(false);
  });

  it('refuses a page that carries another workspace’s songs', async () => {
    const foreign = song('x', 1, 'X');
    foreign.song.workspaceId = 'someone-else';
    const { fetchChanges } = fakeServer('epoch-1', [foreign]);
    await expect(
      engineFor(fetchChanges).syncWorkspace('workspace'),
    ).resolves.toMatchObject({
      state: 'error',
    });
    expect(store.getSong('workspace', 'x')).toBeNull();
  });

  it('reports offline without touching the laptop’s copy', async () => {
    const { server, fetchChanges } = fakeServer('epoch-1', [song('a', 1, 'A')]);
    const engine = engineFor(fetchChanges);
    await engine.syncWorkspace('workspace');

    server.isDown = true;
    await expect(engine.syncWorkspace('workspace')).resolves.toMatchObject({
      state: 'offline',
      lastSyncedAt: '2026-11-13T10:00:00.000Z',
    });
    expect(store.getSong('workspace', 'a')).not.toBeNull();
  });

  it('joins a running synchronisation, then runs once more for what changed meanwhile', async () => {
    const { server, fetchChanges } = fakeServer('epoch-1', [song('a', 1, 'A')]);
    const engine = engineFor(fetchChanges);

    const first = engine.syncWorkspace('workspace');
    server.changes.push(song('b', 2, 'B'));
    const second = engine.syncWorkspace('workspace');
    expect(second).toBe(first);
    await Promise.all([first, second]);

    // A second request, from wherever the first run got to.
    expect(server.requests).toHaveLength(2);
    expect(store.getSong('workspace', 'b')).not.toBeNull();
  });

  it('rebuilds only between runs, so a page in flight never defeats the sweep', async () => {
    const { server, fetchChanges } = fakeServer(
      'epoch-1',
      Array.from({ length: 120 }, (_unused, index) =>
        song(`song-${index}`, index + 1, `Song ${index}`),
      ),
    );
    const engine = engineFor(fetchChanges);
    await engine.syncWorkspace('workspace');

    // A stray row the server's history does not contain.
    store.applySyncPage('workspace', {
      epoch: 'epoch-1',
      nextCursor: 120,
      songs: [song('stray', 500, 'Stray')],
      styles: [],
      backgrounds: [],
      media: [],
      playlists: [],
    });
    // A sync is paging when the rebuild is asked for.
    const running = engine.syncWorkspace('workspace');
    const rebuilt = engine.rebuildWorkspace('workspace');
    await running;
    await expect(rebuilt).resolves.toMatchObject({ state: 'idle' });

    const titles = store
      .listSongs('workspace', '', false)
      .map((row) => row.title);
    expect(titles).toHaveLength(120);
    expect(titles).not.toContain('Stray');
    expect(server.requests.at(-2)).toBe(0);
  });

  it('pulls the church chosen while another is syncing, not the first again', async () => {
    const { fetchChanges } = fakeServer('epoch-1', []);
    const asked: string[] = [];
    const engine = engineFor(async (workspaceId, cursor, limit) => {
      asked.push(workspaceId);
      return fetchChanges(workspaceId, cursor, limit);
    });

    const first = engine.syncWorkspace('church-a');
    const second = engine.syncWorkspace('church-b');
    expect(second).toBe(first);
    await second;

    expect(asked).toEqual(['church-a', 'church-b']);
  });

  it('rebuilds the church it was asked to, even when another is syncing', async () => {
    const { fetchChanges } = fakeServer('epoch-1', [song('a', 1, 'A')]);
    const engine = engineFor(fetchChanges);
    await engine.syncWorkspace('workspace');
    const resynced: string[] = [];
    const recording = database();
    const watched = new SyncEngine(
      {
        fetchChanges,
        database: {
          ...recording,
          beginResync: async (workspaceId: string, epoch: string) => {
            resynced.push(workspaceId);
            return recording.beginResync(workspaceId, epoch);
          },
        } as never,
        uploadUnsent: async () => false,
        syncBibleTranslations: async () => false,
        findIncompatibility,
        now: () => new Date('2026-11-13T10:00:00.000Z'),
      },
      () => undefined,
    );

    const running = watched.syncWorkspace('other');
    const rebuilt = watched.rebuildWorkspace('workspace');
    await running;
    await rebuilt;

    expect(resynced).toEqual(['workspace']);
  });

  it('does not wait for the Bible translations, and says when they arrive', async () => {
    const { fetchChanges } = fakeServer('epoch-1', [song('song-1', 1, 'One')]);
    let finish!: (hasChanged: boolean) => void;
    const bible = vi.fn(
      () => new Promise<boolean>((resolve) => (finish = resolve)),
    );
    const engine = engineFor(fetchChanges, bible);
    await engine.syncWorkspace('workspace');
    await engine.syncWorkspace('workspace');
    // The first is still downloading: never two at once.
    expect(bible).toHaveBeenCalledTimes(1);

    const reported = statuses.length;
    finish(true);
    await vi.waitFor(() => expect(statuses).toHaveLength(reported + 1));
    expect(statuses.at(-1)).toMatchObject({ state: 'idle', message: null });
  });

  it('says which side to update, and synchronises nothing until then', async () => {
    const { server, fetchChanges } = fakeServer('epoch-1', [
      song('song-1', 1, 'One'),
    ]);
    const engine = engineFor(fetchChanges);
    findIncompatibility.mockResolvedValue('Update this app.');
    await expect(engine.syncWorkspace('workspace')).resolves.toMatchObject({
      state: 'update-required',
      message: 'Update this app.',
    });
    expect(server.requests).toEqual([]);

    findIncompatibility.mockResolvedValue(null);
    await expect(engine.syncWorkspace('workspace')).resolves.toMatchObject({
      state: 'idle',
    });
    // Known compatible: not asked before every synchronisation.
    await engine.syncWorkspace('workspace');
    expect(findIncompatibility).toHaveBeenCalledTimes(2);
  });

  it('explains an answer it cannot read by the versions, when they differ', async () => {
    const { fetchChanges } = fakeServer('epoch-1', []);
    let isUnreadable = false;
    const engine = engineFor(async (...callArguments) => {
      if (isUnreadable) throw new UnexpectedResponseError(200, 'Unexpected.');
      return fetchChanges(...callArguments);
    });
    await engine.syncWorkspace('workspace');

    isUnreadable = true;
    await expect(engine.syncWorkspace('workspace')).resolves.toMatchObject({
      state: 'error',
      message: 'Unexpected.',
    });
    findIncompatibility.mockResolvedValue('Update this app.');
    await expect(engine.syncWorkspace('workspace')).resolves.toMatchObject({
      state: 'update-required',
    });
  });

  it('forgets when it last synchronised once another church is open', async () => {
    const { server, fetchChanges } = fakeServer('epoch-1', []);
    const engine = engineFor(fetchChanges);
    await engine.syncWorkspace('workspace');
    server.isDown = true;
    await expect(engine.syncWorkspace('workspace')).resolves.toMatchObject({
      lastSyncedAt: '2026-11-13T10:00:00.000Z',
    });
    await expect(engine.syncWorkspace('another')).resolves.toMatchObject({
      state: 'offline',
      lastSyncedAt: null,
    });
  });

  it('retries quietly while offline: the status changes only when it is back', async () => {
    const { server, fetchChanges } = fakeServer('epoch-1', []);
    const engine = engineFor(fetchChanges);
    server.isDown = true;
    await engine.syncWorkspace('workspace');
    statuses = [];
    await engine.syncWorkspace('workspace', { isQuiet: true });
    expect(statuses.map((status) => status.state)).toEqual(['offline']);
    // Asked for by the operator: shown.
    await engine.syncWorkspace('workspace');
    expect(statuses.map((status) => status.state)).toEqual([
      'offline',
      'syncing',
      'offline',
    ]);
  });
});

import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';

import type { SongInput, UnsentKind } from '../../shared/ipc-contract';
import { ApiError, ServerUnreachableError } from '../api/api-client';
import type { SyncChanges } from '../api/api-schemas';
import { ContentStore, type SyncPage } from '../database/content-store';
import { migrateDatabase } from '../database/migrations';
import type { UnsentSave } from '../database/unsent-store';
import { uploadUnsent } from './change-uploader';
import {
  composeBackground,
  composePlaylist,
  composeSong,
  composeStyle,
} from './local-content';
import { SyncEngine } from './sync-engine';

// Saving on the laptop and uploading afterwards, end to end below the
// screens: the real store, uploader and engine, against a small server that
// checks versions and ids as the API does.

const CHURCH = 'church';
const now = new Date('2026-12-29T00:00:00.000Z');

const songInput = (title: string, lyrics = 'Amazing grace'): SongInput => ({
  title,
  artist: null,
  sections: [
    {
      key: 'part-1',
      kind: 'verse',
      label: 'Verse 1',
      lyrics,
      slideStyles: [null],
      slideShortcutKeys: [null],
    },
  ],
  arrangements: [{ name: 'Default', isDefault: true, sectionKeys: ['part-1'] }],
});

const style = (textColor: string) => ({
  name: 'Style',
  textColor,
  font: 'sans',
  textScale: 100,
  textAlign: 'center',
  textBox: { left: 0, top: 0, width: 100, height: 100 },
});

type Row = {
  collection: string;
  id: string;
  syncVersion: number;
  payload: Record<string, unknown> | null;
};
type Send = Parameters<typeof uploadUnsent>[1]['send'];

class FakeServer {
  epoch = 'epoch-1';
  version = 0;
  rows = new Map<string, Row>();
  requests: string[] = [];
  isDown = false;
  /** Takes the next write, but its answer never arrives. */
  losesNextAnswer = false;
  refusal: ApiError | null = null;
  /** The path whose next request fails as a passing fault. */
  refusesOnce: string | null = null;
  isTooOld = false;
  /** Writes whose request timed out here, still to be carried out there. */
  delaysNextWrite = false;
  delayed: Array<() => void> = [];

  write(
    collection: string,
    id: string,
    payload: Record<string, unknown> | null,
  ): number {
    this.version += 1;
    this.rows.set(`${collection}/${id}`, {
      collection,
      id,
      syncVersion: this.version,
      payload: payload && { ...payload, syncVersion: this.version },
    });
    return this.version;
  }

  /** A style keeps the defaults it holds, and takes those it claims. */
  private settleDefaults(id: string, saved: Record<string, unknown> | null) {
    const held = this.payload('styles', id);
    for (const flag of ['isSongDefault', 'isBibleDefault']) {
      if (!saved) {
        if (held?.[flag]) {
          throw new ApiError(400, 'VALIDATION_FAILED', 'It is a default');
        }
      } else if (saved[flag]) {
        for (const row of [...this.rows.values()]) {
          if (row.collection === 'styles' && row.payload?.[flag]) {
            this.write('styles', row.id, { ...row.payload, [flag]: false });
          }
        }
      } else {
        saved[flag] = held?.[flag] ?? false;
      }
    }
  }

  payload(collection: string, id: string) {
    return this.rows.get(`${collection}/${id}`)?.payload ?? null;
  }

  readonly send: Send = async ({ method, path, kind, body }) => {
    if (this.isDown) throw new ServerUnreachableError(new Error('down'));
    this.requests.push(`${method} ${path}`);
    if (this.refusal) throw this.refusal;
    if (this.refusesOnce === path) {
      this.refusesOnce = null;
      throw new ApiError(503, 'EXTERNAL_SERVICE_UNAVAILABLE', 'Try later');
    }
    if (this.delaysNextWrite) {
      this.delaysNextWrite = false;
      this.delayed.push(() => void this.send({ method, path, kind, body }));
      throw new ServerUnreachableError(new Error('timed out'));
    }
    const [collection, pathId] = path.split('/') as [string, string?];
    const {
      id: bodyId,
      expectedSyncVersion,
      ...input
    } = (body ?? {}) as {
      id?: string;
      expectedSyncVersion?: number;
    };
    const id = pathId ?? bodyId!;
    const held = this.rows.get(`${collection}/${id}`);
    if (method === 'POST' && held) {
      if (held.payload) return held.syncVersion;
      throw new ApiError(409, 'RESOURCE_CONFLICT', 'This id is in use');
    }
    if ((method === 'PATCH' || method === 'DELETE') && !held?.payload) {
      throw new ApiError(404, 'RESOURCE_NOT_FOUND', 'Not found');
    }
    if (
      expectedSyncVersion !== undefined &&
      expectedSyncVersion !== held?.syncVersion
    ) {
      throw new ApiError(409, 'RESOURCE_CONFLICT', 'Changed elsewhere');
    }
    // As the server: a style it never had is refused, one it deleted is none.
    const { styleId } = input as { styleId?: string | null };
    const style = styleId ? this.rows.get(`styles/${styleId}`) : undefined;
    if (styleId && !style) {
      throw new ApiError(400, 'VALIDATION_FAILED', 'Not a style here');
    }
    if (style?.payload === null) Object.assign(input, { styleId: null });
    const saved = method === 'DELETE' ? null : compose(kind, id, input);
    if (kind === 'style') this.settleDefaults(id, saved);
    const version = this.write(collection, id, saved);
    if (this.losesNextAnswer) {
      this.losesNextAnswer = false;
      throw new ServerUnreachableError(new Error('timed out'));
    }
    return method === 'DELETE' ? null : version;
  };

  readonly fetchChanges = async (
    _workspaceId: string,
    cursor: number,
  ): Promise<SyncChanges> => {
    if (this.isDown) throw new ServerUnreachableError(new Error('down'));
    const changed = (collection: string, key: string) =>
      [...this.rows.values()]
        .filter(
          (row) => row.collection === collection && row.syncVersion > cursor,
        )
        .map((row) => ({
          id: row.id,
          syncVersion: row.syncVersion,
          isDeleted: row.payload === null,
          [key]: row.payload,
        }));
    return {
      epoch: this.epoch,
      latestVersion: this.version,
      nextCursor: this.version,
      hasMore: false,
      songs: changed('songs', 'song'),
      backgrounds: changed('backgrounds', 'background'),
      playlists: changed('playlists', 'playlist'),
      styles: changed('styles', 'style'),
      media: [],
    } as unknown as SyncChanges;
  };
}

function compose(kind: UnsentKind, id: string, input: object) {
  const item = { id, workspaceId: CHURCH, held: null, now };
  const payload =
    kind === 'song'
      ? composeSong(input as never, item)
      : kind === 'playlist'
        ? composePlaylist(input as never, item)
        : kind === 'background'
          ? composeBackground(input as never, item)
          : composeStyle(input as never, item);
  return { ...payload } as Record<string, unknown>;
}

describe('saving on the laptop', () => {
  let server: FakeServer;
  let store: ContentStore;
  let engine: SyncEngine;

  // The engine and uploader reach the worker through DatabaseClient; here the
  // same store runs in-process.
  const database = () => {
    const { unsent } = store;
    return {
      getSyncState: async (id: string) => store.getSyncState(id),
      applySyncPage: async (id: string, page: SyncPage) =>
        store.applySyncPage(id, page),
      beginResync: async (id: string, epoch: string) =>
        store.beginResync(id, epoch),
      finishResync: async (id: string) => store.finishResync(id),
      reconcileUnsent: async (id: string) => unsent.reconcile(id),
      countUnsent: async () => unsent.counts(),
      listUploads: async (id: string) => unsent.listUploads(id),
      markSending: async (...a: Parameters<typeof unsent.markSending>) =>
        unsent.markSending(...a),
      markSent: async (...a: Parameters<typeof unsent.markSent>) =>
        unsent.markSent(...a),
      setUnsentProblem: async (...a: Parameters<typeof unsent.setProblem>) =>
        unsent.setProblem(...a),
    };
  };

  const save = (
    kind: UnsentKind,
    id: string,
    input: object,
    options: Partial<Pick<UnsentSave, 'isNew' | 'expectedVersion'>> = {},
  ) =>
    store.unsent.save({
      workspaceId: CHURCH,
      kind,
      id,
      isNew: false,
      input,
      payload: compose(kind, id, input),
      ...options,
    });
  const sync = () => engine.syncWorkspace(CHURCH);
  const titles = () =>
    store
      .listSongs(CHURCH, '', false)
      .map(({ title, unsent }) => [title, unsent]);
  const states = () =>
    store.unsent.summaries(CHURCH).map(({ id, state }) => [id, state]);
  const versionOf = (songId: string) =>
    (store.getSong(CHURCH, songId) as { syncVersion: number }).syncVersion;

  beforeEach(() => {
    const sqlite = new Database(':memory:');
    migrateDatabase(sqlite);
    store = new ContentStore(sqlite);
    server = new FakeServer();
    engine = new SyncEngine(
      {
        fetchChanges: server.fetchChanges,
        database: database() as never,
        uploadUnsent: (workspaceId, refused) =>
          uploadUnsent(
            workspaceId,
            {
              send: server.send,
              checkServer: async () => {
                if (server.isTooOld) throw new Error('Update the server.');
              },
              database: database() as never,
            },
            refused,
          ),
        syncBibleTranslations: async () => false,
        findIncompatibility: async () => null,
        now: () => now,
      },
      () => undefined,
    );
  });

  it('shows a song made offline at once, and uploads it once online', async () => {
    server.isDown = true;
    save('song', 'a', songInput('Grace'), { isNew: true });
    await expect(sync()).resolves.toMatchObject({ state: 'offline' });
    expect(titles()).toEqual([['Grace', 'waiting']]);
    expect(store.listSongs(CHURCH, 'GRA', false)).toHaveLength(1);
    expect(store.listSongs(CHURCH, 'hymn', false)).toHaveLength(0);

    server.isDown = false;
    await sync();
    expect(titles()).toEqual([['Grace', null]]);
    expect(server.payload('songs', 'a')).toMatchObject({ title: 'Grace' });
    expect(store.unsent.counts()).toEqual([]);
  });

  it('uploads several edits of one song as its latest version only', async () => {
    server.isDown = true;
    save('song', 'a', songInput('One'), { isNew: true });
    save('song', 'a', songInput('Two'), { expectedVersion: versionOf('a') });
    save('song', 'a', songInput('Three'), { expectedVersion: versionOf('a') });
    server.isDown = false;
    await sync();
    expect(server.requests).toEqual(['POST songs']);
    expect(server.payload('songs', 'a')).toMatchObject({ title: 'Three' });
  });

  it('keeps an edit through every synchronisation until it is uploaded', async () => {
    server.write('songs', 'a', compose('song', 'a', songInput('Theirs')));
    await sync();
    save('song', 'a', songInput('Mine'), { expectedVersion: versionOf('a') });
    store.beginResync(CHURCH, 'epoch-1');
    store.finishResync(CHURCH);
    expect(titles()).toEqual([['Mine', 'waiting']]);
  });

  it('accepts a second edit made from the copy it uploaded meanwhile', async () => {
    save('song', 'a', songInput('One'), { isNew: true });
    const opened = versionOf('a');
    await sync();
    expect(versionOf('a')).not.toBe(opened);
    expect(
      save('song', 'a', songInput('Two'), { expectedVersion: opened }),
    ).not.toBeNull();
    await sync();
    expect(server.payload('songs', 'a')).toMatchObject({ title: 'Two' });
  });

  it('says so when the song changed on this laptop since it was opened', async () => {
    server.write('songs', 'a', compose('song', 'a', songInput('First')));
    await sync();
    const opened = versionOf('a');
    server.write('songs', 'a', compose('song', 'a', songInput('Newer')));
    await sync();
    expect(
      save('song', 'a', songInput('Mine'), { expectedVersion: opened }),
    ).toBeNull();
    expect(titles()).toEqual([['Newer', null]]);

    // Saved anyway: over the newer copy, which the operator has seen.
    save('song', 'a', songInput('Mine'));
    await sync();
    expect(server.payload('songs', 'a')).toMatchObject({ title: 'Mine' });
  });

  describe('when the same song was changed on another laptop', () => {
    beforeEach(async () => {
      server.write('songs', 'a', compose('song', 'a', songInput('First')));
      await sync();
      save('song', 'a', songInput('Mine'), { expectedVersion: versionOf('a') });
      server.write('songs', 'a', compose('song', 'a', songInput('Theirs')));
      await sync();
    });

    it('overwrites neither, and asks', () => {
      expect(states()).toEqual([['a', 'conflict']]);
      expect(titles()).toEqual([['Mine', 'conflict']]);
      expect(server.payload('songs', 'a')).toMatchObject({ title: 'Theirs' });
    });

    it('uploads mine when kept', async () => {
      store.unsent.resolve(CHURCH, 'song', 'a', 'keep', 'unused');
      await sync();
      expect(server.payload('songs', 'a')).toMatchObject({ title: 'Mine' });
      expect(titles()).toEqual([['Mine', null]]);
    });

    it('shows theirs when mine is discarded', async () => {
      store.unsent.resolve(CHURCH, 'song', 'a', 'discard', 'unused');
      await sync();
      expect(titles()).toEqual([['Theirs', null]]);
    });

    it('still asks after more edits here', async () => {
      save('song', 'a', songInput('Mine again'), {
        expectedVersion: versionOf('a'),
      });
      await sync();
      expect(states()).toEqual([['a', 'conflict']]);
      expect(server.payload('songs', 'a')).toMatchObject({ title: 'Theirs' });
    });
  });

  it('restores a song deleted elsewhere as a new one, or lets it go', async () => {
    for (const id of ['a', 'b']) {
      server.write('songs', id, compose('song', id, songInput(id)));
    }
    await sync();
    for (const id of ['a', 'b']) {
      save('song', id, songInput(`${id} edited`), {
        expectedVersion: versionOf(id),
      });
      server.write('songs', id, null);
    }
    await sync();
    expect(states()).toEqual([
      ['a', 'deleted'],
      ['b', 'deleted'],
    ]);
    store.unsent.resolve(CHURCH, 'song', 'a', 'keep', 'a2');
    store.unsent.resolve(CHURCH, 'song', 'b', 'discard', 'b2');
    await sync();
    expect(titles()).toEqual([['a edited', null]]);
    expect(server.payload('songs', 'a2')).toMatchObject({ title: 'a edited' });
  });

  describe('when an upload arrives but its answer is lost', () => {
    it('does not make a second song', async () => {
      save('song', 'a', songInput('Grace'), { isNew: true });
      server.losesNextAnswer = true;
      await expect(sync()).resolves.toMatchObject({ state: 'offline' });
      await sync();
      expect(server.requests).toEqual(['POST songs']);
      expect(store.unsent.counts()).toEqual([]);
    });

    it('sends what was edited since over it, without asking', async () => {
      save('song', 'a', songInput('One'), { isNew: true });
      server.losesNextAnswer = true;
      await sync();
      save('song', 'a', songInput('Two'), { expectedVersion: versionOf('a') });
      await sync();
      expect(server.requests).toEqual(['POST songs', 'PATCH songs/a']);
      expect(server.payload('songs', 'a')).toMatchObject({ title: 'Two' });
      expect(states()).toEqual([]);
    });
  });

  it('keeps an edit made while the previous one uploads', async () => {
    save('song', 'a', songInput('One'), { isNew: true });
    const send = server.send;
    let hasEdited = false;
    const editing: Send = async (request) => {
      const version = await send(request);
      if (!hasEdited) {
        hasEdited = true;
        save('song', 'a', songInput('Two'), {
          expectedVersion: versionOf('a'),
        });
      }
      return version;
    };
    Object.assign(server, { send: editing });
    await sync();
    expect(server.payload('songs', 'a')).toMatchObject({ title: 'Two' });
    expect(states()).toEqual([]);
  });

  it('sends an edit over a create the server finishes late', async () => {
    save('song', 'a', songInput('One'), { isNew: true });
    server.delaysNextWrite = true;
    await sync();
    save('song', 'a', songInput('Two'), { expectedVersion: versionOf('a') });
    // The first create lands between this synchronisation's pull and upload.
    const send = server.send;
    Object.assign(server, {
      send: (async (request) => {
        for (const write of server.delayed.splice(0)) write();
        return send(request);
      }) satisfies Send,
    });
    await sync();
    expect(server.payload('songs', 'a')).toMatchObject({ title: 'Two' });
    expect(titles()).toEqual([['Two', null]]);
    expect(states()).toEqual([]);
  });

  it('never sends what was deleted while the others uploaded', async () => {
    const sunday = { name: 'Sunday', serviceDate: null, items: [] };
    save('song', 'a', songInput('Grace'), { isNew: true });
    save('playlist', 'p', sunday, { isNew: true });
    const send = server.send;
    Object.assign(server, {
      send: (async (request) => {
        if (request.kind === 'song')
          store.unsent.delete(CHURCH, 'playlist', 'p');
        return send(request);
      }) satisfies Send,
    });
    await sync();
    expect(server.requests).toEqual(['POST songs']);
    expect(store.listPlaylists(CHURCH)).toEqual([]);
  });

  it('keeps every change waiting for a server too old to take it', async () => {
    save('song', 'a', songInput('Grace'), { isNew: true });
    server.isTooOld = true;
    await expect(sync()).resolves.toMatchObject({
      state: 'error',
      message: 'Update the server.',
    });
    expect(server.requests).toEqual([]);
    expect(states()).toEqual([['a', 'waiting']]);
  });

  describe('deleting a playlist', () => {
    const playlist = (name: string) => ({ name, serviceDate: null, items: [] });

    it('asks when it was changed on another laptop, and does as chosen', async () => {
      for (const id of ['p', 'q']) {
        server.write('playlists', id, compose('playlist', id, playlist(id)));
      }
      await sync();
      for (const id of ['p', 'q']) {
        store.unsent.delete(CHURCH, 'playlist', id);
        server.write(
          'playlists',
          id,
          compose('playlist', id, playlist(`${id} reworked`)),
        );
      }
      await sync();
      expect(server.requests).toEqual([]);
      expect(states()).toEqual([
        ['p', 'conflict'],
        ['q', 'conflict'],
      ]);

      store.unsent.resolve(CHURCH, 'playlist', 'p', 'keep', 'unused');
      store.unsent.resolve(CHURCH, 'playlist', 'q', 'discard', 'unused');
      await sync();
      expect(server.payload('playlists', 'p')).toBeNull();
      expect(store.listPlaylists(CHURCH)).toMatchObject([
        { name: 'q reworked' },
      ]);
    });

    it('does not ask over this laptop’s own upload whose answer was lost', async () => {
      save('playlist', 'p', playlist('Sunday'), { isNew: true });
      server.losesNextAnswer = true;
      await sync();
      store.unsent.delete(CHURCH, 'playlist', 'p');
      await sync();
      expect(server.payload('playlists', 'p')).toBeNull();
      expect(states()).toEqual([]);
    });
  });

  it('uploads a playlist after the song it names, and holds it without', async () => {
    save(
      'playlist',
      'p',
      {
        name: 'Sunday',
        serviceDate: null,
        items: [{ kind: 'song', songId: 'a' }],
      },
      { isNew: true },
    );
    save('song', 'a', songInput('Grace'), { isNew: true });

    server.refusal = new ApiError(400, 'VALIDATION_FAILED', 'Too long');
    await sync();
    expect(server.requests).toEqual(['POST songs']);
    expect(states()).toEqual([
      ['p', 'waiting'],
      ['a', 'refused'],
    ]);

    // Whatever stopped it is settled: the next synchronisation sends both.
    server.refusal = null;
    server.requests = [];
    await sync();
    expect(server.requests).toEqual(['POST songs', 'POST playlists']);
    expect(states()).toEqual([]);
    expect(store.listPlaylists(CHURCH)).toMatchObject([
      { name: 'Sunday', unsent: null },
    ]);
  });

  it('keeps a refused change with the server’s reason', async () => {
    save('song', 'a', songInput('Grace'), { isNew: true });
    server.refusal = new ApiError(
      403,
      'PERMISSION_DENIED',
      'You may not add songs.',
    );
    await expect(sync()).resolves.toMatchObject({ state: 'idle' });
    expect(store.unsent.summaries(CHURCH)).toMatchObject([
      { state: 'refused', message: 'You may not add songs.' },
    ]);
    expect(store.unsent.counts()).toEqual([
      { workspaceId: CHURCH, unsentCount: 1, problemCount: 1 },
    ]);
  });

  it('deletes offline, and forgets what the server never had', async () => {
    const dusk = { name: 'Dusk', kind: 'solid', color: '#102030' };
    server.write('backgrounds', 'b', compose('background', 'b', dusk));
    await sync();
    server.isDown = true;
    store.unsent.delete(CHURCH, 'background', 'b');
    save(
      'playlist',
      'p',
      { name: 'x', serviceDate: null, items: [] },
      {
        isNew: true,
      },
    );
    store.unsent.delete(CHURCH, 'playlist', 'p');
    expect(store.listBackgrounds(CHURCH)).toEqual([]);
    expect(store.listPlaylists(CHURCH)).toEqual([]);

    server.isDown = false;
    await sync();
    expect(server.requests).toEqual(['DELETE backgrounds/b']);
    expect(server.payload('backgrounds', 'b')).toBeNull();
    expect(store.unsent.counts()).toEqual([]);
  });

  it('lets the last upload of a background and a style win', async () => {
    const solid = (color: string) => ({ name: 'B', kind: 'solid', color });
    server.write(
      'backgrounds',
      'b',
      compose('background', 'b', solid('#000000')),
    );
    server.write('styles', 's', compose('style', 's', style('#000000')));
    await sync();
    save('background', 'b', solid('#111111'));
    save('style', 's', style('#aaaaaa'));
    server.write(
      'backgrounds',
      'b',
      compose('background', 'b', solid('#222222')),
    );
    server.write('styles', 's', compose('style', 's', style('#bbbbbb')));
    expect(store.listStyles(CHURCH)).toMatchObject([
      { style: { textColor: '#aaaaaa' }, unsent: 'waiting' },
    ]);
    await sync();
    expect(states()).toEqual([]);
    expect(server.payload('backgrounds', 'b')).toMatchObject({
      color: '#111111',
    });
    expect(server.payload('styles', 's')).toMatchObject({
      textColor: '#aaaaaa',
    });
  });

  describe('styles', () => {
    /** The names of the defaults for songs, and the ones each side has. */
    const songDefaults = () => ({
      here: store
        .listStyles(CHURCH)
        .map((row) => row.style as { id: string; isSongDefault: boolean })
        .filter((row) => row.isSongDefault)
        .map((row) => row.id),
      server: [...server.rows.values()]
        .filter((row) => row.payload?.isSongDefault)
        .map((row) => row.id),
    });

    beforeEach(async () => {
      server.write('styles', 'old', {
        ...compose('style', 'old', style('#000000')),
        isSongDefault: true,
      });
      server.write('styles', 'new', compose('style', 'new', style('#111111')));
      server.write('styles', 'x', compose('style', 'x', style('#111111')));
      await sync();
      server.requests = [];
    });

    it('uploads a style before the song that uses it, and holds the song without', async () => {
      server.isDown = true;
      save('song', 'a', { ...songInput('A'), styleId: 's' }, { isNew: true });
      save('style', 's', style('#222222'), { isNew: true });
      await sync();
      server.isDown = false;
      server.refusal = new ApiError(403, 'PERMISSION_DENIED', 'Not allowed');
      await sync();
      expect(server.requests).toEqual(['POST styles']);
      server.refusal = null;
      await sync();
      expect(server.requests.slice(1)).toEqual(['POST styles', 'POST songs']);
      expect(server.payload('songs', 'a')).toMatchObject({ styleId: 's' });
      expect(states()).toEqual([]);
    });

    it('changes a default offline, and deletes the one it replaced', async () => {
      server.isDown = true;
      save('style', 'new', { ...style('#111111'), isSongDefault: true });
      store.unsent.delete(CHURCH, 'style', 'old');
      // Saved again since, so after the deletion.
      save('style', 'new', { ...style('#333333'), isSongDefault: true });
      expect(songDefaults()).toEqual({ here: ['new'], server: ['old'] });
      server.isDown = false;
      await sync();
      expect(server.requests).toEqual([
        'PATCH styles/new',
        'DELETE styles/old',
      ]);
      expect(songDefaults()).toEqual({ here: ['new'], server: ['new'] });
      expect(states()).toEqual([]);
    });

    it('keeps the default chosen elsewhere when this laptop only edited the old one', async () => {
      server.isDown = true;
      save('style', 'old', style('#444444'));
      expect(songDefaults().here).toEqual(['old']);
      server.isDown = false;
      await server.send({
        method: 'PATCH',
        path: 'styles/new',
        kind: 'style',
        body: { ...style('#111111'), isSongDefault: true },
      });
      await sync();
      expect(songDefaults()).toEqual({ here: ['new'], server: ['new'] });
      expect(server.payload('styles', 'old')).toMatchObject({
        textColor: '#444444',
      });
    });

    it('gives a song the default when its style never reached the server', async () => {
      server.isDown = true;
      save('style', 's', style('#222222'), { isNew: true });
      save('song', 'a', { ...songInput('A'), styleId: 's' }, { isNew: true });
      store.unsent.delete(CHURCH, 'style', 's');
      server.isDown = false;
      await sync();
      expect(server.requests).toEqual(['POST songs']);
      expect(server.payload('songs', 'a')).toMatchObject({ styleId: null });
      expect(states()).toEqual([]);
    });

    it('does so also when that style was sent once and never arrived', async () => {
      save('style', 's', style('#222222'), { isNew: true });
      server.refusal = new ApiError(
        503,
        'EXTERNAL_SERVICE_UNAVAILABLE',
        'Try later',
      );
      await sync();
      server.refusal = null;
      save('song', 'a', { ...songInput('A'), styleId: 's' }, { isNew: true });
      store.unsent.delete(CHURCH, 'style', 's');
      await sync();
      expect(server.payload('songs', 'a')).toMatchObject({ styleId: null });
      expect(states()).toEqual([]);
    });

    it('keeps the default chosen last when an earlier choice is sent late', async () => {
      server.isDown = true;
      save('style', 'x', { ...style('#222222'), isSongDefault: true });
      save('style', 'new', { ...style('#111111'), isSongDefault: true });
      expect(songDefaults().here).toEqual(['new']);
      server.isDown = false;
      server.refusesOnce = 'styles/x';
      await sync();
      await sync();
      expect(songDefaults()).toEqual({ here: ['new'], server: ['new'] });
    });

    it('deletes the old default only once the new one has arrived', async () => {
      save('style', 'new', { ...style('#111111'), isSongDefault: true });
      store.unsent.delete(CHURCH, 'style', 'old');
      server.refusesOnce = 'styles/new';
      await sync();
      expect(server.requests).toEqual(['PATCH styles/new']);
      await sync();
      expect(server.payload('styles', 'old')).toBeNull();
      expect(states()).toEqual([]);
    });

    it('asks when a song’s style was changed on two laptops', async () => {
      server.write('songs', 'a', compose('song', 'a', songInput('A')));
      await sync();
      save(
        'song',
        'a',
        { ...songInput('A'), styleId: 'old' },
        { expectedVersion: versionOf('a') },
      );
      server.write(
        'songs',
        'a',
        compose('song', 'a', { ...songInput('A'), styleId: 'new' }),
      );
      await sync();
      expect(states()).toEqual([['a', 'conflict']]);
    });
  });

  it('asks after the server was restored, though the version number matches', async () => {
    server.write('songs', 'a', compose('song', 'a', songInput('Before')));
    await sync();
    save('song', 'a', songInput('Mine'), { expectedVersion: versionOf('a') });
    server.epoch = 'epoch-2';
    server.version = 0;
    server.rows.clear();
    server.write('songs', 'a', compose('song', 'a', songInput('Another')));
    await sync();
    expect(states()).toEqual([['a', 'conflict']]);
  });

  it('uploads what was left in another church too', async () => {
    store.unsent.save({
      workspaceId: 'branch',
      kind: 'song',
      id: 'x',
      isNew: true,
      input: songInput('Left behind'),
      payload: compose('song', 'x', songInput('Left behind')),
    });
    await sync();
    expect(server.requests).toEqual(['POST songs']);
  });
});

import Database from 'better-sqlite3';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SyncStatus } from './sync/sync-engine';
import { ServerUnreachableError } from './api/api-client';
import type { Session } from './auth/session';
import { ContentStore, type SyncPage } from './database/content-store';
import type { DatabaseClient } from './database/database-client';
import { migrateDatabase } from './database/migrations';
import {
  accountDirectoryOf,
  finishRemovals,
  OpenAccount,
} from './open-account';

const WORKSPACE_ID = 'b3e0b7b0-3f0c-4b0e-9c39-0d6f3a1f2c11';
const account = {
  origin: 'https://church.test',
  userId: 'user-1',
  email: 'operator@church.test',
  displayName: 'Operator',
  isPasswordChangeRequired: false,
};

describe('OpenAccount', () => {
  let accountsDirectory: string;
  let directory: string;
  let store: ContentStore;
  let request: ReturnType<typeof vi.fn>;
  let statuses: SyncStatus[];
  let crash: () => void;
  let opened: OpenAccount;
  let isLive: boolean;
  let signedInUserId: string;
  let hashesInUse: string[];
  let openedDatabases: Array<{ close: ReturnType<typeof vi.fn> }>;

  const open = () =>
    new OpenAccount({
      account,
      directory,
      openDatabase: (_path, onUnexpectedStop) => {
        crash = onUnexpectedStop;
        const client = {
          getSyncState: async (id: string) => store.getSyncState(id),
          applySyncPage: async (id: string, page: SyncPage) =>
            store.applySyncPage(id, page),
          beginResync: async (id: string, epoch: string) =>
            store.beginResync(id, epoch),
          finishResync: async (id: string) => store.finishResync(id),
          reconcileUnsent: async (id: string) => store.unsent.reconcile(id),
          countUnsent: async () => store.unsent.counts(),
          listUploads: async (id: string) => store.unsent.listUploads(id),
          markSending: async (
            ...parameters: Parameters<typeof store.unsent.markSending>
          ) => store.unsent.markSending(...parameters),
          setUnsentProblem: async (
            ...parameters: Parameters<typeof store.unsent.setProblem>
          ) => store.unsent.setProblem(...parameters),
          listMedia: async () => [],
          listMediaHashes: async () => [],
          listBibleTranslations: async () => [],
          close: vi.fn(async () => undefined),
        };
        openedDatabases.push(client);
        return client as unknown as DatabaseClient;
      },
      session: () =>
        ({
          request,
          getAccount: () => ({ ...account, userId: signedInUserId }),
        }) as unknown as Session,
      findIncompatibility: async () => null,
      workspaceId: () => WORKSPACE_ID,
      fetchFunction: () => Promise.reject(new Error('no downloads here')),
      isLive: () => isLive,
      hashesInUse: () => hashesInUse,
      onSyncStatus: (status) => statuses.push(status),
      onMediaFiles: () => undefined,
    });

  const emptyPage = {
    epoch: 'epoch-1',
    latestVersion: 0,
    nextCursor: 0,
    hasMore: false,
    songs: [],
    styles: [],
    backgrounds: [],
    media: [],
    playlists: [],
  };
  const syncRequests = () =>
    request.mock.calls.filter(([{ path }]) => path.includes('/sync/changes'));

  beforeEach(() => {
    vi.useFakeTimers();
    accountsDirectory = mkdtempSync(join(tmpdir(), 'pakita-accounts-'));
    directory = accountDirectoryOf(accountsDirectory, account);
    const sqlite = new Database(':memory:');
    migrateDatabase(sqlite);
    store = new ContentStore(sqlite);
    statuses = [];
    isLive = false;
    signedInUserId = account.userId;
    hashesInUse = [];
    openedDatabases = [];
    request = vi.fn(async ({ path }: { path: string }) =>
      path.includes('/sync/changes') ? emptyPage : [],
    );
    opened = open();
  });
  afterEach(async () => {
    await opened.close({ deletesContent: false });
    vi.useRealTimers();
    rmSync(accountsDirectory, { recursive: true, force: true });
  });

  it('never has two synchronisations under way, however often it is started', async () => {
    let underWay = 0;
    let most = 0;
    request.mockImplementation(async ({ path }: { path: string }) => {
      if (!path.includes('/sync/changes')) return [];
      underWay += 1;
      most = Math.max(most, underWay);
      await new Promise((resolve) => setTimeout(resolve, 100));
      underWay -= 1;
      return emptyPage;
    });
    opened.startSync();
    await vi.advanceTimersByTimeAsync(50);
    opened.startSync();
    opened.startSync();
    await vi.advanceTimersByTimeAsync(1_000);

    expect(syncRequests().length).toBeGreaterThan(1);
    expect(most).toBe(1);
  });

  it('synchronises in the background until it is stopped', async () => {
    opened.startSync();
    await vi.advanceTimersByTimeAsync(0);
    expect(syncRequests()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(syncRequests()).toHaveLength(2);

    opened.stopSync();
    const reported = statuses.length;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await opened.syncNow();
    expect(syncRequests()).toHaveLength(2);
    expect(statuses).toHaveLength(reported);
  });

  it('tries again soon while offline', async () => {
    let isDown = true;
    request.mockImplementation(async ({ path }: { path: string }) => {
      if (isDown) throw new ServerUnreachableError(new Error('down'));
      return path.includes('/sync/changes') ? emptyPage : [];
    });
    opened.startSync();
    await vi.advanceTimersByTimeAsync(41_000);
    expect(syncRequests()).toHaveLength(3);

    isDown = false;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(statuses.at(-1)?.state).toBe('idle');
    // Back: at the ordinary pace again.
    const attempts = syncRequests().length;
    await vi.advanceTimersByTimeAsync(50_000);
    expect(syncRequests()).toHaveLength(attempts);
  });

  it('keeps a file no church holds any more while it is on screen, or anything is', async () => {
    const hash = 'a'.repeat(64);
    const file = opened.mediaFolder.pathOf(`${hash}.mp4`);
    mkdirSync(opened.mediaFolder.directory, { recursive: true });
    writeFileSync(file, 'waves');
    vi.useRealTimers();
    const synchronise = async () => {
      await opened.syncNow();
      await new Promise((resolve) => setTimeout(resolve, 50));
    };

    isLive = true;
    opened.startSync();
    await synchronise();
    expect(existsSync(file)).toBe(true);

    isLive = false;
    hashesInUse = [hash];
    await synchronise();
    expect(existsSync(file)).toBe(true);

    hashesInUse = [];
    await synchronise();
    expect(existsSync(file)).toBe(false);
  });

  it('never sends its changes once someone else has signed in', async () => {
    store.unsent.save({
      workspaceId: WORKSPACE_ID,
      kind: 'background',
      id: 'background-1',
      isNew: true,
      input: { name: 'Deep blue' },
      payload: { name: 'Deep blue' },
    });
    const uploads = () =>
      request.mock.calls.filter(([{ path }]) => path.endsWith('/backgrounds'));
    // They sign in between this run's download and its upload.
    request.mockImplementation(async ({ path }: { path: string }) => {
      if (!path.includes('/sync/changes')) return [];
      signedInUserId = 'user-2';
      return emptyPage;
    });
    opened.startSync();
    await vi.advanceTimersByTimeAsync(100);
    expect(uploads()).toHaveLength(0);
    expect(statuses.at(-1)?.state).toBe('sign-in-required');
    // Theirs again: the change was kept, and goes now.
    signedInUserId = account.userId;
    request.mockImplementation(async ({ path }: { path: string }) =>
      path.includes('/sync/changes') ? emptyPage : [],
    );
    await opened.syncNow();
    expect(uploads()).toHaveLength(1);
  });

  it('reopens a crashed database and carries on synchronising', async () => {
    opened.startSync();
    await vi.advanceTimersByTimeAsync(0);
    const before = opened.database;
    crash();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(opened.database).not.toBe(before);
    expect(syncRequests()).toHaveLength(2);
  });

  it('closes for good: nothing synchronises, and no crash reopens it', async () => {
    opened.startSync();
    crash();
    await opened.close({ deletesContent: false });
    crash();
    opened.startSync();
    await vi.advanceTimersByTimeAsync(10 * 60_000);

    expect(openedDatabases).toHaveLength(1);
    expect(openedDatabases[0]?.close).toHaveBeenCalledTimes(1);
    expect(syncRequests()).toHaveLength(0);
    expect(existsSync(directory)).toBe(true);
  });

  it('deletes the content it held when asked to', async () => {
    writeFileSync(join(directory, 'pakita.sqlite'), 'songs');
    await opened.close({ deletesContent: true });
    expect(existsSync(directory)).toBe(false);
    expect(existsSync(`${directory}.removed`)).toBe(false);
  });

  it('keeps what an account signed in to again holds, though its removal could not finish', async () => {
    await opened.close({ deletesContent: false });
    writeFileSync(`${directory}.removed`, '');
    // Another program holds a file: nothing in the folder can be deleted.
    const held = join(directory, 'held');
    mkdirSync(held);
    writeFileSync(join(held, 'file'), '');
    chmodSync(held, 0o500);
    try {
      opened = open();
    } finally {
      chmodSync(held, 0o700);
    }
    writeFileSync(join(directory, 'pakita.sqlite'), 'songs');

    finishRemovals(accountsDirectory);
    expect(existsSync(join(directory, 'pakita.sqlite'))).toBe(true);
  });

  it('finishes a removal that was cut short, and only that one', () => {
    const other = accountDirectoryOf(accountsDirectory, {
      ...account,
      userId: 'user-2',
    });
    mkdirSync(other);
    writeFileSync(join(other, 'pakita.sqlite'), 'songs');
    writeFileSync(`${other}.removed`, '');

    finishRemovals(accountsDirectory);
    expect(existsSync(other)).toBe(false);
    expect(existsSync(`${other}.removed`)).toBe(false);
    expect(existsSync(directory)).toBe(true);
  });
});

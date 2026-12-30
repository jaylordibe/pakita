import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import type { z } from 'zod';

import type { MediaFileState, UnsentKind } from '../shared/ipc-contract';
import type { FetchFunction } from './api/api-client';
import { retryWhenRateLimited } from './api/rate-limit';
import {
  backgroundSchema,
  bibleContentSchema,
  bibleTranslationListSchema,
  mediaDownloadSchema,
  type Media,
  mediaSchema,
  playlistSchema,
  songSchema,
  styleSchema,
  syncChangesSchema,
} from './api/api-schemas';
import type { StoredAccount } from './auth/credential-store';
import { type Session, SignInRequiredError } from './auth/session';
import type { DatabaseClient } from './database/database-client';
import { MediaFolder } from './media/media-folder';
import { MediaSync } from './media/media-sync';
import { syncBibleTranslations } from './sync/bible-sync';
import { uploadUnsent } from './sync/change-uploader';
import {
  IncompatibleError,
  SyncEngine,
  type SyncStatus,
} from './sync/sync-engine';

/** How often a signed-in laptop checks for changes in the background. */
const BACKGROUND_SYNC_INTERVAL_MILLISECONDS = 2 * 60_000;
/** How soon it tries again when the server could not be reached. */
const OFFLINE_RETRY_MILLISECONDS = 20_000;
const DATABASE_REOPEN_INTERVAL_MILLISECONDS = 60_000;
/** A whole translation is a few megabytes; allow a slow church connection. */
const BIBLE_DOWNLOAD_TIMEOUT_MILLISECONDS = 5 * 60_000;
/** Ten times a complete Bible with every verse at a typical length. */
const MAX_BIBLE_DOWNLOAD_BYTES = 64 * 1024 * 1024;

/** What the server answers to an upload of each kind. */
const UPLOADED_SCHEMAS = {
  song: songSchema,
  playlist: playlistSchema,
  background: backgroundSchema,
  style: styleSchema,
} satisfies Record<UnsentKind, z.ZodType<{ syncVersion: number }>>;

/** Beside an account's folder: its content is to be deleted at next start. */
const REMOVAL_MARKER_SUFFIX = '.removed';

export interface OpenAccountOptions {
  readonly account: StoredAccount;
  /** This account's own folder (see `accountDirectoryOf`). */
  readonly directory: string;
  openDatabase(path: string, onUnexpectedStop: () => void): DatabaseClient;
  /** The laptop's session; used only while synchronising. */
  session(): Session;
  /** See `SyncDependencies.findIncompatibility`. */
  findIncompatibility(): Promise<string | null>;
  /** The church open now, or null. */
  workspaceId(): string | null;
  readonly fetchFunction: FetchFunction;
  /** Whether a presentation is on: nothing is downloaded or deleted then. */
  isLive(): boolean;
  /** Files on screen or chosen for it, never cleaned up (their SHA-256). */
  hashesInUse(): readonly string[];
  onSyncStatus(status: SyncStatus): void;
  onMediaFiles(states: readonly MediaFileState[]): void;
}

/**
 * Everything one signed-in account holds open on this laptop: its database,
 * its media folder, and the synchronisation that fills them. It is opened and
 * closed as a whole, so signing out, switching account and quitting cannot
 * each forget a different part.
 *
 * It has one synchronisation engine for its whole life. Two over one database
 * would interleave their pages: one ending a resynchronisation the other is
 * still filling deletes what has not arrived yet.
 */
export class OpenAccount {
  readonly mediaFolder: MediaFolder;
  private client: DatabaseClient;
  private readonly engine: SyncEngine;
  private readonly mediaSync: MediaSync;
  /** Bible downloads that failed verification (see bible-sync). */
  private readonly rejectedBibleContent = new Set<string>();
  private isSyncing = false;
  private isClosed = false;
  private syncTimer: NodeJS.Timeout | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private reopenTimer: NodeJS.Timeout | null = null;
  private lastReopen = 0;

  constructor(private readonly options: OpenAccountOptions) {
    // This account is in use again: whatever of the removal cannot be finished
    // now must not delete at next start what it holds from here on.
    finishRemoval(options.directory);
    rmSync(options.directory + REMOVAL_MARKER_SUFFIX, { force: true });
    mkdirSync(options.directory, { recursive: true });
    this.client = this.openClient();
    this.mediaFolder = new MediaFolder(join(options.directory, 'media'));
    this.engine = this.createEngine();
    this.mediaSync = new MediaSync({
      folder: this.mediaFolder,
      listMedia: () => this.listMedia(),
      listKeptHashes: async () => [
        ...(await this.client.listMediaHashes()),
        ...options.hashesInUse(),
      ],
      downloadUrl: (mediaId) => this.mediaDownloadUrl(mediaId),
      fetchFunction: options.fetchFunction,
      isPaused: () => options.isLive() || !this.isSyncing,
      onChange: (states) => {
        if (this.isSyncing) options.onMediaFiles(states);
      },
    });
  }

  get account(): StoredAccount {
    return this.options.account;
  }

  /** The open database; another one once a crashed worker was reopened. */
  get database(): DatabaseClient {
    return this.client;
  }

  /**
   * The session its requests are made with. Someone else may have signed in
   * while a synchronisation was running: this account's changes are never
   * sent, nor its content fetched, as them.
   */
  private session(): Session {
    const session = this.options.session();
    if (session.getAccount()?.userId !== this.account.userId) {
      throw new SignInRequiredError();
    }
    return session;
  }

  // ── Synchronisation ───────────────────────────────────────────────────

  /** Starts synchronising, now and in the background. */
  startSync(): void {
    if (this.isClosed) return;
    this.isSyncing = true;
    if (this.syncTimer) clearInterval(this.syncTimer);
    this.syncTimer = setInterval(
      () => this.syncInBackground(),
      BACKGROUND_SYNC_INTERVAL_MILLISECONDS,
    );
    // A run still finishing under the previous session or database would
    // answer for this one: start after it.
    void this.engine.whenSettled().then(() => this.syncInBackground());
  }

  /** Stops synchronising; the content stays open and presentable. */
  stopSync(): void {
    this.isSyncing = false;
    if (this.syncTimer) clearInterval(this.syncTimer);
    this.syncTimer = null;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.mediaSync.stop();
  }

  getSyncStatus(): SyncStatus {
    return this.engine.getStatus();
  }

  /** `isQuiet`: nobody asked for it (see `SyncEngine.syncWorkspace`). */
  async syncNow({ isQuiet = false } = {}): Promise<SyncStatus> {
    const workspaceId = this.options.workspaceId();
    if (!this.isSyncing || !workspaceId) return this.getSyncStatus();
    const status = await this.engine.syncWorkspace(workspaceId, { isQuiet });
    if (status.state === 'offline') this.retrySoon();
    // Videos download after the rows that name them, in the background:
    // a large one never holds up the next synchronisation.
    if (status.state === 'idle') this.runMediaSync();
    return status;
  }

  /** Uploads what every church has waiting (signing out would lose it). */
  async uploadAllUnsent(): Promise<void> {
    const [first] = await this.client.countUnsent();
    const workspaceId = this.options.workspaceId() ?? first?.workspaceId;
    if (!this.isSyncing || !workspaceId) return;
    await this.engine.syncWorkspace(workspaceId);
  }

  /** Downloads the church's whole history and failed files again. */
  async rebuild(workspaceId: string): Promise<SyncStatus> {
    if (!this.isSyncing) return this.getSyncStatus();
    this.rejectedBibleContent.clear();
    this.mediaSync.forgetRejections();
    const status = await this.engine.rebuildWorkspace(workspaceId);
    if (status.state === 'idle') this.runMediaSync();
    return status;
  }

  private retrySoon(): void {
    if (!this.isSyncing) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.syncInBackground();
    }, OFFLINE_RETRY_MILLISECONDS);
    this.retryTimer.unref();
  }

  private syncInBackground(): void {
    this.syncNow({ isQuiet: true }).catch((error: unknown) => {
      if (!this.isClosed) console.error('Synchronising failed:', error);
    });
  }

  private createEngine(): SyncEngine {
    const { options } = this;
    // A getter: a run always uses the database open when it starts.
    const currentDatabase = () => this.client;
    return new SyncEngine(
      {
        fetchChanges: (workspaceId, cursor, limit) =>
          retryWhenRateLimited(() =>
            this.session().request({
              method: 'GET',
              path: `/api/workspaces/${workspaceId}/sync/changes?cursor=${cursor}&limit=${limit}`,
              schema: syncChangesSchema,
            }),
          ),
        findIncompatibility: () => options.findIncompatibility(),
        get database() {
          return currentDatabase();
        },
        uploadUnsent: (workspaceId, refused) =>
          uploadUnsent(
            workspaceId,
            {
              database: currentDatabase(),
              checkServer: async () => {
                const incompatibility = await options.findIncompatibility();
                if (incompatibility) {
                  throw new IncompatibleError(incompatibility);
                }
              },
              send: async ({ method, path, kind, body }) => {
                const saved = await this.session().request<{
                  syncVersion: number;
                } | void>({
                  method,
                  path: `/api/workspaces/${workspaceId}/${path}`,
                  body,
                  schema:
                    method === 'DELETE' ? undefined : UPLOADED_SCHEMAS[kind],
                });
                return saved?.syncVersion ?? null;
              },
            },
            refused,
          ),
        // Parsing and checking a whole translation takes the main process a
        // moment; never during a presentation (checked before each one, and
        // again before it is stored). The next run catches up.
        syncBibleTranslations: () =>
          syncBibleTranslations({
            isLive: () => options.isLive(),
            listTranslations: () =>
              this.session().request({
                method: 'GET',
                path: '/api/bible-translations',
                schema: bibleTranslationListSchema,
              }),
            downloadContent: (translationId) =>
              this.session().request({
                method: 'GET',
                path: `/api/bible-translations/${translationId}/content`,
                schema: bibleContentSchema,
                timeoutMilliseconds: BIBLE_DOWNLOAD_TIMEOUT_MILLISECONDS,
                maxResponseBytes: MAX_BIBLE_DOWNLOAD_BYTES,
              }),
            database: currentDatabase(),
            rejectedContent: this.rejectedBibleContent,
          }),
        now: () => new Date(),
      },
      // A run finishing after synchronising stopped (sign-out, a password to
      // replace) finishes quietly: its status is no longer this laptop's.
      (status) => {
        if (this.isSyncing) options.onSyncStatus(status);
      },
    );
  }

  // ── Media ─────────────────────────────────────────────────────────────

  mediaStates(): MediaFileState[] {
    return this.mediaSync.getStates();
  }

  /** Carries on with the downloads that waited for a presentation to end. */
  resumeMedia(): void {
    this.runMediaSync();
  }

  /** Stops the download under way; its partial file resumes later. */
  pauseMedia(): void {
    this.mediaSync.stop();
  }

  /** The current church's backgrounds' files, as stored (each validated). */
  async listMedia(): Promise<Media[]> {
    const workspaceId = this.options.workspaceId();
    if (!workspaceId) return [];
    return (await this.client.listMedia(workspaceId)).flatMap((stored) => {
      const parsed = mediaSchema.safeParse(stored);
      return parsed.success ? [parsed.data] : [];
    });
  }

  /** A fresh signed URL for one background's stored bytes. */
  async mediaDownloadUrl(mediaId: string): Promise<string> {
    const download = await this.session().request({
      method: 'GET',
      path: `/api/workspaces/${this.options.workspaceId()}/media/${mediaId}/download`,
      schema: mediaDownloadSchema,
    });
    return download.url;
  }

  private runMediaSync(): void {
    if (!this.isSyncing) return;
    this.mediaSync.run().catch((error: unknown) => {
      if (!this.isClosed) console.error('Synchronising media failed:', error);
    });
  }

  // ── Database ──────────────────────────────────────────────────────────

  private openClient(): DatabaseClient {
    const client: DatabaseClient = this.options.openDatabase(
      join(this.options.directory, 'pakita.sqlite'),
      () => this.reopenDatabase(),
    );
    return client;
  }

  /**
   * The database worker stopped by itself (it crashed): open it again, at
   * most once a minute, so a fault that repeats cannot spin, but always
   * eventually. A presentation is unaffected meanwhile — its slides are in
   * memory.
   */
  private reopenDatabase(): void {
    if (this.reopenTimer || this.isClosed) return;
    const delay = Math.max(
      1_000,
      this.lastReopen + DATABASE_REOPEN_INTERVAL_MILLISECONDS - Date.now(),
    );
    this.reopenTimer = setTimeout(() => {
      this.reopenTimer = null;
      this.lastReopen = Date.now();
      this.client = this.openClient();
      if (this.isSyncing) this.startSync();
    }, delay);
    this.reopenTimer.unref();
  }

  // ── Closing ───────────────────────────────────────────────────────────

  /** Stops everything and closes the database; nothing starts again. */
  async close(options: { readonly deletesContent: boolean }): Promise<void> {
    this.isClosed = true;
    this.stopSync();
    if (this.reopenTimer) clearTimeout(this.reopenTimer);
    this.reopenTimer = null;
    await this.client.close();
    if (options.deletesContent) {
      await removeAccountDirectory(this.options.directory);
    }
  }
}

/**
 * One folder per (server, account): two accounts on one laptop, or one
 * account on two servers, never share content.
 */
export function accountDirectoryOf(
  accountsDirectory: string,
  account: Pick<StoredAccount, 'origin' | 'userId'>,
): string {
  const key = createHash('sha256')
    .update(`${account.origin}\n${account.userId}`)
    .digest('hex')
    .slice(0, 24);
  return join(accountsDirectory, key);
}

/**
 * Deletes an account's content. The marker is written first and removed last,
 * so a removal cut short (the app quit, or on Windows another program holds a
 * file open) is finished at the next start; signing out never fails for it.
 */
async function removeAccountDirectory(directory: string): Promise<void> {
  const marker = directory + REMOVAL_MARKER_SUFFIX;
  writeFileSync(marker, '');
  try {
    await rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
    await rm(marker, { force: true });
  } catch (error) {
    console.error('Deleting an account’s content will be tried again:', error);
  }
}

/** Finishes, at start, the removals that were cut short. */
export function finishRemovals(accountsDirectory: string): void {
  if (!existsSync(accountsDirectory)) return;
  for (const name of readdirSync(accountsDirectory)) {
    if (name.endsWith(REMOVAL_MARKER_SUFFIX)) {
      finishRemoval(
        join(accountsDirectory, name.slice(0, -REMOVAL_MARKER_SUFFIX.length)),
      );
    }
  }
}

function finishRemoval(directory: string): void {
  const marker = directory + REMOVAL_MARKER_SUFFIX;
  if (!existsSync(marker)) return;
  try {
    rmSync(directory, { recursive: true, force: true });
    rmSync(marker, { force: true });
  } catch (error) {
    console.error('Deleting an account’s content failed again:', error);
  }
}

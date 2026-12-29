import {
  app,
  type BrowserWindow,
  dialog,
  net,
  shell,
  safeStorage,
  screen,
} from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { z } from 'zod';

import {
  type AccountCapabilities,
  type AccountSummary,
  type AppState,
  type BibleBook,
  type BibleImportPreview,
  type BiblePlace,
  type BibleSearchHit,
  type BibleTranslation,
  type BibleTranslationInput,
  type BibleVerse,
  type DatabaseHealth,
  type DisplayInfo,
  type InvitableRole,
  type InvitationSummary,
  IpcEvent,
  type IssuedInvitation,
  type IssuedPassword,
  type ChurchOwner,
  type ListedAccount,
  type ListPage,
  type ListPageQuery,
  type ManagedAccount,
  type NewAccountInput,
  type NewChurchInput,
  type NewMemberAccountInput,
  type LiveState,
  type MediaFileState,
  type MediaItem,
  type MediaUploadInput,
  type PassageRequest,
  type PickedImage,
  type PickedVideo,
  type PlaylistInput,
  type PlaylistSummary,
  type PlaylistView,
  type Background,
  type BackgroundInput,
  type BackgroundItem,
  type Style,
  type StyleInput,
  type StyleItem,
  type Slide,
  type ServerBibleTranslation,
  type ServerConnection,
  type Song,
  type SongInput,
  type SongUpdateResult,
  type SongSummary,
  type SyncStatus,
  type UnsentChange,
  type UnsentKind,
  type UnsentState,
  type UnsentWarning,
  type WorkspaceSummary,
} from '../shared/ipc-contract';
import type { LinesPerSlide } from '../shared/lyrics-import';
import {
  buildPassageSlides,
  buildSongSlides,
  formatReference,
  groupAroundChosen,
  type PassageVerse,
} from '../shared/slides';
import {
  BLACK_BACKGROUND,
  backgroundLookOf,
  type ChosenBackground,
  type LocalMedia,
  lookOf,
  styleOfSong,
} from '../shared/theme-look';
import { ApiClient, ApiError } from './api/api-client';
import {
  acceptedInvitationSchema,
  bibleContentSchema,
  bibleTranslationListSchema,
  bibleTranslationSchema,
  serverBibleTranslationListSchema,
  invitationPageSchema,
  type invitationSchema,
  issuedInvitationSchema,
  type Media,
  mediaDownloadSchema,
  mediaSchema,
  mediaUploadSchema,
  uploadedFileSchema,
  membershipPageSchema,
  membershipSchema,
  playlistSchema,
  rolePageSchema,
  serverInfoSchema,
  songSchema,
  syncChangesSchema,
  backgroundSchema,
  styleSchema,
  userPageSchema,
  userPermissionsSchema,
  type userSchema,
  userSchema as managedUserSchema,
  workspaceSchema,
  workspaceListPageSchema,
  workspacePageSchema,
} from './api/api-schemas';
import { parseServerAddress } from './api/server-address';
import { CredentialStore, type StoredAccount } from './auth/credential-store';
import { Session, SignInRequiredError } from './auth/session';
import { capabilitiesOf, NO_CAPABILITIES } from './auth/permissions';
import { generateTemporaryPassword } from './auth/temporary-password';
import {
  readUsfmFolder,
  type TranslationUploader,
  uploadTranslation,
  type UsfmFolder,
} from './bible/bible-import';
import { readSuggestedDetails } from './bible/ebible-details';
import { APP_VERSION } from './app-version';
import { checkCompatibility } from './compatibility';
import { DatabaseClient } from './database/database-client';
import type { StoredStyle } from './database/content-store';
import {
  isMediaType,
  MEDIA_EXTENSIONS,
  MEDIA_FILE_NAME,
  MediaFolder,
  TYPE_BY_EXTENSION,
} from './media/media-folder';
import { MediaSync } from './media/media-sync';
import {
  PickedFiles,
  PickedImages,
  uploadPickedVideo,
} from './media/media-upload';
import { putFile } from './media/put-file';
import { LiveSession } from './presentation/live-session';
import {
  buildDeck,
  type LoadedPassage,
  resolvePlaylist,
  type SlideStyler,
} from './presentation/playlist-deck';
import { Projector } from './presentation/projector';
import { AppSettingsStore } from './storage/app-settings';
import { slugOf } from './slug';
import { syncBibleTranslations } from './sync/bible-sync';
import {
  type AvailableUpdate,
  findUpdate,
  isReleasePage,
} from './updates/update-check';
import { uploadUnsent } from './sync/change-uploader';
import {
  composeBackground,
  composePlaylist,
  composeSong,
  composeStyle,
} from './sync/local-content';
import { SyncEngine } from './sync/sync-engine';

/** How often a signed-in laptop checks for changes in the background. */
const BACKGROUND_SYNC_INTERVAL_MILLISECONDS = 2 * 60_000;
const DATABASE_REOPEN_INTERVAL_MILLISECONDS = 60_000;
const UPDATE_CHECK_DELAY_MILLISECONDS = 30_000;
const UPDATE_CHECK_INTERVAL_MILLISECONDS = 12 * 60 * 60_000;
/** A whole translation is a few megabytes; allow a slow church connection. */
const BIBLE_DOWNLOAD_TIMEOUT_MILLISECONDS = 5 * 60_000;
/** Ten times a complete Bible with every verse at a typical length. */
const MAX_BIBLE_DOWNLOAD_BYTES = 64 * 1024 * 1024;
/** Publishing hashes the whole translation on the server. */
const PUBLISH_TIMEOUT_MILLISECONDS = 2 * 60_000;
/** What the server answers to an upload of each kind. */
const UPLOADED_SCHEMAS = {
  song: songSchema,
  playlist: playlistSchema,
  background: backgroundSchema,
  style: styleSchema,
} satisfies Record<UnsentKind, z.ZodType<{ syncVersion: number }>>;
/** How long signing out waits for unsent changes to upload, before asking. */
const SIGN_OUT_UPLOAD_MILLISECONDS = 10_000;
/** A chapter refused for rate limiting is retried this often, this late. */
/** How many rows a page of a server-searched list holds. */
const SERVER_LIST_PAGE_SIZE = 50;
/** How many accounts an owner picker suggests at once. */
const POSSIBLE_OWNER_SUGGESTIONS = 8;
const RATE_LIMIT_RETRIES = 5;
const RATE_LIMIT_DELAY_MILLISECONDS = 15_000;
/** Verses in a chapter are at most this many (Psalm 119 has 176). */
const MAX_CHAPTER_VERSE = 200;
// A bound on paging an administrative list: 100 pages of 100 rows, far beyond
// any church server, so a server that miscounts cannot keep the loop going.
const MAX_LIST_PAGES = 100;

export interface AppControllerOptions {
  readonly userDataDirectory: string;
  readonly databaseWorkerPath: string;
  readonly projectorPreloadPath: string;
  readonly loadProjectorPage: (window: BrowserWindow) => Promise<void>;
  readonly getOperatorWindow: () => BrowserWindow | null;
}

/**
 * Everything the operator can do, in one place. The IPC handlers in index.ts
 * validate each request's payload and call the matching method here.
 *
 * Presenting reads only the local database and memory: no method on the
 * presentation path waits on the network.
 */
export class AppController {
  private readonly settings: AppSettingsStore;
  private readonly credentials: CredentialStore;
  private api: ApiClient | null = null;
  private session: Session | null = null;
  private database: DatabaseClient | null = null;
  private syncEngine: SyncEngine | null = null;
  private readonly live = new LiveSession();
  private readonly projector: Projector;
  private backgroundSyncTimer: NodeJS.Timeout | null = null;
  /** The USFM folder read by `chooseBibleImportFolder`, awaiting import. */
  private pendingBibleImport: UsfmFolder | null = null;
  private isImportingBible = false;
  private lastDatabaseReopen = 0;
  private availableUpdate: AvailableUpdate | null = null;
  private updateCheckTimer: NodeJS.Timeout | null = null;
  private databaseReopenTimer: NodeJS.Timeout | null = null;
  /** Bible downloads that failed verification (see bible-sync). */
  private readonly rejectedBibleContent = new Set<string>();
  /** This account's downloaded videos (see MediaFolder). */
  private mediaFolder: MediaFolder | null = null;
  private mediaSync: MediaSync | null = null;
  private readonly pickedFiles: PickedFiles;
  private readonly pickedImages = new PickedImages();
  /** Settles once the remembered session (and its token) is loaded. */
  private sessionReady: Promise<void> = Promise.resolve();

  constructor(private readonly options: AppControllerOptions) {
    this.settings = new AppSettingsStore(options.userDataDirectory);
    // Normalised copies of picked videos, kept only while they upload; a
    // previous run's leftovers go now.
    const conversions = join(app.getPath('temp'), 'pakita-videos');
    rmSync(conversions, { recursive: true, force: true });
    this.pickedFiles = new PickedFiles(conversions);
    this.credentials = new CredentialStore(
      options.userDataDirectory,
      safeStorage,
    );
    this.projector = new Projector({
      preloadPath: options.projectorPreloadPath,
      loadPage: options.loadProjectorPage,
      getChosenDisplayId: () => this.settings.get().projectorDisplayId,
      onStatusChange: () => this.broadcastLiveState(),
      currentState: () => this.liveState(),
    });
    screen.on('display-added', () => this.notifyDisplaysChanged());
    screen.on('display-removed', () => this.notifyDisplaysChanged());
  }

  /**
   * Restores the remembered server and account. The account's local database
   * opens first, from files alone, so its content is presentable at once —
   * offline, and even while the system keychain (which holds the refresh
   * token) is still answering. The session follows in the background.
   */
  initialize(): void {
    const { serverOrigin } = this.settings.get();
    const account = this.credentials.loadAccount();
    const isAccountOnServer =
      account !== null && account.origin === serverOrigin;
    if (account && isAccountOnServer) {
      this.openDatabase(account);
    }
    if (serverOrigin) {
      this.sessionReady = this.useServer(
        serverOrigin,
        isAccountOnServer ? account : null,
      ).then(() => {
        if (account && isAccountOnServer) this.startSync();
      });
    }
  }

  // ── State ─────────────────────────────────────────────────────────────

  getState(): AppState {
    const account =
      this.session?.getAccount() ??
      (this.database ? this.credentials.loadAccount() : null);
    return {
      serverOrigin: this.settings.get().serverOrigin,
      account: account ? this.summarise(account) : null,
      workspaceId: this.settings.get().workspaceId,
    };
  }

  /**
   * Checks GitHub for a newer published release now and then, and tells the
   * operator. Packaged builds only; nothing is downloaded or installed.
   */
  startUpdateChecks(): void {
    if (!app.isPackaged || this.updateCheckTimer) return;
    const check = async () => {
      const update = await findUpdate(APP_VERSION, (input, init) =>
        net.fetch(input, init),
      );
      if (update && update.version !== this.availableUpdate?.version) {
        this.availableUpdate = update;
        this.send(IpcEvent.updateAvailable, update);
      }
    };
    this.updateCheckTimer = setTimeout(() => {
      void check();
      this.updateCheckTimer = setInterval(
        () => void check(),
        UPDATE_CHECK_INTERVAL_MILLISECONDS,
      );
      this.updateCheckTimer.unref();
    }, UPDATE_CHECK_DELAY_MILLISECONDS);
    this.updateCheckTimer.unref();
  }

  getUpdate(): AvailableUpdate | null {
    return this.availableUpdate;
  }

  /** Lines per slide for pasted lyrics, as last chosen on this laptop. */
  getLinesPerSlide(): LinesPerSlide {
    return this.settings.get().linesPerSlide;
  }

  setLinesPerSlide(size: LinesPerSlide): void {
    this.settings.update({ linesPerSlide: size });
  }

  async openUpdate(): Promise<void> {
    const url = this.availableUpdate?.url;
    if (url && isReleasePage(url)) await shell.openExternal(url);
  }

  async getDatabaseHealth(): Promise<DatabaseHealth | null> {
    return this.database ? this.database.getHealth() : null;
  }

  // ── Server and account (online) ───────────────────────────────────────

  async connect(address: string): Promise<ServerConnection> {
    await this.sessionReady;
    const parsed = parseServerAddress(address);
    if (!parsed.isValid) {
      throw new Error(parsed.reason);
    }
    const account = this.session?.getAccount() ?? null;
    if (account && account.origin !== parsed.origin) {
      throw new Error('Sign out before connecting to a different server.');
    }
    const client = new ApiClient(parsed.origin, (input, init) =>
      net.fetch(input, init),
    );
    const info = await client.request({
      method: 'GET',
      path: '/api/public/server-info',
      schema: serverInfoSchema,
    });
    const compatibility = checkCompatibility(info, APP_VERSION);
    this.settings.update({ serverOrigin: parsed.origin });
    await this.useServer(parsed.origin, account);
    return {
      origin: parsed.origin,
      serverVersion: info.serverVersion,
      compatibility,
    };
  }

  private async assertCompatibleServer(): Promise<void> {
    const info = await this.requireServer().api.request({
      method: 'GET',
      path: '/api/public/server-info',
      schema: serverInfoSchema,
    });
    const compatibility = checkCompatibility(info, APP_VERSION);
    if (compatibility.status !== 'compatible') {
      throw new Error(compatibility.message ?? 'Incompatible server.');
    }
  }

  /**
   * Someone else signing in replaces the previous person's content on this
   * laptop. While that includes changes not uploaded yet, nothing is done
   * until the operator accepts losing them (`isLosingChanges`).
   */
  async signIn(
    identifier: string,
    password: string,
    isLosingChanges: boolean,
  ): Promise<AccountSummary | UnsentWarning> {
    await this.sessionReady;
    const { session } = this.requireServer();
    await this.assertCompatibleServer();
    const previous = session.getAccount();
    const unsentCount = isLosingChanges ? 0 : await this.countAllUnsent();
    const account = await session.signIn(
      identifier,
      password,
      async (userId) =>
        !previous || previous.userId === userId || unsentCount === 0,
    );
    if (!account) return { unsentCount };
    if (previous && previous.userId !== account.userId) {
      // Someone else signed in on this laptop: the previous account's content
      // and church choice go, exactly as on sign-out.
      this.cancelDatabaseReopen();
      this.stopBackgroundSync();
      await this.database?.close();
      this.database = null;
      this.syncEngine = null;
      this.stopMedia();
      rmSync(this.accountDirectory(previous), { recursive: true, force: true });
      this.settings.update({ workspaceId: null, biblePlace: null });
    }
    // Signing in again as the same person keeps the database already open.
    if (!this.database) {
      this.openDatabase(account);
    }
    // On a password an administrator chose, the server answers nothing else
    // until it is replaced (`changePassword` starts synchronising then).
    if (account.isPasswordChangeRequired) {
      // Signed in again after an administrator's reset: whatever was
      // synchronising before stops until the new password is chosen.
      this.stopBackgroundSync();
      this.syncEngine = null;
      this.mediaSync?.stop();
      this.mediaSync = null;
    } else {
      this.startSync();
    }
    return this.summarise(account);
  }

  /**
   * Replaces the signed-in person's password. The server ends every other
   * session and this laptop continues on the fresh one it returns.
   */
  async changePassword(
    currentPassword: string,
    newPassword: string,
  ): Promise<AccountSummary> {
    await this.sessionReady;
    const wasRequired =
      this.requireSession().getAccount()?.isPasswordChangeRequired;
    const account = await this.requireSession().changePassword(
      currentPassword,
      newPassword,
    );
    if (wasRequired) {
      this.startSync();
    }
    return this.summarise(account);
  }

  /** What the signed-in person may administer; nothing offline. */
  async getCapabilities(): Promise<AccountCapabilities> {
    await this.sessionReady;
    if (!this.session?.isSignedIn) return NO_CAPABILITIES;
    try {
      const { rules } = await this.session.request({
        method: 'GET',
        path: '/api/users/me/permissions',
        schema: userPermissionsSchema,
      });
      return capabilitiesOf(rules, this.settings.get().workspaceId);
    } catch {
      return NO_CAPABILITIES;
    }
  }

  // ── Accounts (the platform administrator) ─────────────────────────────

  async listAccounts(query: ListPageQuery): Promise<ListPage<ListedAccount>> {
    await this.sessionReady;
    const page = await this.requestListPage(
      '/api/users',
      { isDeleted: 'false', sortBy: 'firstName', sortOrder: 'asc' },
      query,
      userPageSchema,
    );
    return { items: page.data.map(toListedAccount), hasMore: page.hasMore };
  }

  /**
   * Creates an account with a generated one-time password, returned once so
   * the administrator can pass it on; the person replaces it at sign-in.
   */
  async createAccount(input: NewAccountInput): Promise<IssuedPassword> {
    await this.sessionReady;
    const temporaryPassword = generateTemporaryPassword();
    const user = await this.requireSession().request({
      method: 'POST',
      path: '/api/users',
      schema: managedUserSchema,
      body: {
        email: input.email,
        ...(input.username ? { username: input.username } : {}),
        firstName: input.firstName,
        lastName: input.lastName,
        password: temporaryPassword,
      },
    });
    return { account: toManagedAccount(user), temporaryPassword };
  }

  /** A new one-time password for someone who lost theirs. */
  async resetAccountPassword(accountId: string): Promise<IssuedPassword> {
    await this.sessionReady;
    const temporaryPassword = generateTemporaryPassword();
    const user = await this.requireSession().request({
      method: 'PATCH',
      path: `/api/users/${accountId}/password`,
      schema: managedUserSchema,
      body: { newPassword: temporaryPassword },
    });
    return { account: toManagedAccount(user), temporaryPassword };
  }

  /**
   * An administrator corrects someone's name, email or username. A changed
   * email is what they sign in with from then on; the server keeps their
   * sessions, and records the change. It cannot remove a username, so `null`
   * leaves the current one.
   */
  async updateAccount(
    accountId: string,
    input: NewAccountInput,
  ): Promise<ManagedAccount> {
    await this.sessionReady;
    const user = await this.requireSession().request({
      method: 'PATCH',
      path: `/api/users/${accountId}`,
      schema: managedUserSchema,
      body: {
        email: input.email,
        ...(input.username ? { username: input.username } : {}),
        firstName: input.firstName,
        lastName: input.lastName,
      },
    });
    return toManagedAccount(user);
  }

  // ── Invitations to the open church ────────────────────────────────────

  /** The roles the signed-in person may give in the open church. */
  async listInvitableRoles(): Promise<InvitableRole[]> {
    await this.sessionReady;
    const workspaceId = this.requireWorkspace();
    const page = await this.requireSession().request({
      method: 'GET',
      path: `/api/roles?scope=workspace&assignableIn=${workspaceId}&perPage=100`,
      schema: rolePageSchema,
    });
    return [...page.data]
      .sort((first, second) => first.rank - second.rank)
      .map(({ id, name, description }) => ({ id, name, description }));
  }

  async listInvitations(): Promise<InvitationSummary[]> {
    await this.sessionReady;
    const workspaceId = this.requireWorkspace();
    const invitations = await this.fetchAllPages(
      `/api/workspaces/${workspaceId}/invitations?sortBy=createdAt&sortOrder=desc`,
      invitationPageSchema,
    );
    const now = Date.now();
    return invitations
      .filter(
        (invitation) =>
          invitation.status === 'pending' &&
          Date.parse(invitation.expiresAt) > now,
      )
      .map(toInvitationSummary);
  }

  async createInvitation(
    identifier: string,
    roleId: string,
  ): Promise<IssuedInvitation> {
    await this.sessionReady;
    const workspaceId = this.requireWorkspace();
    const issued = await this.requireSession().request({
      method: 'POST',
      path: `/api/workspaces/${workspaceId}/invitations`,
      schema: issuedInvitationSchema,
      body: { identifier, roleId },
    });
    return { invitation: toInvitationSummary(issued), code: issued.token };
  }

  async reissueInvitation(invitationId: string): Promise<IssuedInvitation> {
    await this.sessionReady;
    const workspaceId = this.requireWorkspace();
    const issued = await this.requireSession().request({
      method: 'POST',
      path: `/api/workspaces/${workspaceId}/invitations/${invitationId}/resend`,
      schema: issuedInvitationSchema,
    });
    return { invitation: toInvitationSummary(issued), code: issued.token };
  }

  async revokeInvitation(invitationId: string): Promise<void> {
    await this.sessionReady;
    const workspaceId = this.requireWorkspace();
    await this.requireSession().request<void>({
      method: 'DELETE',
      path: `/api/workspaces/${workspaceId}/invitations/${invitationId}`,
    });
  }

  /** Joins the church an invitation code was issued for. */
  async acceptInvitation(code: string): Promise<string> {
    await this.sessionReady;
    const accepted = await this.requireSession().request({
      method: 'POST',
      path: '/api/invitations/accept',
      schema: acceptedInvitationSchema,
      body: { token: code },
    });
    return accepted.workspaceId;
  }

  /**
   * Signs out and removes this account's content from the laptop. Changes not
   * uploaded yet are uploaded first, for a short while; if some remain,
   * nothing is done until the operator accepts losing them
   * (`isLosingChanges`).
   */
  async signOut(isLosingChanges: boolean): Promise<UnsentWarning | null> {
    await this.sessionReady;
    if (!isLosingChanges) {
      let unsentCount = await this.countAllUnsent();
      if (unsentCount) {
        await Promise.race([
          this.uploadAllUnsent(),
          new Promise((resolve) =>
            setTimeout(resolve, SIGN_OUT_UPLOAD_MILLISECONDS),
          ),
        ]);
        unsentCount = await this.countAllUnsent();
      }
      if (unsentCount !== 0) return { unsentCount };
    }
    const account = this.session?.getAccount() ?? null;
    this.cancelDatabaseReopen();
    this.stopBackgroundSync();
    this.session?.signOut();
    await this.database?.close();
    this.database = null;
    this.syncEngine = null;
    this.stopMedia();
    if (account) {
      rmSync(this.accountDirectory(account), { recursive: true, force: true });
    }
    this.settings.update({ workspaceId: null, biblePlace: null });
    return null;
  }

  /**
   * How many changes the laptop holds, in every church, that the server does
   * not have; null when its database cannot be read, so nobody can say.
   */
  private async countAllUnsent(): Promise<number | null> {
    if (!this.session?.getAccount()) return 0;
    const counts = await this.database?.countUnsent().catch(() => null);
    if (!counts) return null;
    return counts.reduce((sum, count) => sum + count.unsentCount, 0);
  }

  private async uploadAllUnsent(): Promise<void> {
    const [first] = (await this.database?.countUnsent()) ?? [];
    const workspaceId = this.settings.get().workspaceId ?? first?.workspaceId;
    if (workspaceId) await this.syncEngine?.syncWorkspace(workspaceId);
  }

  /** Every church on the server, for its staff: searched and paged there. */
  async browseWorkspaces(
    query: ListPageQuery,
  ): Promise<ListPage<WorkspaceSummary>> {
    await this.sessionReady;
    const page = await this.requestListPage(
      '/api/workspaces',
      { sortBy: 'name', sortOrder: 'asc' },
      query,
      workspaceListPageSchema,
    );
    return { items: page.data, hasMore: page.hasMore };
  }

  async listWorkspaces(): Promise<WorkspaceSummary[]> {
    await this.sessionReady;
    const session = this.requireSession();
    const page = await session.request({
      method: 'GET',
      path: '/api/workspaces?perPage=100',
      schema: workspacePageSchema,
    });
    return page.data;
  }

  /**
   * Creates a church owned by an existing account (the platform
   * administrator, who does not join it). Its web-address name is derived
   * from its name.
   */
  async createWorkspace(input: NewChurchInput): Promise<WorkspaceSummary> {
    await this.sessionReady;
    const workspace = await this.requireSession().request({
      method: 'POST',
      path: '/api/workspaces',
      schema: workspaceSchema,
      body: {
        name: input.name.trim(),
        slug: slugOf(input.name),
        ownerEmail: input.ownerEmail.trim(),
      },
    });
    return { id: workspace.id, name: workspace.name, slug: workspace.slug };
  }

  async renameWorkspace(
    workspaceId: string,
    name: string,
  ): Promise<WorkspaceSummary> {
    await this.sessionReady;
    const workspace = await this.requireSession().request({
      method: 'PATCH',
      path: `/api/workspaces/${workspaceId}`,
      schema: workspaceSchema,
      body: { name: name.trim() },
    });
    return { id: workspace.id, name: workspace.name, slug: workspace.slug };
  }

  /** Deletes a church for everyone on the server. */
  async deleteWorkspace(workspaceId: string): Promise<void> {
    await this.sessionReady;
    await this.requireSession().request<void>({
      method: 'DELETE',
      path: `/api/workspaces/${workspaceId}`,
    });
  }

  /** Makes an existing account the church's sole owner. */
  async replaceWorkspaceOwner(
    workspaceId: string,
    email: string,
  ): Promise<void> {
    await this.sessionReady;
    await this.requireSession().request({
      method: 'PUT',
      path: `/api/workspaces/${workspaceId}/owner`,
      schema: membershipSchema,
      body: { email: email.trim() },
    });
  }

  /** The church's owner; null when it has none. */
  async getWorkspaceOwner(workspaceId: string): Promise<ChurchOwner | null> {
    await this.sessionReady;
    const page = await this.requireSession().request({
      method: 'GET',
      path: `/api/workspaces/${workspaceId}/memberships?roleName=workspace_owner&perPage=1`,
      schema: membershipPageSchema,
    });
    const owner = page.data[0]?.user;
    return owner
      ? {
          id: owner.id,
          displayName: `${owner.firstName} ${owner.lastName}`.trim(),
          email: owner.email,
        }
      : null;
  }

  /** Active accounts outside the server's staff that match every word of `term`. */
  async searchPossibleOwners(term: string): Promise<ListedAccount[]> {
    await this.sessionReady;
    const query = new URLSearchParams({
      search: term,
      isDeleted: 'false',
      isActive: 'true',
      isPlatformAccount: 'false',
      sortBy: 'firstName',
      sortOrder: 'asc',
      perPage: String(POSSIBLE_OWNER_SUGGESTIONS),
    });
    const page = await this.requireSession().request({
      method: 'GET',
      path: `/api/users?${query.toString()}`,
      schema: userPageSchema,
    });
    return page.data.map(toListedAccount);
  }

  /**
   * Creates an account for a new person who joins the open church, with a
   * generated one-time password returned once to pass on.
   */
  async createMemberAccount(
    input: NewMemberAccountInput,
  ): Promise<IssuedPassword> {
    await this.sessionReady;
    const workspaceId = this.requireWorkspace();
    const temporaryPassword = generateTemporaryPassword();
    const membership = await this.requireSession().request({
      method: 'POST',
      path: `/api/workspaces/${workspaceId}/accounts`,
      schema: membershipSchema,
      body: {
        email: input.email,
        ...(input.username ? { username: input.username } : {}),
        firstName: input.firstName,
        lastName: input.lastName,
        password: temporaryPassword,
        roleId: input.roleId,
      },
    });
    const { user } = membership;
    return {
      account: {
        id: user.id,
        email: user.email,
        username: input.username,
        firstName: user.firstName,
        lastName: user.lastName,
        displayName: `${user.firstName} ${user.lastName}`.trim(),
        isActive: true,
        isPasswordChangeRequired: true,
      },
      temporaryPassword,
    };
  }

  async selectWorkspace(workspaceId: string): Promise<void> {
    this.settings.update({ workspaceId });
    this.startBackgroundSync();
    await this.syncNow();
  }

  // ── Synchronisation ───────────────────────────────────────────────────

  async getSyncStatus(): Promise<SyncStatus> {
    const { workspaceId } = this.settings.get();
    const counts = await this.database?.countUnsent().catch(() => []);
    const own = counts?.find((count) => count.workspaceId === workspaceId);
    return {
      ...(this.syncEngine?.getStatus() ?? {
        state: 'idle',
        lastSyncedAt: null,
        message: null,
      }),
      unsentCount: own?.unsentCount ?? 0,
      problemCount: own?.problemCount ?? 0,
    };
  }

  /** Tells the operator window where synchronising and uploading stand. */
  private async publishSyncStatus(): Promise<void> {
    const status = await this.getSyncStatus();
    this.send(IpcEvent.syncStatus, status);
    // A run that stopped halfway still brought down what it got.
    if (status.state !== 'syncing') this.send(IpcEvent.contentChanged, null);
  }

  /** The open church's changes the server does not have yet. */
  async listUnsent(): Promise<UnsentChange[]> {
    const { workspaceId } = this.settings.get();
    if (!this.database || !workspaceId) return [];
    return this.database.listUnsent(workspaceId);
  }

  async resolveUnsent(
    kind: UnsentKind,
    id: string,
    choice: 'keep' | 'discard',
  ): Promise<void> {
    await this.requireDatabase().resolveUnsent(
      this.requireWorkspace(),
      kind,
      id,
      choice,
      randomUUID(),
    );
    this.onSavedHere();
  }

  /**
   * After a change saved on this laptop: every view shows it at once, and it
   * uploads in the background. Never waited for.
   */
  private onSavedHere(): void {
    this.send(IpcEvent.contentChanged, null);
    void this.publishSyncStatus();
    void this.syncNow().catch(() => undefined);
  }

  async syncNow(): Promise<SyncStatus> {
    await this.sessionReady;
    const { workspaceId } = this.settings.get();
    if (!this.syncEngine || !workspaceId) {
      return this.getSyncStatus();
    }
    const status = await this.syncEngine.syncWorkspace(workspaceId);
    // Videos download after the rows that name them, in the background:
    // a large one never holds up the next synchronisation.
    if (status.state === 'idle') void this.mediaSync?.run();
    return this.getSyncStatus();
  }

  /**
   * Downloads the workspace's whole history again, for a laptop whose copy
   * seems wrong. The current copy stays presentable until the new one has
   * fully arrived (see ContentStore.beginResync); Bible translations that
   * failed verification are tried again.
   */
  async rebuildLocalCopy(): Promise<SyncStatus> {
    await this.sessionReady;
    const workspaceId = this.requireWorkspace();
    if (!this.syncEngine) return this.getSyncStatus();
    this.rejectedBibleContent.clear();
    this.mediaSync?.forgetRejections();
    await this.syncEngine.rebuildWorkspace(workspaceId);
    return this.getSyncStatus();
  }

  // ── Library and editing (offline; uploaded by the synchronisation) ────

  async listSongs(search: string, isArchived: boolean): Promise<SongSummary[]> {
    const { workspaceId } = this.settings.get();
    if (!this.database || !workspaceId) return [];
    return this.database.listSongs(workspaceId, search, isArchived);
  }

  async getSong(songId: string): Promise<Song | null> {
    const loaded = await this.loadSong(songId);
    return loaded.status === 'found' ? loaded.song : null;
  }

  private async loadSong(
    songId: string,
  ): Promise<
    | { status: 'found'; song: Song }
    | { status: 'missing' }
    | { status: 'unreadable' }
  > {
    const { workspaceId } = this.settings.get();
    if (!this.database || !workspaceId) return { status: 'missing' };
    const stored = await this.database.getSong(workspaceId, songId);
    if (stored === null) return { status: 'missing' };
    const parsed = songSchema.safeParse(stored);
    return parsed.success
      ? { status: 'found', song: parsed.data }
      : { status: 'unreadable' };
  }

  async createSong(input: SongInput): Promise<Song> {
    const id = randomUUID();
    const workspaceId = this.requireWorkspace();
    const saved = await this.requireDatabase().saveUnsent({
      workspaceId,
      kind: 'song',
      id,
      isNew: true,
      input,
      payload: {
        ...composeSong(input, { id, workspaceId, held: null, now: new Date() }),
      },
    });
    this.onSavedHere();
    return songSchema.parse(saved);
  }

  /** Copies a song to another of the person's workspaces (online). */
  async copySong(songId: string, targetWorkspaceId: string): Promise<void> {
    // The server copies the song as it holds it.
    const isUnsent = async () =>
      (await this.listUnsent()).some(
        (change) => change.kind === 'song' && change.id === songId,
      );
    if (await isUnsent()) {
      await this.syncNow();
      if (await isUnsent()) {
        throw new Error(
          'This song has changes that are not uploaded yet. Copy it once they are.',
        );
      }
    }
    await this.writeOnline('POST', `songs/${songId}/copy`, songSchema, {
      targetWorkspaceId,
    });
  }

  async updateSong(
    songId: string,
    input: SongInput,
  ): Promise<SongUpdateResult> {
    const { expectedSyncVersion, ...content } = input;
    const workspaceId = this.requireWorkspace();
    const saved = await this.requireDatabase().saveUnsent({
      workspaceId,
      kind: 'song',
      id: songId,
      isNew: false,
      expectedVersion: expectedSyncVersion,
      input: content,
      payload: {
        ...composeSong(content, {
          id: songId,
          workspaceId,
          held: await this.getSong(songId),
          now: new Date(),
        }),
      },
    });
    // The newer copy is on this laptop already, to compare or keep.
    if (!saved) return { isChangedElsewhere: true };
    this.onSavedHere();
    return { song: songSchema.parse(saved) };
  }

  // ── Bible (offline) and importing (online) ────────────────────────────

  async listBibleTranslations(): Promise<BibleTranslation[]> {
    if (!this.database) return [];
    return (await this.database.listBibleTranslations()).map(
      ({ id, code, name, languageCode, attribution, verseCount }) => ({
        id,
        code,
        name,
        languageCode,
        attribution,
        verseCount,
      }),
    );
  }

  async listBibleBooks(translationId: string): Promise<BibleBook[]> {
    if (!this.database) return [];
    return (await this.database.listBibleBooks(translationId)).map(
      ({ code, name, chapterCount }) => ({ code, name, chapterCount }),
    );
  }

  async getBibleChapter(
    translationId: string,
    bookCode: string,
    chapter: number,
  ): Promise<BibleVerse[]> {
    if (!this.database) return [];
    return this.database.getBiblePassage(
      translationId,
      bookCode,
      { chapter, verse: 1 },
      { chapter, verse: MAX_CHAPTER_VERSE },
    );
  }

  async searchBible(
    translationId: string,
    search: string,
  ): Promise<BibleSearchHit[]> {
    if (!this.database) return [];
    return this.database.searchBible(translationId, search);
  }

  getLastBiblePlace(): BiblePlace | null {
    return this.settings.get().biblePlace;
  }

  setLastBiblePlace(place: BiblePlace): void {
    this.settings.update({
      biblePlace: { ...place, verses: [...place.verses] },
    });
  }

  /**
   * Asks the administrator for a folder of USFM files and reads it, so they
   * can check what was found before anything is sent to the server.
   */
  async chooseBibleImportFolder(): Promise<BibleImportPreview | null> {
    await this.sessionReady;
    this.requireSession();
    const window = this.options.getOperatorWindow();
    const options = {
      title: 'Choose the folder holding the translation’s USFM files',
      properties: ['openDirectory' as const],
    };
    const choice = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    const directory = choice.filePaths[0];
    if (choice.canceled || !directory) return null;
    const folder = await readUsfmFolder(directory);
    this.pendingBibleImport = folder;
    return {
      folderName: basename(directory),
      bookCount: folder.books.length,
      verseCount: folder.verseCount,
      firstBook: folder.books[0]!.name,
      lastBook: folder.books.at(-1)!.name,
      skippedCodes: folder.skippedCodes,
      suggested: await readSuggestedDetails(directory),
    };
  }

  /** The translations published on the server, for its administrator. */
  async listServerBibleTranslations(): Promise<ServerBibleTranslation[]> {
    await this.sessionReady;
    const translations = await this.requireSession().request({
      method: 'GET',
      path: '/api/bible-translations',
      schema: serverBibleTranslationListSchema,
    });
    return translations.flatMap(
      ({
        id,
        code,
        name,
        languageCode,
        licence,
        attribution,
        sourceUrl,
        verseCount,
        isPublished,
        publishedAt,
      }) =>
        isPublished && publishedAt
          ? [
              {
                id,
                code,
                name,
                languageCode,
                licence,
                attribution,
                sourceUrl,
                verseCount,
                publishedAt,
              },
            ]
          : [],
    );
  }

  /** Imports the chosen folder as a new translation, publishes it, then syncs. */
  async importBible(input: BibleTranslationInput): Promise<void> {
    await this.sessionReady;
    const session = this.requireSession();
    const folder = this.pendingBibleImport;
    if (!folder) {
      throw new Error('Choose the translation’s folder first.');
    }
    if (this.isImportingBible) {
      throw new Error('An import is already running.');
    }
    this.isImportingBible = true;
    try {
      await uploadTranslation(
        this.translationUploader(session),
        input,
        folder,
        (progress) => this.send(IpcEvent.bibleImportProgress, progress),
      );
      this.pendingBibleImport = null;
    } finally {
      this.isImportingBible = false;
    }
    await this.syncNow();
  }

  // ── Styles ───────────────────────────────────────────────────────────

  async listStyles(): Promise<StyleItem[]> {
    return (await this.loadStyles()).map(({ style, unsent, songCount }) => ({
      ...style,
      unsent,
      songCount,
    }));
  }

  async createStyle(input: StyleInput): Promise<Style> {
    return this.saveStyle(randomUUID(), input, true);
  }

  async updateStyle(styleId: string, input: StyleInput): Promise<Style> {
    return this.saveStyle(styleId, input, false);
  }

  private async saveStyle(
    id: string,
    input: StyleInput,
    isNew: boolean,
  ): Promise<Style> {
    const workspaceId = this.requireWorkspace();
    const held = (await this.loadStyles()).find(({ style }) => style.id === id);
    // This save replaces the last one still waiting: a default chosen then
    // must go with it.
    const content: StyleInput = {
      ...input,
      ...(held?.claims.isSongDefault && { isSongDefault: true }),
      ...(held?.claims.isBibleDefault && { isBibleDefault: true }),
    };
    await this.requireDatabase().saveUnsent({
      workspaceId,
      kind: 'style',
      id,
      isNew,
      input: content,
      payload: {
        ...composeStyle(content, {
          id,
          workspaceId,
          held: held?.style ?? null,
          now: new Date(),
        }),
      },
    });
    this.onSavedHere();
    const saved = (await this.loadStyles()).find(
      ({ style }) => style.id === id,
    );
    if (!saved) throw new Error('This laptop’s copy cannot be read.');
    return saved.style;
  }

  /** There is always a default for songs and one for the Bible. */
  async deleteStyle(styleId: string): Promise<void> {
    const held = (await this.loadStyles()).find(
      ({ style }) => style.id === styleId,
    )?.style;
    if (held?.isSongDefault || held?.isBibleDefault) {
      throw new Error(
        `“${held.name}” is the default for ${held.isSongDefault ? 'songs' : 'the Bible'}. Make another style the default first.`,
      );
    }
    await this.deleteHere('style', styleId);
  }

  // ── Saved backgrounds ────────────────────────────────────────────────

  /** The saved backgrounds, each as this laptop can draw it now. */
  async listBackgrounds(): Promise<BackgroundItem[]> {
    return Promise.all(
      (await this.loadBackgrounds()).map(async ({ background, unsent }) => ({
        ...background,
        unsent,
        look: backgroundLookOf(
          background,
          await this.localMediaOf(background.mediaId),
        ),
      })),
    );
  }

  async createBackground(input: BackgroundInput): Promise<Background> {
    return this.saveBackground(randomUUID(), input, true);
  }

  async updateBackground(
    backgroundId: string,
    input: BackgroundInput,
  ): Promise<Background> {
    return this.saveBackground(backgroundId, input, false);
  }

  private async saveBackground(
    id: string,
    input: BackgroundInput,
    isNew: boolean,
  ): Promise<Background> {
    const workspaceId = this.requireWorkspace();
    const held = (await this.loadBackgrounds()).find(
      ({ background }) => background.id === id,
    );
    const saved = await this.requireDatabase().saveUnsent({
      workspaceId,
      kind: 'background',
      id,
      isNew,
      input,
      payload: {
        ...composeBackground(input, {
          id,
          workspaceId,
          held: held?.background ?? null,
          now: new Date(),
        }),
      },
    });
    this.onSavedHere();
    return backgroundSchema.parse(saved);
  }

  async deleteBackground(backgroundId: string): Promise<void> {
    await this.deleteHere('background', backgroundId);
  }

  private async deleteHere(kind: UnsentKind, id: string): Promise<void> {
    await this.requireDatabase().deleteUnsent(
      this.requireWorkspace(),
      kind,
      id,
    );
    this.onSavedHere();
  }

  // ── Background videos ─────────────────────────────────────────────────

  /** The workspace's videos, with what this laptop holds of each. */
  async listMedia(): Promise<MediaItem[]> {
    const folder = this.mediaFolder;
    if (!folder) return [];
    const states = new Map(
      (this.mediaSync?.getStates() ?? []).map((state) => [
        state.mediaId,
        state,
      ]),
    );
    return Promise.all(
      (await this.loadMedia()).map(async (media) => {
        const isHeld =
          isMediaType(media.contentType) &&
          (await folder.has({
            sha256: media.sha256,
            contentType: media.contentType,
          }));
        const url = isHeld ? this.mediaUrlOf(media) : null;
        const file: MediaFileState = isHeld
          ? {
              mediaId: media.id,
              state: 'ready',
              receivedBytes: media.sizeBytes,
              sizeBytes: media.sizeBytes,
              message: null,
            }
          : (states.get(media.id) ?? {
              mediaId: media.id,
              state: 'waiting',
              receivedBytes: 0,
              sizeBytes: media.sizeBytes,
              message: null,
            });
        return {
          id: media.id,
          name: media.name,
          kind: media.kind,
          sha256: media.sha256,
          contentType: media.contentType,
          sizeBytes: media.sizeBytes,
          width: media.width,
          height: media.height,
          durationMs: media.durationMs,
          file,
          url,
          posterUrl:
            media.kind === 'image'
              ? url
              : (await folder.hasPoster(media.sha256))
                ? `pakita-media://files/${media.sha256}.webp`
                : null,
        };
      }),
    );
  }

  /** The system file dialog, for a video to upload. */
  async pickMedia(): Promise<PickedVideo | null> {
    const window = this.options.getOperatorWindow();
    const options: Electron.OpenDialogOptions = {
      title: 'Choose a background video',
      properties: ['openFile'],
      filters: [{ name: 'Videos', extensions: ['mp4', 'm4v', 'mov', 'webm'] }],
    };
    const chosen = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    const path = chosen.filePaths[0];
    if (chosen.canceled || !path) return null;
    return this.pickedFiles.add(path);
  }

  /** Uploads a picked video straight to the church's storage and adds it. */
  async uploadMedia(input: MediaUploadInput): Promise<MediaItem> {
    await this.sessionReady;
    const picked = this.pickedFiles.get(input.token);
    const folder = this.mediaFolder;
    if (!picked || !folder) {
      throw new Error('Choose the video again.');
    }
    const workspaceId = this.requireWorkspace();
    const session = this.requireSession();
    const base = `/api/workspaces/${workspaceId}/media`;
    const media = await uploadPickedVideo(picked, input, {
      folder,
      startUpload: (body) =>
        session.request({
          method: 'POST',
          path: `${base}/uploads`,
          schema: mediaUploadSchema,
          body,
        }),
      putFile,
      createMedia: (body) =>
        session.request({
          method: 'POST',
          path: base,
          schema: mediaSchema,
          body,
        }),
      onProgress: (progress) =>
        this.send(IpcEvent.mediaUploadProgress, progress),
    });
    await this.pickedFiles.forget(input.token);
    await this.syncNow();
    const listed = (await this.listMedia()).find(
      (item) => item.id === media.id,
    );
    if (!listed) throw new Error('The video was added; sync to see it.');
    return listed;
  }

  beginNormalizedVideo(): Promise<string> {
    return this.pickedFiles.beginOutput();
  }

  writeNormalizedVideo(
    outputToken: string,
    position: number,
    data: Uint8Array,
  ): Promise<void> {
    return this.pickedFiles.writeOutput(outputToken, position, data);
  }

  finishNormalizedVideo(
    outputToken: string,
    sourceFileName: string,
    contentType: 'video/mp4' | 'video/webm',
  ): Promise<PickedVideo> {
    return this.pickedFiles.finishOutput(
      outputToken,
      sourceFileName,
      contentType,
    );
  }

  discardNormalizedVideo(outputToken: string): Promise<void> {
    return this.pickedFiles.discardOutput(outputToken);
  }

  /** The system file dialog, for an image to upload. */
  async pickImage(): Promise<PickedImage | null> {
    const window = this.options.getOperatorWindow();
    const options: Electron.OpenDialogOptions = {
      title: 'Choose a background image',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
    };
    const chosen = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    const path = chosen.filePaths[0];
    if (chosen.canceled || !path) return null;
    return this.pickedImages.add(path);
  }

  /**
   * Uploads a picked image through the API, which re-encodes it (dropping
   * its metadata), and adds it. The laptop then downloads the stored image
   * like any other: what it shows is what every laptop shows.
   */
  async uploadImage(token: string, name: string): Promise<MediaItem> {
    await this.sessionReady;
    const picked = this.pickedImages.get(token);
    if (!picked) throw new Error('Choose the image again.');
    const workspaceId = this.requireWorkspace();
    const session = this.requireSession();
    const form = new FormData();
    form.set('purpose', 'background_image');
    form.set(
      'file',
      new Blob([await readFile(picked.path)], { type: picked.contentType }),
      picked.fileName,
    );
    const uploaded = await session.request({
      method: 'POST',
      path: '/api/files',
      schema: uploadedFileSchema,
      formData: form,
    });
    const media = await session.request({
      method: 'POST',
      path: `/api/workspaces/${workspaceId}/media`,
      schema: mediaSchema,
      body: { fileId: uploaded.id, name },
    });
    this.pickedImages.forget(token);
    await this.syncNow();
    // The server stored a re-encoded copy, so even this laptop needs it from
    // storage. Fetch it now, as the last step of the operator's own upload —
    // a presentation in progress does not hold it back, as it holds back
    // background downloads. If this fails, synchronisation tries again.
    const folder = this.mediaFolder;
    if (folder && isMediaType(media.contentType)) {
      await folder
        .download(
          {
            sha256: media.sha256,
            sizeBytes: media.sizeBytes,
            contentType: media.contentType,
            name: media.name,
          },
          () => this.mediaDownloadUrl(session, media.id),
          (input, init) => net.fetch(input, init),
        )
        .catch((error: unknown) => {
          console.error('Fetching the uploaded image failed:', error);
        });
    }
    const listed = (await this.listMedia()).find(
      (item) => item.id === media.id,
    );
    if (!listed) throw new Error('The image was added; sync to see it.');
    return listed;
  }

  async renameMedia(mediaId: string, name: string): Promise<void> {
    await this.writeOnline('PATCH', `media/${mediaId}`, mediaSchema, { name });
  }

  async deleteMedia(mediaId: string): Promise<void> {
    await this.writeOnline('DELETE', `media/${mediaId}`);
  }

  /** Keeps a still frame the operator window drew from a downloaded video. */
  async saveMediaPoster(sha256: string, webp: Uint8Array): Promise<void> {
    const folder = this.mediaFolder;
    const isKnown = (await this.loadMedia()).some(
      (media) => media.sha256 === sha256,
    );
    if (!folder || !isKnown) return;
    await folder.savePoster(sha256, webp);
  }

  /**
   * The local file a `pakita-media://` URL names: a verified video or still
   * frame in this account's media folder (`files/<sha256>.<ext>`), or a
   * video the operator just picked (`picked/<token>`). Nothing else.
   */
  resolveMediaFile(url: URL): { path: string; contentType: string } | null {
    const name = url.pathname.replace(/^\//, '');
    if (url.hostname === 'files' && this.mediaFolder) {
      const file = MEDIA_FILE_NAME.exec(name);
      return file
        ? {
            path: this.mediaFolder.pathOf(name),
            contentType: TYPE_BY_EXTENSION[file[2]!]!,
          }
        : null;
    }
    if (url.hostname === 'picked') {
      const picked = this.pickedFiles.get(name);
      return picked
        ? { path: picked.path, contentType: picked.contentType }
        : null;
    }
    return null;
  }

  private mediaUrlOf(media: Pick<Media, 'sha256' | 'contentType'>): string {
    const extension = isMediaType(media.contentType)
      ? MEDIA_EXTENSIONS[media.contentType]
      : 'bin';
    return `pakita-media://files/${media.sha256}.${extension}`;
  }

  /** The current workspace's videos, as stored (each validated). */
  private async loadMedia(): Promise<Media[]> {
    const { workspaceId } = this.settings.get();
    if (!this.database || !workspaceId) return [];
    return (await this.database.listMedia(workspaceId)).flatMap((stored) => {
      const parsed = mediaSchema.safeParse(stored);
      return parsed.success ? [parsed.data] : [];
    });
  }

  private startMedia(database: DatabaseClient, session: Session): void {
    const folder = this.mediaFolder;
    this.mediaSync?.stop();
    if (!folder) return;
    this.mediaSync = new MediaSync({
      folder,
      listMedia: () => this.loadMedia(),
      listAllHashes: () => database.listMediaHashes(),
      downloadUrl: (mediaId) => this.mediaDownloadUrl(session, mediaId),
      fetchFunction: (input, init) => net.fetch(input, init),
      isLive: () => this.live.isLive,
      onChange: (states) => this.send(IpcEvent.mediaFiles, states),
    });
  }

  /** A fresh signed URL for one background's stored bytes. */
  private async mediaDownloadUrl(
    session: Session,
    mediaId: string,
  ): Promise<string> {
    const workspaceId = this.requireWorkspace();
    const download = await session.request({
      method: 'GET',
      path: `/api/workspaces/${workspaceId}/media/${mediaId}/download`,
      schema: mediaDownloadSchema,
    });
    return download.url;
  }

  private stopMedia(): void {
    this.mediaSync?.stop();
    this.mediaSync = null;
    this.mediaFolder = null;
  }

  async listPlaylists(): Promise<PlaylistSummary[]> {
    const { workspaceId } = this.settings.get();
    if (!this.database || !workspaceId) return [];
    return this.database.listPlaylists(workspaceId);
  }

  /** The playlist with each entry's readiness on this laptop. */
  async getPlaylist(playlistId: string): Promise<PlaylistView | null> {
    const playlist = await this.loadPlaylist(playlistId);
    if (!playlist) return null;
    const entries = await resolvePlaylist(playlist, this.playlistSources());
    return {
      id: playlist.id,
      name: playlist.name,
      serviceDate: playlist.serviceDate,
      syncVersion: playlist.syncVersion,
      entries: entries.map((entry) => ({
        kind: entry.kind,
        title: entry.title,
        detail: entry.detail,
        isReady: entry.isReady,
        note: entry.note,
        slideCount: entry.slideCount,
        slides: entry.slides,
        input: entry.input,
      })),
    };
  }

  async createPlaylist(input: PlaylistInput): Promise<PlaylistView> {
    return this.savePlaylist(randomUUID(), input, true);
  }

  async updatePlaylist(
    playlistId: string,
    input: PlaylistInput,
  ): Promise<PlaylistView> {
    return this.savePlaylist(playlistId, input, false);
  }

  private async savePlaylist(
    id: string,
    input: PlaylistInput,
    isNew: boolean,
  ): Promise<PlaylistView> {
    const { expectedSyncVersion, ...content } = input;
    const workspaceId = this.requireWorkspace();
    const saved = await this.requireDatabase().saveUnsent({
      workspaceId,
      kind: 'playlist',
      id,
      isNew,
      expectedVersion: expectedSyncVersion,
      input: content,
      payload: {
        ...composePlaylist(content, {
          id,
          workspaceId,
          held: isNew ? null : await this.loadPlaylist(id),
          now: new Date(),
        }),
      },
    });
    if (!saved) {
      throw new Error(
        'This playlist was changed elsewhere, so your last change was not saved. It now shows the newer copy.',
      );
    }
    const view = await this.getPlaylist(id);
    this.onSavedHere();
    if (!view) throw new Error('This laptop’s copy cannot be read.');
    return view;
  }

  async deletePlaylist(playlistId: string): Promise<void> {
    await this.deleteHere('playlist', playlistId);
  }

  // ── Displays and presentation (offline) ───────────────────────────────

  listDisplays(): DisplayInfo[] {
    const primaryId = screen.getPrimaryDisplay().id;
    const chosenId = this.settings.get().projectorDisplayId;
    return screen.getAllDisplays().map((display, index) => ({
      id: display.id,
      label: display.label || `Display ${index + 1}`,
      width: display.size.width,
      height: display.size.height,
      isPrimary: display.id === primaryId,
      isChosen: display.id === chosenId,
    }));
  }

  /** `null` returns to automatic placement. */
  chooseDisplay(displayId: number | null): void {
    this.settings.update({ projectorDisplayId: displayId });
    if (this.live.isLive) this.projector.place();
    this.notifyDisplaysChanged();
  }

  /** Builds the deck from the laptop's copy and goes live. Never waits on the network. */
  async startLive(
    songId: string,
    arrangementId: string | null,
    slideIndex = 0,
  ): Promise<LiveState> {
    const loaded = await this.loadSong(songId);
    if (loaded.status === 'missing') {
      throw new Error(
        'That song is no longer on this laptop — it may have been deleted.',
      );
    }
    if (loaded.status === 'unreadable') {
      throw new Error(
        'This laptop’s copy of that song cannot be read. Update Pakita.',
      );
    }
    const { song } = loaded;
    const slides = buildSongSlides(song, arrangementId ?? undefined);
    // The arrangement those slides came from (the default when none given).
    const arrangement =
      song.arrangements.find((candidate) => candidate.id === arrangementId) ??
      song.arrangements.find((candidate) => candidate.isDefault);
    if (!slides || !arrangement) {
      throw new Error(
        'This song changed since you selected it. Select it again.',
      );
    }
    if (slides.length === 0) {
      throw new Error('That version of the song has no slides.');
    }
    const styled = (await this.styleSlides()).song(song, slides);
    this.live.start(
      { kind: 'song', songId: song.id, arrangementName: arrangement.name },
      song.title,
      styled,
    );
    // Straight to the chosen slide: the first is never shown on the way.
    this.live.goTo(slideIndex);
    this.projector.open();
    return this.broadcastLiveState();
  }

  /**
   * Presents verses chosen in a chapter, from the laptop's copy of a
   * translation: together on one slide, the rest of the chapter around them
   * in steps of as many verses, so Next and Previous read on
   * (`groupAroundChosen`).
   */
  async startPassage(passage: PassageRequest): Promise<LiveState> {
    const loaded = await this.loadVerses({
      translationId: passage.translationId,
      bookCode: passage.bookCode,
      start: { chapter: passage.chapter, verse: 1 },
      end: { chapter: passage.chapter, verse: Number.MAX_SAFE_INTEGER },
    });
    const { groups, chosenAt } = groupAroundChosen(
      loaded?.verses ?? [],
      new Set(passage.verses),
    );
    const chosen = groups[chosenAt] ?? [];
    if (
      !loaded ||
      !chosen.some((verse) => passage.verses.includes(verse.verse))
    ) {
      throw new Error('That passage is not on this laptop.');
    }
    const styled = (await this.styleSlides()).passage(
      buildPassageSlides(loaded.translation, loaded.book, groups),
    );
    this.live.start(
      { kind: 'passage' },
      `${formatReference(loaded.book.name, chosen)} (${loaded.translation.code})`,
      styled,
    );
    this.live.goTo(chosenAt);
    this.projector.open();
    return this.broadcastLiveState();
  }

  /**
   * Presents a whole playlist as one deck, from the entry chosen (at its
   * slide `slideIndex`). Every
   * entry the laptop holds is in the deck, fixed at this moment with its
   * style; an entry it lacks is left out.
   */
  async startPlaylist(
    playlistId: string,
    entryIndex: number,
    slideIndex = 0,
  ): Promise<LiveState> {
    const playlist = await this.loadPlaylist(playlistId);
    if (!playlist) {
      throw new Error('That playlist is no longer on this laptop.');
    }
    const entries = await resolvePlaylist(
      playlist,
      this.playlistSources(),
      await this.styleSlides(),
    );
    const deck = buildDeck(entries);
    const start = deck.startIndexes[entryIndex];
    if (start === undefined || start === null) {
      throw new Error(
        entries[entryIndex]?.note ?? 'That entry cannot be presented.',
      );
    }
    this.live.start(
      { kind: 'playlist', playlistId, entryStarts: deck.startIndexes },
      playlist.name,
      deck.slides,
    );
    // Straight to the chosen slide of that entry, never past its end.
    this.live.goTo(
      start + Math.min(slideIndex, (entries[entryIndex]?.slideCount ?? 1) - 1),
    );
    this.projector.open();
    return this.broadcastLiveState();
  }

  next(): LiveState {
    this.live.next();
    return this.broadcastLiveState();
  }

  previous(): LiveState {
    this.live.previous();
    return this.broadcastLiveState();
  }

  goTo(index: number): LiveState {
    this.live.goTo(index);
    return this.broadcastLiveState();
  }

  toggleBlackout(): LiveState {
    this.live.toggleBlackout();
    return this.broadcastLiveState();
  }

  toggleTextHidden(): LiveState {
    this.live.toggleTextHidden();
    return this.broadcastLiveState();
  }

  /**
   * Draws another saved background under what is live (black for null),
   * from the laptop's copy, the text untouched. It stays until changed or
   * the presentation stops, and is saved nowhere.
   */
  async setLiveBackground(backgroundId: string | null): Promise<LiveState> {
    if (!this.live.isLive) {
      throw new Error('Nothing is being presented.');
    }
    if (backgroundId === null) {
      this.live.setBackground({ look: BLACK_BACKGROUND, backgroundId: null });
      return this.broadcastLiveState();
    }
    const chosen = await this.resolveBackground(backgroundId);
    if (chosen.backgroundId === null) {
      throw new Error('That background is no longer on this laptop.');
    }
    this.live.setBackground(chosen);
    return this.broadcastLiveState();
  }

  stopLive(): LiveState {
    this.live.stop();
    this.projector.close();
    const state = this.broadcastLiveState();
    // Videos waited while presenting; carry on.
    void this.mediaSync?.run();
    return state;
  }

  liveState(): LiveState {
    return this.live.snapshot(this.projector.getStatus());
  }

  isProjectorContents(contentsId: number): boolean {
    return this.projector.isProjectorContents(contentsId);
  }

  async shutdown(): Promise<void> {
    if (this.updateCheckTimer) clearTimeout(this.updateCheckTimer);
    this.cancelDatabaseReopen();
    this.stopBackgroundSync();
    this.projector.close();
    await this.database?.close();
  }

  // ── Internals ─────────────────────────────────────────────────────────

  private async useServer(
    origin: string,
    account: StoredAccount | null,
  ): Promise<void> {
    if (this.api?.origin === origin) return;
    this.api = new ApiClient(origin, (input, init) => net.fetch(input, init));
    this.session = await Session.restore(this.api, this.credentials, account);
  }

  private openDatabase(account: StoredAccount): void {
    const directory = this.accountDirectory(account);
    mkdirSync(directory, { recursive: true });
    const client: DatabaseClient = new DatabaseClient(
      this.options.databaseWorkerPath,
      join(directory, 'pakita.sqlite'),
      console.error,
      () => this.reopenDatabase(client, account),
    );
    this.database = client;
    this.mediaFolder = new MediaFolder(join(directory, 'media'));
  }

  /**
   * The database worker stopped by itself (it crashed): open it again, at
   * most once a minute, so a fault that repeats cannot spin, but always
   * eventually. A presentation is
   * unaffected meanwhile — its slides are in memory.
   */
  private reopenDatabase(
    stopped: DatabaseClient,
    account: StoredAccount,
  ): void {
    if (this.databaseReopenTimer) return;
    const delay = Math.max(
      1_000,
      this.lastDatabaseReopen +
        DATABASE_REOPEN_INTERVAL_MILLISECONDS -
        Date.now(),
    );
    this.databaseReopenTimer = setTimeout(() => {
      this.databaseReopenTimer = null;
      // Signed out, replaced or shut down in the meantime: nothing to reopen.
      if (this.database !== stopped) return;
      this.lastDatabaseReopen = Date.now();
      this.openDatabase(account);
      if (this.syncEngine) this.startSync();
    }, delay);
    this.databaseReopenTimer.unref();
  }

  private cancelDatabaseReopen(): void {
    if (this.databaseReopenTimer) clearTimeout(this.databaseReopenTimer);
    this.databaseReopenTimer = null;
  }

  /** Wires synchronisation to the open database and current session. */
  private startSync(): void {
    const { database, session } = this;
    const account = session?.getAccount();
    // Until a password an administrator chose is replaced, the server answers
    // nothing a synchronisation needs.
    if (!database || !session || !account || account.isPasswordChangeRequired)
      return;
    const engine: SyncEngine = new SyncEngine(
      {
        fetchChanges: async (workspaceId, cursor, limit) => {
          try {
            return await session.request({
              method: 'GET',
              path: `/api/workspaces/${workspaceId}/sync/changes?cursor=${cursor}&limit=${limit}`,
              schema: syncChangesSchema,
            });
          } catch (error) {
            // An older server's page lacks what this app reads: say which
            // side to update rather than that the answer was unexpected.
            if (error instanceof ApiError && error.status === 200) {
              await this.assertCompatibleServer();
            }
            throw error;
          }
        },
        database,
        uploadUnsent: (workspaceId, refused) =>
          uploadUnsent(
            workspaceId,
            {
              database,
              checkServer: () => this.assertCompatibleServer(),
              send: async ({ method, path, kind, body }) => {
                const saved = await session.request<{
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
        syncBibleTranslations: async () => {
          await syncBibleTranslations({
            isLive: () => this.live.isLive,
            listTranslations: () =>
              session.request({
                method: 'GET',
                path: '/api/bible-translations',
                schema: bibleTranslationListSchema,
              }),
            downloadContent: (translationId) =>
              session.request({
                method: 'GET',
                path: `/api/bible-translations/${translationId}/content`,
                schema: bibleContentSchema,
                timeoutMilliseconds: BIBLE_DOWNLOAD_TIMEOUT_MILLISECONDS,
                maxResponseBytes: MAX_BIBLE_DOWNLOAD_BYTES,
              }),
            database,
            rejectedContent: this.rejectedBibleContent,
          });
        },
        now: () => new Date(),
      },
      // An engine replaced since (sign-out, another account, a reopened
      // database) finishes its run quietly: its status is no longer this
      // laptop's.
      () => {
        if (this.syncEngine === engine) void this.publishSyncStatus();
      },
    );
    this.syncEngine = engine;
    this.startMedia(database, session);
    if (this.settings.get().workspaceId) {
      this.startBackgroundSync();
      void this.syncNow();
    }
  }

  /**
   * Writes to the workspace on the server, then synchronises: for what only
   * the server can do (copying to another church, background files).
   */
  private async writeOnline<Result>(
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    schema?: z.ZodType<Result>,
    body?: unknown,
  ): Promise<Result> {
    await this.sessionReady;
    const workspaceId = this.requireWorkspace();
    const result = await this.requireSession().request({
      method,
      path: `/api/workspaces/${workspaceId}/${path}`,
      schema,
      body,
    });
    await this.syncNow();
    return result;
  }

  private async loadPlaylist(playlistId: string) {
    const { workspaceId } = this.settings.get();
    if (!this.database || !workspaceId) return null;
    const parsed = playlistSchema.safeParse(
      await this.database.getPlaylist(workspaceId, playlistId),
    );
    return parsed.success ? parsed.data : null;
  }

  /** The current church's styles, as stored (each validated). */
  private async loadStyles(): Promise<
    Array<Omit<StoredStyle, 'style'> & { readonly style: Style }>
  > {
    const { workspaceId } = this.settings.get();
    if (!this.database || !workspaceId) return [];
    return (await this.database.listStyles(workspaceId)).flatMap((stored) => {
      const parsed = styleSchema.safeParse(stored.style);
      return parsed.success ? [{ ...stored, style: parsed.data }] : [];
    });
  }

  /**
   * How to give slides the look they are presented with, from the laptop's
   * copy, so a deck carries it for the whole presentation: a song's own style
   * (else the default for songs), and the default for the Bible on a verse. A
   * slide's own settings are drawn over it (`lookOfSlide`).
   */
  private async styleSlides(): Promise<SlideStyler> {
    const styles = (await this.loadStyles()).map(({ style }) => style);
    const withLook = (slides: readonly Slide[], style: Style | null) => {
      const look = lookOf(style);
      return slides.map((slide) => ({ ...slide, look }));
    };
    return {
      song: (song, slides) =>
        withLook(slides, styleOfSong(styles, song.styleId)),
      passage: (slides) =>
        withLook(slides, styles.find((style) => style.isBibleDefault) ?? null),
    };
  }

  /**
   * A saved background as this laptop can draw it now (its file once held,
   * else its colour); black when there is none, or it is no longer here.
   */
  private async resolveBackground(
    backgroundId: string | null,
  ): Promise<ChosenBackground> {
    const background = backgroundId
      ? (await this.loadBackgrounds()).find(
          (candidate) => candidate.background.id === backgroundId,
        )?.background
      : undefined;
    if (!background) return { look: BLACK_BACKGROUND, backgroundId: null };
    return {
      look: backgroundLookOf(
        background,
        await this.localMediaOf(background.mediaId),
      ),
      backgroundId: background.id,
    };
  }

  /** The current workspace's saved backgrounds, as stored (each validated). */
  private async loadBackgrounds(): Promise<
    Array<{ background: Background; unsent: UnsentState | null }>
  > {
    const { workspaceId } = this.settings.get();
    if (!this.database || !workspaceId) return [];
    return (await this.database.listBackgrounds(workspaceId)).flatMap(
      ({ background, unsent }) => {
        const parsed = backgroundSchema.safeParse(background);
        return parsed.success ? [{ background: parsed.data, unsent }] : [];
      },
    );
  }

  /**
   * An image or video as this laptop holds it now (verified), or null —
   * then the background's own colour shows.
   */
  private async localMediaOf(
    mediaId: string | null,
  ): Promise<LocalMedia | null> {
    const folder = this.mediaFolder;
    if (!mediaId || !folder) return null;
    const media = (await this.loadMedia()).find(
      (candidate) => candidate.id === mediaId,
    );
    if (!media || !isMediaType(media.contentType)) return null;
    const isHeld = await folder.has({
      sha256: media.sha256,
      contentType: media.contentType,
    });
    return isHeld ? { kind: media.kind, url: this.mediaUrlOf(media) } : null;
  }

  /** A range of verses from the laptop's copy, with its translation and book. */
  private async loadVerses(range: {
    readonly translationId: string;
    readonly bookCode: string;
    readonly start: { readonly chapter: number; readonly verse: number };
    readonly end: { readonly chapter: number; readonly verse: number };
  }) {
    if (!this.database) return null;
    const translation = (await this.database.listBibleTranslations()).find(
      (candidate) => candidate.id === range.translationId,
    );
    const book = translation
      ? (await this.database.listBibleBooks(translation.id)).find(
          (candidate) => candidate.code === range.bookCode,
        )
      : undefined;
    if (!translation || !book) return null;
    const verses = await this.database.getBiblePassage(
      translation.id,
      book.code,
      range.start,
      range.end,
    );
    return verses.length === 0 ? null : { translation, book, verses };
  }

  /**
   * A playlist's reading: its whole range on one slide (a slide a chapter),
   * as it showed when its verses were chosen and presented together.
   */
  private async loadPassage(
    range: Parameters<AppController['loadVerses']>[0],
  ): Promise<LoadedPassage | null> {
    const loaded = await this.loadVerses(range);
    if (!loaded) return null;
    const byChapter = new Map<number, PassageVerse[]>();
    for (const verse of loaded.verses) {
      byChapter.set(verse.chapter, [
        ...(byChapter.get(verse.chapter) ?? []),
        verse,
      ]);
    }
    return {
      reference: formatReference(loaded.book.name, loaded.verses),
      translationCode: loaded.translation.code,
      slides: buildPassageSlides(loaded.translation, loaded.book, [
        ...byChapter.values(),
      ]),
    };
  }

  private playlistSources() {
    return {
      song: async (songId: string) => {
        const loaded = await this.loadSong(songId);
        return loaded.status === 'found' ? loaded.song : null;
      },
      passage: (item: {
        bibleTranslationId: string;
        bookCode: string;
        startChapter: number;
        startVerse: number;
        endChapter: number;
        endVerse: number;
      }) =>
        this.loadPassage({
          translationId: item.bibleTranslationId,
          bookCode: item.bookCode,
          start: { chapter: item.startChapter, verse: item.startVerse },
          end: { chapter: item.endChapter, verse: item.endVerse },
        }),
    };
  }

  private translationUploader(session: Session): TranslationUploader {
    const base = '/api/bible-translations';
    return {
      deleteLeftoverDraft: async (code) => {
        const translations = await session.request({
          method: 'GET',
          path: base,
          schema: bibleTranslationListSchema,
        });
        const leftover = translations.find(
          (translation) =>
            !translation.isPublished &&
            translation.code === code.trim().toUpperCase(),
        );
        if (leftover) {
          await session.request({
            method: 'DELETE',
            path: `${base}/${leftover.id}`,
          });
        }
      },
      createDraft: async (input) =>
        (
          await session.request({
            method: 'POST',
            path: base,
            schema: bibleTranslationSchema,
            body: { ...input, sourceUrl: input.sourceUrl ?? undefined },
          })
        ).id,
      putChapter: (translationId, bookCode, chapter, body) =>
        retryWhenRateLimited(() =>
          session.request({
            method: 'PUT',
            path: `${base}/${translationId}/books/${bookCode}/chapters/${chapter}`,
            body,
          }),
        ),
      publish: async (translationId) => {
        await session.request({
          method: 'POST',
          path: `${base}/${translationId}/publish`,
          timeoutMilliseconds: PUBLISH_TIMEOUT_MILLISECONDS,
        });
      },
      deleteDraft: (translationId) =>
        session.request({ method: 'DELETE', path: `${base}/${translationId}` }),
    };
  }

  // One folder per (server, account): two accounts on one laptop, or one
  // account on two servers, never share content.
  private accountDirectory(account: StoredAccount): string {
    const key = createHash('sha256')
      .update(`${account.origin}\n${account.userId}`)
      .digest('hex')
      .slice(0, 24);
    return join(this.options.userDataDirectory, 'accounts', key);
  }

  private startBackgroundSync(): void {
    this.stopBackgroundSync();
    this.backgroundSyncTimer = setInterval(
      () => void this.syncNow(),
      BACKGROUND_SYNC_INTERVAL_MILLISECONDS,
    );
  }

  private stopBackgroundSync(): void {
    if (this.backgroundSyncTimer) clearInterval(this.backgroundSyncTimer);
    this.backgroundSyncTimer = null;
  }

  private broadcastLiveState(): LiveState {
    // Nothing downloads during a presentation (its partial file resumes).
    if (this.live.isLive) this.mediaSync?.stop();
    const state = this.liveState();
    this.send(IpcEvent.liveState, state);
    this.projector.send(state);
    return state;
  }

  private notifyDisplaysChanged(): void {
    this.send(IpcEvent.displaysChanged, null);
  }

  private send(channel: string, payload: unknown): void {
    const window = this.options.getOperatorWindow();
    if (window && !window.isDestroyed()) {
      window.webContents.send(channel, payload);
    }
  }

  private summarise(account: StoredAccount): AccountSummary {
    return {
      origin: account.origin,
      email: account.email,
      displayName: account.displayName,
      isSignedIn: this.session?.isSignedIn ?? false,
      isPasswordChangeRequired: account.isPasswordChangeRequired,
    };
  }

  /** Every row of a list endpoint, page by page (the API caps a page at 100). */
  /** One page of a server list, searched by `query.search` on the server. */
  private async requestListPage<Row>(
    path: string,
    filters: Record<string, string>,
    query: ListPageQuery,
    schema: z.ZodType<{ data: Row[]; meta: { totalPages: number } }>,
  ): Promise<{ data: Row[]; hasMore: boolean }> {
    const parameters = new URLSearchParams({
      ...filters,
      page: String(query.page),
      perPage: String(SERVER_LIST_PAGE_SIZE),
    });
    const search = query.search.trim();
    if (search) parameters.set('search', search);
    const result = await this.requireSession().request({
      method: 'GET',
      path: `${path}?${parameters.toString()}`,
      schema,
    });
    return {
      data: result.data,
      hasMore: query.page < result.meta.totalPages,
    };
  }

  private async fetchAllPages<Row>(
    path: string,
    schema: z.ZodType<{ data: Row[]; meta: { totalPages: number } }>,
  ): Promise<Row[]> {
    const session = this.requireSession();
    const rows: Row[] = [];
    for (let page = 1; page <= MAX_LIST_PAGES; page += 1) {
      const result = await session.request({
        method: 'GET',
        path: `${path}&perPage=100&page=${page}`,
        schema,
      });
      rows.push(...result.data);
      if (page >= result.meta.totalPages) break;
    }
    return rows;
  }

  private requireServer(): { api: ApiClient; session: Session } {
    if (!this.api || !this.session) {
      throw new Error('Connect to your church server first.');
    }
    return { api: this.api, session: this.session };
  }

  private requireSession(): Session {
    const { session } = this.requireServer();
    if (!session.getAccount()) {
      throw new SignInRequiredError();
    }
    return session;
  }

  private requireDatabase(): DatabaseClient {
    if (!this.database) throw new SignInRequiredError();
    return this.database;
  }

  private requireWorkspace(): string {
    const { workspaceId } = this.settings.get();
    if (!workspaceId) {
      throw new Error('Choose a workspace first.');
    }
    return workspaceId;
  }
}

async function retryWhenRateLimited<Result>(
  send: () => Promise<Result>,
): Promise<Result> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await send();
    } catch (error) {
      const isRateLimited = error instanceof ApiError && error.status === 429;
      if (!isRateLimited || attempt >= RATE_LIMIT_RETRIES) throw error;
      await new Promise((resolve) =>
        setTimeout(resolve, RATE_LIMIT_DELAY_MILLISECONDS),
      );
    }
  }
}

function toListedAccount(
  user: z.infer<typeof userPageSchema>['data'][number],
): ListedAccount {
  return {
    ...toManagedAccount(user),
    platformRoles: user.platformRoles,
    churches: user.workspaceMemberships.map((membership) => ({
      id: membership.workspaceId,
      name: membership.workspaceName,
      roleName: membership.roleName,
      isSuspended: membership.status === 'suspended',
    })),
  };
}

function toManagedAccount(user: z.infer<typeof userSchema>): ManagedAccount {
  return {
    id: user.id,
    email: user.email,
    username: user.username,
    firstName: user.firstName,
    lastName: user.lastName,
    displayName: `${user.firstName} ${user.lastName}`.trim(),
    isActive: user.isActive,
    isPasswordChangeRequired: user.isPasswordChangeRequired,
  };
}

function toInvitationSummary(
  invitation: z.infer<typeof invitationSchema>,
): InvitationSummary {
  const invitee = invitation.invitedUser;
  return {
    id: invitation.id,
    invitee: invitee
      ? `${invitee.firstName} ${invitee.lastName}`.trim()
      : 'A removed account',
    roleName: invitation.role.name,
    expiresAt: invitation.expiresAt,
  };
}

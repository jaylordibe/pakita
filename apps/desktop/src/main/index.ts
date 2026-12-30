import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu } from 'electron';
import { join } from 'node:path';
import { z } from 'zod';

import { apiConstraints } from '../shared/api/constraints';
import {
  bibleBookCodeValues,
  themeBackgroundValues,
  themeFontValues,
  themeTextAlignValues,
  backgroundKindValues,
  songSectionKindValues,
} from '../shared/api/enums';
import {
  type ClipboardCopy,
  IpcChannel,
  type IpcChannelName,
} from '../shared/ipc-contract';
import {
  LINES_PER_SLIDE_CHOICES,
  MAX_PASTE_HTML_LENGTH,
  MAX_PASTE_LENGTH,
} from '../shared/lyrics-import';
import { slideStyleSchema, textBoxSchema } from './api/api-schemas';
import { SHORTCUT_KEY } from '../shared/slides';
import { AppController } from './app-controller';
import { APP_VERSION } from './app-version';
import { showDevelopmentDockIcon, windowIcon } from './app-icon';
import { keepTestWindowsOffScreen } from './off-screen-for-tests';
import { bibleTranslationInputSchema } from './bible/bible-translation-input';
import { applicationMenuTemplate } from './application-menu';
import { registerIpcHandler } from './ipc-registry';
import { RepeatLimit } from './repeat-limit';
import {
  installWebContentsGuards,
  registerAppSchemePrivileges,
  serveMediaScheme,
  serveRendererFromAppScheme,
} from './security';
import {
  APP_ORIGIN,
  createSecureWebPreferences,
  createTrustedOrigins,
} from './security-policy';

// electron-vite sets this only while `pnpm dev` runs; a packaged app never
// trusts a development server. An empty value means "none", not a URL.
const developmentServerUrl = app.isPackaged
  ? undefined
  : process.env.ELECTRON_RENDERER_URL || undefined;
const trustedOrigins = createTrustedOrigins(developmentServerUrl);

// An unpackaged run (`pnpm dev`, the end-to-end tests) never shares an
// installed Pakita's data on the same computer: its own name, so its own
// keychain item, and its own folder, so a developer's sign-in and database
// never reach the installed app, nor the other way round. The end-to-end
// tests run against a throwaway folder instead. Both only unpackaged, so
// neither can ever redirect a church's real data.
if (!app.isPackaged) {
  app.setName(`${app.getName()} (development)`);
  app.setPath(
    'userData',
    process.env.PAKITA_TEST_USER_DATA_DIRECTORY ||
      join(app.getPath('appData'), app.getName()),
  );
}

keepTestWindowsOffScreen();

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  registerAppSchemePrivileges();
  void app.whenReady().then(start);
}

let operatorWindow: BrowserWindow | null = null;
/** The operator window holds edits that quitting would lose. */
let hasUnsavedChanges = false;

function pageUrl(page: 'index' | 'projector'): string {
  return developmentServerUrl
    ? `${developmentServerUrl}/${page}.html`
    : `${APP_ORIGIN}/${page}.html`;
}

// ── IPC payload schemas: the shape and size of what a renderer may send ──
const uuid = z.uuid();
const listPageQuerySchema = z
  .object({
    search: z.string().max(100),
    page: z.number().int().min(1).max(100_000),
  })
  .strict();
const newPasswordLimits = apiConstraints.UpdateAuthUserPasswordDto.newPassword;
const newAccountLimits = apiConstraints.CreateUserDto;
const newAccountInputSchema = z
  .object({
    email: z.email().max(254),
    username: z
      .string()
      .min(newAccountLimits.username.minLength)
      .max(newAccountLimits.username.maxLength)
      .regex(new RegExp(newAccountLimits.username.pattern))
      .nullable(),
    firstName: z
      .string()
      .trim()
      .min(newAccountLimits.firstName.minLength)
      .max(newAccountLimits.firstName.maxLength),
    lastName: z
      .string()
      .trim()
      .min(newAccountLimits.lastName.minLength)
      .max(newAccountLimits.lastName.maxLength),
  })
  .strict();
const churchNameLimits = apiConstraints.CreateWorkspaceDto.name;
const churchName = z
  .string()
  .trim()
  .min(churchNameLimits.minLength)
  .max(churchNameLimits.maxLength);
const invitationLimits = apiConstraints.CreateWorkspaceInvitationDto;
const invitationCodeLimits = apiConstraints.AcceptWorkspaceInvitationDto.token;
const songLimits = apiConstraints.CreateSongDto;
const sectionLimits = apiConstraints.SongSectionInputDto;
const arrangementLimits = apiConstraints.SongArrangementInputDto;
const sectionKey = z.string().regex(new RegExp(sectionLimits.key.pattern));
const expectedSyncVersion = z
  .number()
  .int()
  .min(apiConstraints.UpdateSongDto.expectedSyncVersion.minimum)
  .optional();
const songInputSchema = z
  .object({
    title: z
      .string()
      .min(songLimits.title.minLength)
      .max(songLimits.title.maxLength),
    artist: z.string().max(songLimits.artist.maxLength).nullable(),
    styleId: uuid.nullable().optional(),
    sections: z
      .array(
        z
          .object({
            key: sectionKey,
            kind: z.enum(songSectionKindValues),
            label: z
              .string()
              .min(sectionLimits.label.minLength)
              .max(sectionLimits.label.maxLength),
            lyrics: z
              .string()
              .min(sectionLimits.lyrics.minLength)
              .max(sectionLimits.lyrics.maxLength),
            // How each slide looks where it differs from the song's style; null: as it.
            slideStyles: z
              .array(slideStyleSchema.nullable())
              .max(sectionLimits.slideStyles.maxItems)
              .optional(),
            // Each slide's shortcut key; null: none.
            slideShortcutKeys: z
              .array(z.string().regex(SHORTCUT_KEY).nullable())
              .max(sectionLimits.slideShortcutKeys.maxItems)
              .optional(),
          })
          .strict(),
      )
      .min(songLimits.sections.minItems)
      .max(songLimits.sections.maxItems),
    arrangements: z
      .array(
        z
          .object({
            name: z
              .string()
              .min(arrangementLimits.name.minLength)
              .max(arrangementLimits.name.maxLength),
            isDefault: z.boolean(),
            sectionKeys: z
              .array(sectionKey)
              .min(arrangementLimits.sectionKeys.minItems)
              .max(arrangementLimits.sectionKeys.maxItems),
          })
          .strict(),
      )
      .min(songLimits.arrangements.minItems)
      .max(songLimits.arrangements.maxItems)
      .optional(),
    expectedSyncVersion,
  })
  .strict();

const bookCode = z.enum(bibleBookCodeValues);
const chapterNumber = z.number().int().min(1).max(200);
const verseNumber = z.number().int().min(1).max(200);

const hexColour = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const textScaleLimits = apiConstraints.CreateStyleDto.textScale;
const styleInputSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    textColor: hexColour,
    font: z.enum(themeFontValues),
    textScale: z
      .number()
      .int()
      .min(textScaleLimits.minimum)
      .max(textScaleLimits.maximum),
    textAlign: z.enum(themeTextAlignValues),
    textBox: textBoxSchema,
    // Only ever chosen: another style is made the default instead.
    isSongDefault: z.literal(true).optional(),
    isBibleDefault: z.literal(true).optional(),
  })
  .strict();
const backgroundNameLimits = apiConstraints.CreateBackgroundDto.name;
const backgroundInputSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(backgroundNameLimits.minLength)
      .max(backgroundNameLimits.maxLength),
    kind: z.enum(backgroundKindValues),
    color: hexColour,
    gradient: z.enum(themeBackgroundValues).nullable().optional(),
    mediaId: uuid.nullable().optional(),
  })
  .strict();

const mediaLimits = apiConstraints.CreateMediaDto;
const mediaName = z
  .string()
  .trim()
  .min(mediaLimits.name.minLength)
  .max(mediaLimits.name.maxLength);
const wholeNumberIn = (range: { minimum: number; maximum: number }) =>
  z.number().int().min(range.minimum).max(range.maximum);

const playlistItemInputSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('song'),
      songId: uuid,
      arrangementName: z
        .string()
        .min(arrangementLimits.name.minLength)
        .max(arrangementLimits.name.maxLength)
        .optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('passage'),
      bibleTranslationId: uuid,
      bookCode,
      startChapter: chapterNumber,
      startVerse: chapterNumber,
      endChapter: chapterNumber,
      endVerse: chapterNumber,
    })
    .strict(),
]);

const playlistLimits = apiConstraints.CreatePlaylistDto;
const playlistInputSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(playlistLimits.name.minLength)
      .max(playlistLimits.name.maxLength),
    serviceDate: z.iso.date().nullable(),
    items: z.array(playlistItemInputSchema).max(playlistLimits.items.maxItems),
    expectedSyncVersion,
  })
  .strict();

async function start(): Promise<void> {
  showDevelopmentDockIcon();
  installWebContentsGuards(trustedOrigins);
  serveRendererFromAppScheme(join(__dirname, '../renderer'));

  const controller = new AppController({
    userDataDirectory: app.getPath('userData'),
    databaseWorkerPath: join(__dirname, 'database-worker.js'),
    projectorPreloadPath: join(__dirname, '../preload/projector.js'),
    loadProjectorPage: (window) => window.loadURL(pageUrl('projector')),
    getOperatorWindow: () => operatorWindow,
  });
  serveMediaScheme((url) => controller.resolveMediaFile(url), trustedOrigins);
  controller.initialize();
  controller.startUpdateChecks();

  // Every way out (quitting, closing the operator window) comes through here
  // once. Unsaved edits are asked about first, while everything, the
  // projector included, still runs; then the database closes cleanly before
  // the process exits: the worker finishes its statement, and the app quits
  // for real.
  let isQuitting = false;
  let isShutDown = false;
  app.on('before-quit', (event) => {
    if (isShutDown) return;
    event.preventDefault();
    if (isQuitting) return;
    isQuitting = true;
    void (async () => {
      if (!(await mayLoseChanges())) {
        isQuitting = false;
        return;
      }
      try {
        await controller.shutdown();
      } finally {
        isShutDown = true;
        app.quit();
      }
    })();
  });

  // Every channel belongs to the operator window, except reading the live
  // state, which the projector does too.
  const isOperator = (senderId: number) =>
    operatorWindow !== null &&
    !operatorWindow.isDestroyed() &&
    operatorWindow.webContents.id === senderId;
  const handle = <Schema extends z.ZodType, Result>(
    channel: IpcChannelName,
    schema: Schema,
    handler: (payload: z.infer<Schema>) => Result | Promise<Result>,
    isAllowedSender: (senderId: number) => boolean = isOperator,
  ) =>
    registerIpcHandler(ipcMain, channel, {
      schema,
      trustedOrigins,
      isAllowedSender,
      handle: handler,
    });
  const noPayload = z.undefined();

  handle(IpcChannel.appGetVersion, noPayload, () => APP_VERSION);
  handle(IpcChannel.appGetState, noPayload, () => controller.getState());
  handle(IpcChannel.appGetUpdate, noPayload, () => controller.getUpdate());
  handle(IpcChannel.appOpenUpdate, noPayload, () => controller.openUpdate());
  // Write-only, and short: the operator copies a one-time password or code.
  handle(IpcChannel.appCopyText, z.string().min(1).max(500), (text) =>
    clipboard.writeText(text),
  );
  handle(IpcChannel.appGetLinesPerSlide, noPayload, () =>
    controller.getLinesPerSlide(),
  );
  handle(
    IpcChannel.appSetLinesPerSlide,
    z.union(LINES_PER_SLIDE_CHOICES.map((size) => z.literal(size))),
    (size) => controller.setLinesPerSlide(size),
  );
  // Read only when the operator asks, to paste a song's lyrics: the text,
  // and the HTML that keeps a web page's stanza breaks.
  handle(
    IpcChannel.appReadClipboard,
    noPayload,
    async (): Promise<ClipboardCopy> => {
      const text = await clipboard.readText();
      if (text.length > MAX_PASTE_LENGTH) {
        throw new Error(
          `The clipboard holds more than ${MAX_PASTE_LENGTH.toLocaleString('en')} characters, too much for one song.`,
        );
      }
      const [item] = await clipboard.read();
      const html = item?.types.includes('text/html')
        ? await (await item.getType('text/html')).text()
        : '';
      return { text, html: html.length > MAX_PASTE_HTML_LENGTH ? '' : html };
    },
  );
  handle(IpcChannel.appSetUnsavedChanges, z.boolean(), (hasChanges) => {
    hasUnsavedChanges = hasChanges;
  });
  handle(IpcChannel.databaseGetHealth, noPayload, () =>
    controller.getDatabaseHealth(),
  );
  handle(IpcChannel.serverConnect, z.string().max(500), (address) =>
    controller.connect(address),
  );
  handle(
    IpcChannel.accountSignIn,
    z
      .object({
        identifier: z.string().min(1).max(320),
        password: z.string().min(1).max(200),
        isLosingChanges: z.boolean(),
      })
      .strict(),
    ({ identifier, password, isLosingChanges }) =>
      controller.signIn(identifier, password, isLosingChanges),
  );
  handle(
    IpcChannel.accountSignOut,
    z.object({ isLosingChanges: z.boolean() }).strict(),
    ({ isLosingChanges }) => controller.signOut(isLosingChanges),
  );
  handle(
    IpcChannel.accountChangePassword,
    z
      .object({
        // Checked, not set: any length the server would compare.
        currentPassword: z.string().min(1).max(200),
        newPassword: z
          .string()
          .min(newPasswordLimits.minLength)
          .max(newPasswordLimits.maxLength),
      })
      .strict(),
    ({ currentPassword, newPassword }) =>
      controller.changePassword(currentPassword, newPassword),
  );
  handle(IpcChannel.accountGetCapabilities, noPayload, () =>
    controller.getCapabilities(),
  );
  handle(IpcChannel.accountsList, listPageQuerySchema, (query) =>
    controller.listAccounts(query),
  );
  handle(IpcChannel.accountsCreate, newAccountInputSchema, (input) =>
    controller.createAccount(input),
  );
  handle(IpcChannel.accountsResetPassword, uuid, (accountId) =>
    controller.resetAccountPassword(accountId),
  );
  handle(
    IpcChannel.accountsUpdate,
    z.object({ accountId: uuid, input: newAccountInputSchema }).strict(),
    ({ accountId, input }) => controller.updateAccount(accountId, input),
  );
  handle(IpcChannel.invitationsListRoles, noPayload, () =>
    controller.listInvitableRoles(),
  );
  handle(IpcChannel.invitationsList, noPayload, () =>
    controller.listInvitations(),
  );
  handle(
    IpcChannel.invitationsCreate,
    z
      .object({
        identifier: z
          .string()
          .trim()
          .min(invitationLimits.identifier.minLength)
          .max(invitationLimits.identifier.maxLength),
        roleId: uuid,
      })
      .strict(),
    ({ identifier, roleId }) => controller.createInvitation(identifier, roleId),
  );
  handle(IpcChannel.invitationsReissue, uuid, (invitationId) =>
    controller.reissueInvitation(invitationId),
  );
  handle(IpcChannel.invitationsRevoke, uuid, (invitationId) =>
    controller.revokeInvitation(invitationId),
  );
  handle(
    IpcChannel.invitationsAccept,
    z
      .string()
      .trim()
      .min(invitationCodeLimits.minLength)
      .max(invitationCodeLimits.maxLength),
    (code) => controller.acceptInvitation(code),
  );
  handle(IpcChannel.workspacesBrowse, listPageQuerySchema, (query) =>
    controller.browseWorkspaces(query),
  );
  handle(IpcChannel.workspacesList, noPayload, () =>
    controller.listWorkspaces(),
  );
  handle(IpcChannel.workspaceSelect, uuid, (workspaceId) =>
    controller.selectWorkspace(workspaceId),
  );
  handle(
    IpcChannel.workspacesCreate,
    z.object({ name: churchName, ownerEmail: z.email().max(254) }).strict(),
    (input) => controller.createWorkspace(input),
  );
  handle(
    IpcChannel.workspacesRename,
    z.object({ workspaceId: uuid, name: churchName }).strict(),
    ({ workspaceId, name }) => controller.renameWorkspace(workspaceId, name),
  );
  handle(IpcChannel.workspacesDelete, uuid, (workspaceId) =>
    controller.deleteWorkspace(workspaceId),
  );
  handle(
    IpcChannel.workspacesReplaceOwner,
    z.object({ workspaceId: uuid, email: z.email().max(254) }).strict(),
    ({ workspaceId, email }) =>
      controller.replaceWorkspaceOwner(workspaceId, email),
  );
  handle(IpcChannel.workspacesGetOwner, uuid, (workspaceId) =>
    controller.getWorkspaceOwner(workspaceId),
  );
  handle(
    IpcChannel.workspacesSearchPossibleOwners,
    z.string().max(100),
    (term) => controller.searchPossibleOwners(term),
  );
  handle(
    IpcChannel.membersCreateAccount,
    newAccountInputSchema.extend({ roleId: uuid }).strict(),
    (input) => controller.createMemberAccount(input),
  );
  handle(IpcChannel.syncNow, noPayload, () => controller.syncNow());
  handle(IpcChannel.syncGetStatus, noPayload, () => controller.getSyncStatus());
  handle(IpcChannel.syncRebuild, noPayload, () =>
    controller.rebuildLocalCopy(),
  );
  handle(IpcChannel.syncListUnsent, noPayload, () => controller.listUnsent());
  handle(
    IpcChannel.syncResolveUnsent,
    z
      .object({
        kind: z.enum(['song', 'playlist', 'background', 'style']),
        id: uuid,
        choice: z.enum(['keep', 'discard']),
      })
      .strict(),
    ({ kind, id, choice }) => controller.resolveUnsent(kind, id, choice),
  );
  handle(
    IpcChannel.songsCopy,
    z.object({ songId: uuid, targetWorkspaceId: uuid }).strict(),
    ({ songId, targetWorkspaceId }) =>
      controller.copySong(songId, targetWorkspaceId),
  );
  handle(
    IpcChannel.libraryListSongs,
    z.object({ search: z.string().max(200), isArchived: z.boolean() }).strict(),
    ({ search, isArchived }) => controller.listSongs(search, isArchived),
  );
  handle(IpcChannel.libraryGetSong, uuid, (songId) =>
    controller.getSong(songId),
  );
  handle(IpcChannel.songsCreate, songInputSchema, (input) =>
    controller.createSong(input),
  );
  handle(
    IpcChannel.songsUpdate,
    z.object({ songId: uuid, input: songInputSchema }).strict(),
    ({ songId, input }) => controller.updateSong(songId, input),
  );
  handle(IpcChannel.displaysList, noPayload, () => controller.listDisplays());
  handle(IpcChannel.displaysChoose, z.number().int().nullable(), (displayId) =>
    controller.chooseDisplay(displayId),
  );
  handle(IpcChannel.bibleListTranslations, noPayload, () =>
    controller.listBibleTranslations(),
  );
  handle(IpcChannel.bibleListBooks, uuid, (translationId) =>
    controller.listBibleBooks(translationId),
  );
  handle(
    IpcChannel.bibleGetChapter,
    z
      .object({ translationId: uuid, bookCode, chapter: chapterNumber })
      .strict(),
    ({ translationId, bookCode: code, chapter }) =>
      controller.getBibleChapter(translationId, code, chapter),
  );
  handle(
    IpcChannel.bibleSearch,
    z.object({ translationId: uuid, search: z.string().max(200) }).strict(),
    ({ translationId, search }) =>
      controller.searchBible(translationId, search),
  );
  handle(IpcChannel.bibleGetLastPlace, noPayload, () =>
    controller.getLastBiblePlace(),
  );
  handle(
    IpcChannel.bibleSetLastPlace,
    z
      .object({
        translationId: uuid,
        bookCode,
        chapter: chapterNumber,
        verses: z.array(verseNumber).max(200),
      })
      .strict(),
    (place) => controller.setLastBiblePlace(place),
  );
  handle(IpcChannel.bibleChooseImportFolder, noPayload, () =>
    controller.chooseBibleImportFolder(),
  );
  handle(IpcChannel.bibleImport, bibleTranslationInputSchema, (input) =>
    controller.importBible(input),
  );
  handle(IpcChannel.bibleListServerTranslations, noPayload, () =>
    controller.listServerBibleTranslations(),
  );
  handle(IpcChannel.stylesList, noPayload, () => controller.listStyles());
  handle(IpcChannel.stylesCreate, styleInputSchema, (input) =>
    controller.createStyle(input),
  );
  handle(
    IpcChannel.stylesUpdate,
    z.object({ styleId: uuid, input: styleInputSchema }).strict(),
    ({ styleId, input }) => controller.updateStyle(styleId, input),
  );
  handle(IpcChannel.stylesDelete, uuid, (styleId) =>
    controller.deleteStyle(styleId),
  );
  handle(IpcChannel.mediaList, noPayload, () => controller.listMedia());
  handle(IpcChannel.mediaPick, noPayload, () => controller.pickMedia());
  handle(IpcChannel.mediaPickImage, noPayload, () => controller.pickImage());
  handle(
    IpcChannel.mediaUploadImage,
    z.object({ token: uuid, name: mediaName }).strict(),
    ({ token, name }) => controller.uploadImage(token, name),
  );
  handle(
    IpcChannel.mediaUpload,
    z
      .object({
        token: uuid,
        name: mediaName,
        width: wholeNumberIn(mediaLimits.width),
        height: wholeNumberIn(mediaLimits.height),
        durationMs: wholeNumberIn(mediaLimits.durationMs),
      })
      .strict(),
    (input) => controller.uploadMedia(input),
  );
  handle(IpcChannel.mediaDelete, uuid, (mediaId) =>
    controller.deleteMedia(mediaId),
  );
  // A normalised copy of a picked video, written by the operator window in
  // positioned chunks (renderer/video-normalize): at most 1 GB in all.
  handle(IpcChannel.mediaBeginNormalized, noPayload, () =>
    controller.beginNormalizedVideo(),
  );
  handle(
    IpcChannel.mediaWriteNormalized,
    z
      .object({
        outputToken: uuid,
        position: z
          .number()
          .int()
          .min(0)
          .max(1024 * 1024 * 1024),
        data: z
          .instanceof(Uint8Array)
          .refine((bytes) => bytes.byteLength <= 64 * 1024 * 1024),
      })
      .strict(),
    ({ outputToken, position, data }) =>
      controller.writeNormalizedVideo(outputToken, position, data),
  );
  handle(
    IpcChannel.mediaFinishNormalized,
    z
      .object({
        outputToken: uuid,
        sourceFileName: z.string().min(1).max(255),
        contentType: z.enum(['video/mp4', 'video/webm']),
      })
      .strict(),
    ({ outputToken, sourceFileName, contentType }) =>
      controller.finishNormalizedVideo(
        outputToken,
        sourceFileName,
        contentType,
      ),
  );
  handle(IpcChannel.mediaDiscardNormalized, uuid, (outputToken) =>
    controller.discardNormalizedVideo(outputToken),
  );
  // A still frame of at most 256 KB: a small WebP the operator window drew.
  handle(
    IpcChannel.mediaSavePoster,
    z
      .object({
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        webp: z
          .instanceof(Uint8Array)
          .refine(
            (bytes) =>
              bytes.byteLength > 12 &&
              bytes.byteLength <= 256 * 1024 &&
              Buffer.from(bytes.subarray(8, 12)).toString('latin1') === 'WEBP',
            'Not a small WebP image',
          ),
      })
      .strict(),
    ({ sha256, webp }) => controller.saveMediaPoster(sha256, webp),
  );
  handle(IpcChannel.backgroundsList, noPayload, () =>
    controller.listBackgrounds(),
  );
  handle(IpcChannel.backgroundsCreate, backgroundInputSchema, (input) =>
    controller.createBackground(input),
  );
  handle(
    IpcChannel.backgroundsUpdate,
    z.object({ backgroundId: uuid, input: backgroundInputSchema }).strict(),
    ({ backgroundId, input }) =>
      controller.updateBackground(backgroundId, input),
  );
  handle(IpcChannel.backgroundsDelete, uuid, (backgroundId) =>
    controller.deleteBackground(backgroundId),
  );
  handle(IpcChannel.playlistsList, noPayload, () => controller.listPlaylists());
  handle(IpcChannel.playlistsGet, uuid, (playlistId) =>
    controller.getPlaylist(playlistId),
  );
  handle(IpcChannel.playlistsCreate, playlistInputSchema, (input) =>
    controller.createPlaylist(input),
  );
  handle(
    IpcChannel.playlistsUpdate,
    z.object({ playlistId: uuid, input: playlistInputSchema }).strict(),
    ({ playlistId, input }) => controller.updatePlaylist(playlistId, input),
  );
  handle(IpcChannel.playlistsDelete, uuid, (playlistId) =>
    controller.deletePlaylist(playlistId),
  );
  handle(
    IpcChannel.liveStartPlaylist,
    z
      .object({
        playlistId: uuid,
        entryIndex: z.number().int().min(0).max(99),
        slideIndex: z.number().int().min(0).max(100_000),
      })
      .strict(),
    ({ playlistId, entryIndex, slideIndex }) =>
      controller.startPlaylist(playlistId, entryIndex, slideIndex),
  );
  handle(
    IpcChannel.liveStartPassage,
    z
      .object({
        translationId: uuid,
        bookCode,
        chapter: chapterNumber,
        verses: z.array(verseNumber).min(1).max(200),
      })
      .strict(),
    (passage) => controller.startPassage(passage),
  );
  handle(
    IpcChannel.liveStart,
    z
      .object({
        songId: uuid,
        arrangementId: uuid.nullable(),
        slideIndex: z.number().int().min(0).max(100_000),
      })
      .strict(),
    ({ songId, arrangementId, slideIndex }) =>
      controller.startLive(songId, arrangementId, slideIndex),
  );
  handle(IpcChannel.liveNext, noPayload, () => controller.next());
  handle(IpcChannel.livePrevious, noPayload, () => controller.previous());
  handle(IpcChannel.liveGoTo, z.number().int().min(0).max(100_000), (index) =>
    controller.goTo(index),
  );
  handle(IpcChannel.liveToggleBlackout, noPayload, () =>
    controller.toggleBlackout(),
  );
  handle(IpcChannel.liveToggleTextHidden, noPayload, () =>
    controller.toggleTextHidden(),
  );
  handle(IpcChannel.liveSetBackground, uuid.nullable(), (backgroundId) =>
    controller.setLiveBackground(backgroundId),
  );
  handle(IpcChannel.liveStop, noPayload, () => controller.stopLive());
  handle(
    IpcChannel.liveGetState,
    noPayload,
    () => controller.liveState(),
    (senderId) =>
      isOperator(senderId) || controller.isProjectorContents(senderId),
  );

  app.on('second-instance', () => {
    if (operatorWindow) {
      if (operatorWindow.isMinimized()) {
        operatorWindow.restore();
      }
      operatorWindow.focus();
    }
  });

  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      applicationMenuTemplate({
        isMac: process.platform === 'darwin',
        isDevelopment: !app.isPackaged,
      }),
    ),
  );
  operatorWindow = createOperatorWindow(() => isShutDown);
}

/** Asked without blocking this process: the projector carries on meanwhile. */
async function mayLoseChanges(): Promise<boolean> {
  if (!hasUnsavedChanges || !operatorWindow) return true;
  const { response } = await dialog.showMessageBox(operatorWindow, {
    type: 'warning',
    message: 'Quit without saving?',
    detail: 'Your unsaved changes will be lost.',
    buttons: ['Keep editing', 'Quit without saving'],
    defaultId: 0,
    cancelId: 0,
  });
  return response === 1;
}

function createOperatorWindow(isShutDown: () => boolean): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: 'Pakita',
    icon: windowIcon,
    // The interface's darkest surface (--bg in the renderer's style.css), so
    // the window never flashes white before the page paints.
    backgroundColor: '#0b0a18',
    show: false,
    webPreferences: createSecureWebPreferences(
      join(__dirname, '../preload/index.js'),
    ),
  });
  window.once('ready-to-show', () => window.show());
  // The page crashed (out of memory, a graphics fault): load it again, so the
  // operator can carry on. The presentation lives here and in the projector
  // window, untouched. A page that keeps crashing is not reloaded forever.
  const reloads = new RepeatLimit(3, 60_000);
  window.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || window.isDestroyed()) return;
    // They went with the page.
    hasUnsavedChanges = false;
    console.error(`The operator window stopped: ${details.reason}`);
    if (reloads.isAllowed(Date.now())) {
      window.webContents.reload();
      return;
    }
    dialog.showErrorBox(
      'Pakita’s window keeps stopping',
      'What is on the projector is not affected. When the service allows, quit Pakita and open it again.',
    );
  });
  // The operator window is the app: closing it quits, presentation and all,
  // so it closes only once quitting has been through `before-quit`.
  window.on('close', (event) => {
    if (isShutDown()) return;
    event.preventDefault();
    app.quit();
  });
  window.on('closed', () => {
    operatorWindow = null;
    app.quit();
  });
  void window.loadURL(pageUrl('index'));
  return window;
}

app.on('window-all-closed', () => {
  app.quit();
});

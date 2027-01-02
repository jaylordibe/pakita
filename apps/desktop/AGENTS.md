# AGENTS.md — apps/desktop

Rules for Pakita's desktop app: Electron (main process), a sandboxed preload,
and a Vue 3 renderer, built with electron-vite and packaged with
electron-builder. Workspace rules are in the root [`AGENTS.md`](../../AGENTS.md).

## Canonical commands

Run from `apps/desktop` (or `pnpm --filter @pakita/desktop <script>` from the
root).

| Purpose             | Command              | Notes                                                                                                                                                 |
| ------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Run in development  | `pnpm dev`           | Renderer from the Vite dev server, with hot reload; a main-process or preload change rebuilds and restarts the app                                    |
| Build               | `pnpm build`         | Writes `out/`                                                                                                                                         |
| Type check          | `pnpm typecheck`     | Main + preload, renderer (`vue-tsc`), and the e2e tests                                                                                               |
| Lint / format check | `pnpm lint`          | Evidence is `lint`, never `lint:fix`; Prettier runs inside it                                                                                         |
| Unit tests          | `pnpm test`          | Pure code only (vitest)                                                                                                                               |
| App tests           | `pnpm test:e2e`      | Builds into `out-e2e/` (never `out/`, which a running `pnpm dev` loads from), then drives the real app with Playwright against a real API (see below) |
| API types           | `pnpm generate:api`  | Regenerates `src/shared/api/openapi.ts`, `enums.ts` and `constraints.ts` from `apps/api/openapi.json`; CI fails when stale                            |
| Package (unpacked)  | `pnpm package:dir`   | Proves packaging; publishes nothing, never signs                                                                                                      |
| Packaged smoke test | `pnpm smoke:package` | Launches the package from `package:dir` and waits for its database and its sign-in screen                                                             |

Every change: `pnpm typecheck` + `pnpm lint` + `pnpm test` + `pnpm test:e2e`.

`pnpm test:e2e` starts the built API (`apps/api/dist`) against a throwaway
database on the API's **test** stack: run `pnpm --filter @pakita/api
stack:up` (or its `pretest:e2e`) and `pnpm --filter @pakita/api build` first
(`test/e2e/support/test-api.ts`).

## Layout

```
src/
  main/        Electron main process: windows, security, IPC, database client
    bible/     USFM parsing and the translation import
    database/  better-sqlite3 in a worker thread, migrations
    presentation/  live session, projector window, playlist decks
    sync/      workspace content and Bible synchronisation, and the upload
               of what was saved here
  preload/     the ONLY bridge to the renderer (window.pakita)
  renderer/    Vue app; a browser page with no Node or Electron access
  shared/      the IPC contract, slides, and the generated API types —
               imported by main, preload and renderer alike
test/e2e/      Playwright tests against the built app
test/fixtures/ shared test data (a tiny USFM translation)
```

## Security rules

- **Every window gets `createSecureWebPreferences()`** (`src/main/security-policy.ts`):
  context isolation, sandbox, no Node integration. Never pass web
  preferences by hand.
- **The renderer has no Node, Electron or network access.** It reaches the
  app only through `window.pakita`, the functions listed in
  `src/shared/ipc-contract.ts`. ESLint refuses `electron`, `node:*` and
  main-process imports in `src/renderer`. Its CSP allows only the app's own
  origin.
- **Every IPC handler goes through `registerIpcHandler`** with a zod schema.
  It rejects a sender that is not the app origin, a sender that is not the
  top-level frame, and a payload its schema does not accept. Never call
  `ipcMain.handle` directly, and never expose `ipcRenderer` or a generic
  `invoke` from the preload.
- **The packaged renderer is served from `app://pakita`**, confined to the
  renderer folder (`resolveRendererFile`). Navigation, new windows,
  `<webview>` and browser permissions are refused app-wide (`security.ts`).
- **No `v-html`** (ESLint error). Lyrics and Bible text are untrusted input
  and are rendered as text only (the projector uses `textContent`).
- **Credentials stay in the main process.** Tokens are never sent to a
  renderer. The refresh token is stored only through the system keychain
  (`safeStorage`); where none exists (Linux `basic_text`) it is not stored.
  Each account's sign-in device token (`sign-in-devices.json`, kept across
  sign-out) is not secret on its own: it only stops strangers' failed guesses
  locking this laptop out (the API's `SignInDeviceTokenService`).
- **No window loads remote content.** Every window navigates only within the
  app's own origins (`installWebContentsGuards`); the church server is reached
  from the main process alone.
- **The clipboard is reached through the main process only**: the renderer
  has no browser permissions. `app:copy-text` writes it (length-capped; a
  one-time password or invitation code is copied through it), and
  `app:read-clipboard` reads its text (capped at `MAX_PASTE_LENGTH`) and its
  HTML copy (dropped above `MAX_PASTE_HTML_LENGTH`), and is called only when
  the operator presses "Paste song" or "Paste from clipboard"; a keyboard paste
  into the lyrics box reads the same two copies from the paste event. The
  HTML is parsed into an inert document only to find stanza breaks
  (`clipboard-lyrics.ts`), never rendered. Nothing watches the clipboard.
- **Pasted lyrics are read on the laptop, never changed**
  (`src/shared/lyrics-import.ts`): the importer only decides where sections
  start and where slides break (a blank line, as `splitIntoSlides` reads
  it). Lines it does not import are listed for the operator, never dropped
  silently. Nothing is saved until the operator saves in the song editor.
- **Backgrounds never reach a window by path.** Local videos and images are
  served as `pakita-media://` (`src/main/media/media-protocol.ts`, real `206`
  ranges): `files/<sha256>.<mp4|webm|jpg|png|webp>` from the account's media
  folder,
  or `picked/<token>` for a file the operator chose in the system dialog
  (`PickedFiles`); nothing else resolves, and CORS answers the app's own
  origins only. A download is kept only once its size and SHA-256 match
  (`MediaFolder`), and never runs during a presentation. A picked video
  outside `src/shared/video-spec.ts` (over 1080p or 60 fps, too high a
  bitrate, not H.264/VP9, or a .mov) is converted on the laptop in a worker
  (`video-normalize.worker.ts`, WebCodecs via Mediabunny) before upload;
  the server never decodes video. Uploads go straight to storage with the
  signed URL through Node's HTTP client (`put-file.ts`: Electron's `net`
  refuses the signed `Content-Length`). Images upload through `POST /files`
  (`background_image`), which re-encodes them; laptops then download the
  stored image like a video.
- **A password an administrator chose is replaced before anything else.**
  Accounts are created (and lost passwords reset) by an administrator in the
  app, with a one-time password Pakita generates
  (`generateTemporaryPassword`) and shows once. While
  `isPasswordChangeRequired`, the app shows only the change-password screen
  and does not synchronise.
- **The server address must be HTTPS**, except for a server on this computer
  (`parseServerAddress`).
- **Electron Fuses** are set at packaging (`electron-builder.yml`); do not
  turn one back on without a security review.

## Contract rules

- **The API's types are generated, never written by hand**
  (`src/shared/api/openapi.ts`, from `apps/api/openapi.json`). The main
  process validates every server response with the zod schemas in
  `src/main/api/api-schemas.ts`, each typed against those generated types,
  so an API change this app does not follow fails `pnpm typecheck`.
- **A list of allowed values the API publishes is generated, never copied**
  (`src/shared/api/enums.ts`, e.g. the USFM book codes an import may send).
- **A field's limits are generated, never copied**
  (`src/shared/api/constraints.ts`: the lengths, patterns and ranges the API
  publishes, e.g. the longest verse it accepts).
- **Compatibility:** `REQUIRED_API_LEVEL` (`src/main/compatibility.ts`)
  against the server's `apiLevel`, and this app's version against the
  server's `minimumDesktopVersion`; the operator is told which side to update.
- **This app's version is `APP_VERSION`** (`src/main/app-version.ts`,
  compiled in from `package.json`), never `app.getVersion()`: an unpackaged
  run (`pnpm dev`, the end-to-end tests) reports Electron's own version, which
  the server's minimum desktop version would then refuse or wave through.

## Reliability rules

- **Nothing leaves an editor with unsaved work without asking.** Every content
  editor (songs, pasted lyrics, playlists, styles, backgrounds) registers
  itself (`src/renderer/src/unsaved-changes.ts`), and every way out
  (another item, another tab, Sign out, Change church, closing the window,
  Quit) goes through that one guard. A new editor or exit uses it too.
- **Presentation never waits on the network.** A presentation's slides are
  copied from the local database once, when it starts
  (`LiveSession`), and held in main-process memory; synchronisation writes
  only the database, so it can never change what is on screen. The operator
  sees new content by starting the song again, with one exception: an edit
  they save on this laptop to a song being presented corrects it on screen at
  once, at the same slide (`LiveSession.showEdit`). Each slide's look (its
  song's style or the default for songs, or the default for the Bible, with
  its own style over it: `styleOfSong` in `src/shared/theme-look.ts`) is
  resolved at the same moment and held with the slides. The background is a
  layer of its own, chosen only by the operator in the live tiles (read from
  the laptop's copy, black until chosen, kept through Stop until changed or
  the app closes, saved nowhere). A playlist
  is presented as one deck of every entry the laptop holds
  (`playlist-deck.ts`), and each entry shows whether it is ready before the
  service.
- **A style or background never loads anything remote.** Fonts are bundled
  (`src/renderer/src/fonts.css`), colours and gradients are drawn in CSS, and
  images and videos come from the laptop's own copy (`src/shared/theme-look.ts`,
  the one definition the projector and the previews share). A new font must carry a licence compatible with AGPLv3
  (the bundled ones are SIL OFL 1.1), and its licence file is added to
  `extraResources` in `electron-builder.yml`.
- **A laptop that holds an account opens its content without the network or
  the keychain** (`AppController.initialize`): the database opens from files;
  the session (whose refresh token lives in the keychain) follows in the
  background.
- **Saving never waits on the network.** Songs, playlists, backgrounds and
  styles save on the laptop first, online or not, by one path
  (`src/main/sync/local-content.ts`): the change goes into `unsent_changes`,
  laid over the synchronised copy whenever content is read
  (`unsent-store.ts`), and the next synchronisation uploads it
  (`change-uploader.ts`), a style before the songs that name it. A
  synchronisation writes only the server's copy, so
  it can never erase an unsent change.
- **A song or playlist changed in two places is never overwritten silently.**
  An upload names the version it was made from; where the server holds a newer
  one, or deleted it, the change stays on the laptop until the operator
  chooses. Styles and backgrounds have no such question: the last upload wins.
  A change the server refuses is kept, with its reason.
- **A create carries the id the laptop chose**, so one whose answer was lost
  is sent again without making a second copy.
- **Unsent changes are lost only on the operator's word**: signing out
  uploads them first and asks when it cannot, or when it cannot tell; someone
  else signing in is asked before they are removed.
- **A Bible translation is stored whole or not at all.** Bible sync
  (`src/main/sync/bible-sync.ts`) downloads a published translation only when
  the laptop lacks its content hash, verifies the hash before writing, and
  replaces it in one transaction; a translation the server stops listing is
  removed. Presenting a passage reads only the local copy.
- **A Bible import is parsed on the administrator's laptop**
  (`src/main/bible/`): USFM files from a chosen folder, sent chapter by
  chapter to a draft that is published at the end. A failure before
  publishing deletes the draft (or the next import of that code does); the
  server never parses an uploaded file. Bible downloads wait while a
  presentation is live.
- **The projector never falls back onto the operator's screen.** A chosen
  display that disappears hides the output until it returns
  (`placeProjector`).
- **better-sqlite3 runs only in the database worker thread**
  (`src/main/database/database-worker.ts`), never on the main thread: its
  calls are synchronous, and a long write there would freeze the operator's
  controls.
- **A crashed database worker is reopened**, at most once a minute
  (`src/main/open-account.ts`); a presentation continues meanwhile from
  memory. **"Re-download all"** (`rebuildLocalCopy`) is the operator's repair:
  a full resynchronisation that keeps the current copy until it completes.
- **Migrations are append-only** (`src/main/database/migrations.ts`): laptops
  have already run every migration that shipped. A database written by a
  newer app version is refused, not modified.

## Interface design

- **The operator interface follows [`DESIGN.md`](DESIGN.md)** ("The Booth by
  Stage Light": dark, indigo-tinted, brand colour only on the selection, the
  primary action and the on-air state). Its tokens and shared controls live
  once, in `src/renderer/src/style.css`; components keep only what is
  particular to them. Icons are drawn with `AppIcon`, never Unicode glyphs.
- **User-facing copy is US English** ("color", "center", "license",
  "sync"), in the interface, its messages and DESIGN.md.
- **A layout change is looked at, not only tested**: every mode at 1024,
  1286 and 1440 wide, idle and live (the live column is on screen then), with
  nothing running past its area and nothing cut without an ellipsis.
  Screenshots come from a temporary Playwright spec, deleted afterwards.
- **DESIGN.md's colours and radii are checked against `style.css`**
  (`scripts/design-tokens.spec.ts`, part of `pnpm test`). Change the CSS
  first, then DESIGN.md. `.impeccable/design.json` is generated from both by
  `/impeccable document`; regenerate it rather than editing it.

## Testing notes

- better-sqlite3 ships Node-API binaries, which load under plain Node and
  Electron alike (so packaging rebuilds nothing: `npmRebuild: false`), and
  database code is unit-tested in vitest against a real in-memory SQLite.
  Code that needs Electron itself is tested in `test/e2e`.
- An unpackaged run (`pnpm dev`, the app tests) is named "Pakita
  (development)", with its own keychain item and data folder, so it never
  shares an installed Pakita's sign-in or database.
  `PAKITA_TEST_USER_DATA_DIRECTORY` points it at a throwaway profile instead.
  The tests' launcher (`test/e2e/support/launch.ts`, the only way a test
  starts the app) also sets `PAKITA_TEST_OFF_SCREEN`: the windows stay
  see-through, click-through and unfocused, never go full screen, and the app
  keeps out of the Dock (`off-screen-for-tests.ts`), so a run never takes over
  the screen of the person running it or receives their typing.
  A packaged build ignores all of these.

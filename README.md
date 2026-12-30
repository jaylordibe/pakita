# Pakita

![Pakita — worship presentation made simple](.github/assets/pakita-hero.jpg)

**Simply present.**

Pakita is a free, open-source worship presentation app for churches: song
lyrics (typed, or pasted from a lyrics site), Bible passages, service
playlists, and slides styled however a church likes, with a color, gradient,
image or looping video chosen live behind the words, presented from a laptop to a projector.

Content is managed on the church's own server and synchronised to each
laptop, background videos and images included, so a service can be
presented with no internet connection. Songs, playlists, backgrounds and styles
can be edited with none too: they save on the laptop and upload by themselves.

## Repository

| Path | What it is |
|---|---|
| `apps/api` | The church's server: NestJS, Prisma and PostgreSQL |
| `apps/desktop` | The presenter app: Electron and Vue |
| `deploy` | A church's server: Docker Compose and its scripts |

## Run a server

A church runs its own Pakita server with Docker Compose: see
[`deploy/README.md`](deploy/README.md), or
[`deploy/shared-server.md`](deploy/shared-server.md) on a machine whose
existing reverse proxy (nginx) already serves other sites. Uploaded videos
and images stay on the server, or in a Google Cloud Storage bucket.

Desktop installers for macOS (Apple Silicon and Intel), Windows (x64) and
Linux (x64: the .deb where it installs, else the AppImage) are on the
[releases page](https://github.com/jaylordibe/pakita/releases). They are not
code-signed yet, so each OS warns on first launch: see
[first launch on each OS](deploy/README.md#desktop-installers).

## Develop locally

**You need:** Node 24 (see `.nvmrc`), pnpm through Corepack
(`corepack enable pnpm`), and Docker with Compose for the API's database,
Redis and object storage.

```bash
pnpm install

# API environment: the defaults match the local stack; only JWT_SECRET
# must be set. Run once: apps/api/.env is git-ignored and stays yours.
# Uploading background videos and images also needs object storage: follow
# the `s3` block in apps/api/.env.example (the dev stack's RustFS, a bucket,
# and STORAGE_S3_REGION). With the default stub storage, uploads are refused.
cp apps/api/.env.example apps/api/.env
sed -i.bak "s|^JWT_SECRET=.*|JWT_SECRET=\"$(openssl rand -hex 48)\"|" apps/api/.env && rm apps/api/.env.bak

# API — starts the local Postgres, Redis and storage, then the API.
pnpm --filter @pakita/api stack:up
pnpm --filter @pakita/api prisma:deploy   # the database schema
pnpm --filter @pakita/api prisma:seed     # roles, plus a sign-in admin and user
pnpm --filter @pakita/api start:dev

# Desktop — the Electron app with hot reload.
pnpm --filter @pakita/desktop dev
```

Pakita's local ports are chosen to stay clear of other projects on the same
machine: it avoids the usual 3000, 5173, 5432–5434, 6379–6380 and 9000.

| What | Port |
|---|---|
| API (`PORT`) | 3450 |
| Desktop dev renderer (`pnpm --filter @pakita/desktop dev`) | 3451 |
| Dev stack: Postgres / Redis / S3 (`apps/api/.env`) | 5450 / 6450 / 9450 |
| Test stack: Postgres / Redis / S3 (`apps/api/.env.test`) | 5451 / 6451 / 9451 |

### Try the whole app

With the API running, fill your local server with a sample church:

```bash
pnpm --filter @pakita/api seed:sample
```

It adds **Grace Community Church** with five public-domain hymns (two with
a short arrangement), its styles for songs and the Bible, a few World
English Bible passages and a **Sunday Service** playlist for the coming
Sunday. Running it again changes nothing. It is for development only: it
refuses `NODE_ENV=production`, and a church server never runs it.

In the desktop app, connect to **`http://localhost:3450`** (the API's
`PORT`; plain `http` is accepted only for a server on this computer).

Pakita has two levels of account. **Church accounts** are a church's own
people: each is a member of a church with one church role, and sees only
that church. These are the sample church's, all with the password
**`grace-church-1`**:

| Church role | Email | What they can do in the church |
|---|---|---|
| Owner | `owner@gracechurch.example.com` | Everything, including deleting the church and handing it over |
| Admin | `admin@gracechurch.example.com` | Everything else: the library, the members and their roles |
| Manager | `manager@gracechurch.example.com` | The library (songs, styles, playlists); can add members but not change roles |
| Staff | `staff@gracechurch.example.com` | Presents the library; changes nothing (the usual volunteer) |

**Platform accounts** run the server itself and belong to no church.
`prisma:seed` creates them from the `SEED_*` values in `apps/api/.env`
(below are the defaults in `apps/api/.env.example`; each password is the
matching `SEED_*_PASSWORD` there):

| Platform role | Email | What it is for |
|---|---|---|
| Platform admin | `admin@example.com` | Server staff, on the Server screen: creates accounts, creates churches and names their owners, imports and publishes Bibles for every church |
| Platform engineer | `engineer@example.com` | Server staff: diagnostics and background jobs, in the API |
| Platform technical support | `tech-support@example.com` | Server staff: incident investigation and retries, in the API |
| Platform app support | `app-support@example.com` | Server staff: account status and signing accounts out, in the API |
| None | `user@example.com` | An account with no church yet: join one with an invitation code |

Platform accounts never join a church; someone who is both uses two accounts.
In the desktop app they land on the **Server** screen instead of a church.

To try a service, sign in as the **staff** or **manager** account.

Then walk through a Sunday as the media team would:

1. Sign in. Each sample account belongs to one church, so **Grace Community
   Church** opens straight away and the laptop downloads the library. (Someone
   in several churches chooses one; **Change church** switches later.)
2. **Songs**: open *Amazing Grace*, switch the arrangement to *Short*, and
   press **Go live**. Move with the arrow keys or Space; press **B** for
   blackout. A second display shows the projector; with one screen it opens
   in a window.
3. **Bible**: search `so loved`, open John 3:16, shift-click verse 17, and
   go live with the reference shown beneath.
4. **Playlists**: open *Sunday Service*, check every entry is ready on this
   laptop, and **Present playlist** to run the whole service as one deck.
5. **Styles** (manager and above): change how song slides look (font, size,
   color, alignment, the text's box) and watch the preview.
   In **Backgrounds**, add a color, a gradient, an image or a video
   (uploading needs object storage, above). A video larger than 1080p, or a
   `.mov`, is converted on the laptop before it is uploaded. In a song, any
   slide can have its own style.
6. While presenting, choose a background from the live column: the slide
   stays put, and the background stays through **Stop** until you change it.
7. Stop the API and present again: everything still works offline.

Managers and above also add songs and build playlists; staff see the same
library but cannot change it. The owner and admins also bring people in:
they invite existing accounts, or create accounts that arrive already in the
church. Importing a full Bible from USFM files (eBible.org downloads work) is
the platform admin's job, on the Server screen.

Build, lint or unit-test every app from the repository root with
`pnpm build`, `pnpm lint` and `pnpm test`. The other commands, and which of
them each change must pass, are listed in each app's `AGENTS.md`:
[`apps/api/AGENTS.md`](apps/api/AGENTS.md) and
[`apps/desktop/AGENTS.md`](apps/desktop/AGENTS.md).

## Security

To report a vulnerability, see [SECURITY.md](SECURITY.md); please don't
open a public issue.

## Licence

Pakita is licensed under the [GNU Affero General Public License v3.0 or
later](LICENSE). See [`NOTICE`](NOTICE) for third-party notices.

# Running a Pakita server

This folder runs a church's Pakita server on one machine with Docker
Compose. The server holds the church's songs, Bible translations, styles and
playlists; each laptop with the Pakita desktop app keeps its own copy and
presents without the internet.

What runs: Caddy (HTTPS), the Pakita API and its background worker,
PostgreSQL, Redis and S3-compatible file storage (RustFS). Only Caddy is
reachable from outside the machine; it forwards the storage bucket's path too,
so laptops upload and download background videos straight from storage with
links the API signed. The full runtime contract the containers
follow is in [`apps/api/docs/deployment/README.md`](../apps/api/docs/deployment/README.md).

## What you need

- **A Linux server** with Docker Engine and the Docker Compose plugin
  (`docker compose`), 2 GB of memory or more, and `openssl`.
- **A domain name** (for example `pakita.yourchurch.org`) whose DNS points at
  the server, with ports **80 and 443** open to the internet. Caddy obtains
  and renews the HTTPS certificate on its own.

No outside account is needed: Pakita sends no email or text and uses no
third-party service. Everything runs on this machine.

## Install

Another reverse proxy on this machine already holds ports 80 and 443?
Follow [`shared-server.md`](shared-server.md) instead.

1. Clone the release you will run (the tag matching `PAKITA_VERSION`) on
   the server. The clone only provides these scripts and settings, so they
   always match the server they manage; the server itself comes from the
   release's images.

   ```sh
   git clone --depth 1 --branch v0.7.0 https://github.com/jaylordibe/pakita.git
   cd pakita/deploy
   ```

2. Run `./install.sh`. The first run creates `.env` from `.env.example`,
   generates the database, Redis, storage and sign-in secrets, and lists what
   is still missing.
3. Fill in `.env` (`PAKITA_VERSION` and `PAKITA_DOMAIN`), then run
   `./install.sh` again. It checks every value, downloads the release and
   starts the server.
4. Run `./create-admin.sh` to create the first administrator. It asks for an
   email and a password and stores neither anywhere else. The administrator
   runs the server and never belongs to a church, so use an email that is not
   someone's church account.
5. On a laptop, install the Pakita desktop app, connect to
   `https://your-domain` and sign in as the administrator. On the Server
   screen, create an account for your church's owner under **People**, then
   create the church under **Churches**, naming that owner.

## Files in Google Cloud Storage

On a Google Compute Engine VM, uploaded files can live in a Cloud Storage
bucket instead of on this machine. The server holds no key file: it uses the
VM's attached service account. That account needs three things, once, set
either with `gcloud` or in the Google Cloud console.

Its address (`<vm-sa>@<project>.iam.gserviceaccount.com`) is on the VM's
page: **Compute Engine → VM instances → your VM → API and identity
management → Service account**.

**1. Read, write and delete the bucket's objects.**

```bash
gcloud storage buckets add-iam-policy-binding gs://<bucket> \
  --member="serviceAccount:<vm-sa>@<project>.iam.gserviceaccount.com" \
  --role=roles/storage.objectAdmin
```

Console: **Cloud Storage → Buckets → your bucket → Permissions → Grant
access**. New principals: the service account's address. Role: **Storage
Object Admin**. Save.

**2. Sign upload and download links as itself.** Google signs them through
the IAM Credentials API, so the account may sign as itself and nothing else.

```bash
gcloud services enable iamcredentials.googleapis.com --project=<project-id>
gcloud iam service-accounts add-iam-policy-binding \
  <vm-sa>@<project>.iam.gserviceaccount.com \
  --member="serviceAccount:<vm-sa>@<project>.iam.gserviceaccount.com" \
  --role=roles/iam.serviceAccountTokenCreator
```

Console:

- **APIs & Services → Library**, search **IAM Service Account Credentials
  API**, **Enable**.
- **IAM & Admin → Service Accounts → the VM's service account → Principals
  with access → Grant access**. New principals: the same service account's
  address. Role: **Service Account Token Creator**. Save. Grant it here, on
  the account, not on the project's IAM page: there it would let the account
  sign as every service account in the project.

**3. Reach the IAM API from the VM.** The VM's token reaches it only with the
`cloud-platform` access scope. A VM created with "Allow default access" lacks
it, and every upload then fails with "insufficient authentication scopes",
even with the roles above. Check on the VM:

```bash
curl -s -H "Metadata-Flavor: Google" \
  http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/scopes
```

If `https://www.googleapis.com/auth/cloud-platform` is missing, change it
(Google's recommendation: the roles above, not the scope, limit what the
account may do). The VM must be stopped, which pauses everything it serves:

```bash
gcloud compute instances stop <vm> --zone=<zone>
gcloud compute instances set-service-account <vm> --zone=<zone> \
  --service-account=<vm-sa>@<project>.iam.gserviceaccount.com \
  --scopes=cloud-platform
gcloud compute instances start <vm> --zone=<zone>
```

Console: **Compute Engine → VM instances → your VM → Stop**, then **Edit →
Security and access → Access scopes → Allow full access to all Cloud APIs**.
Save, then **Start**.

Then set `PAKITA_STORAGE=gcs` and `PAKITA_GCS_BUCKET=<bucket>` in `.env`
and run `install.sh` (or `update.sh`). `backup.sh` then backs up the
database only: protect the bucket with its own soft delete or versioning.

## People and passwords

There is no sign-up. Accounts are created in the desktop app with a one-time
password, which the person must replace with their own the first time they
sign in: by the server's administrator (Server screen, **People**), or by a
church's owner or administrators for that church's own people (the church's
**People** tab), who then arrive already in it. Someone who already has an
account joins a church with an invitation code its owner or administrators
create and pass on; only that person's account can use it. Someone who forgets
their password asks the server's administrator, who sets a new one-time
password the same way; that also signs them out everywhere.

The server's administrator and other staff accounts never belong to a church.
A staff member who also serves in a church uses a second, ordinary account.
When a church's owner leaves or loses their account, the server's
administrator names a new owner (Server screen, **Churches**).

If the administrator cannot sign in themselves, reset their password on the
server:

```sh
./reset-password.sh
```

It asks for the account's email and a new password, stores neither anywhere
else, and signs that account out everywhere. The administrator chose this
password, so they are not asked to change it again.

Keep a copy of `.env` somewhere safe: it holds the server's secrets, and it is
not part of the backups.

## Update

```sh
./update.sh 0.7.0
```

A release is its images and the files in this folder (`compose.yaml`, the
`Caddyfile`, these scripts), so `update.sh` first checks out the release's tag
and hands over to that release's own `update.sh`. It then downloads the
release, takes a backup, migrates the database and starts the new version. If
the download or the backup fails, the files go back to where they were and
nothing else changes. To go back after an update, restore the backup it took
(see "Back up and restore"): that brings back the version that made it too. A
laptop already updated to a newer desktop app may then say the server is too
old: install the desktop version of the server's release on it.
An older version cannot be put on a database a newer one has migrated.
Change `PAKITA_VERSION` only this way: `install.sh` refuses another version
on an installed server.
Read the release notes first: a release may require newer desktop apps, and
says so. 0.7.0 keeps 0.4.1 desktops working, but a 0.7.0 desktop needs a
0.7.0 server: update the server first, then the laptops.

### Updating to 0.4.1: default styles replace themes

0.4.1 turns each church's default theme into its two default styles
(songs and Bible), writes each slide theme's look into the slide itself, and
removes themes. A playlist that chose its own theme loses it and takes the
default styles. A background is no longer shown automatically: the operator
chooses it live, and every presentation starts on black until they do. See what it will do to each church first, without changing
anything, from this folder (0.4.1 is the release you are updating to):

```sh
PAKITA_VERSION=0.4.1 docker compose pull migrate
PAKITA_VERSION=0.4.1 docker compose run --rm --no-deps migrate pnpm default-styles:dry-run
```

It lists, per church, where its default styles come from, how many slides get
their theme's look, and every playlist that loses its theme. Then update as
above.

A server whose `update.sh` is from 0.3.1 or earlier checks out the tag itself,
once, then updates as above from then on:

```sh
git -C .. fetch --depth 1 origin tag v0.7.0
git -C .. checkout v0.7.0
./update.sh 0.7.0
```

### Updating to 0.5.2: a background owns its image or video

From 0.5.2, an image or video is uploaded for the
background that shows it and is deleted with it. The update deletes every
image and video no background shows: nothing on the laptops can choose them
any more, and they count toward the church's storage. See what it will
delete first, without changing anything, from this folder:

```sh
PAKITA_VERSION=0.5.2 docker compose pull migrate
PAKITA_VERSION=0.5.2 docker compose run --rm --no-deps migrate pnpm background-media:dry-run
```

It lists, per church, each file it deletes and the storage it frees. To keep
one, give it a background before updating.

### Updating to 0.6.1: named styles

0.6.1 turns each church's two default styles into styles called "Songs" and
"Bible", kept as the defaults, so nothing looks different. Going back to an
earlier version afterwards is not possible with `update.sh`, because the
table it reads is gone: restore the backup `update.sh` took instead.

## Back up and restore

```sh
./backup.sh                         # writes backups/<date-time>/
./restore.sh backups/<date-time>    # replaces the current data
```

A backup holds the database and the uploaded files (background videos
included, so it grows with them), with checksums and the Pakita version that
made it. The server keeps working while it is taken. It needs free disk space
for a full copy, and says so if there is too little. Copy the `backups` folder
off the server regularly (to another machine or to cloud storage), delete old
ones, and test a restore now and then.

A restore first checks the backup and that there is room for it, and loads the
old database beside the current one, all while the server keeps working. It
then stops the server, saves the current data as a new backup, replaces the
data and puts back the Pakita version that made the backup. If anything fails
before the data is replaced, the server starts again as it was. Afterwards everyone signs in again (connected AI assistants too),
passwords are as they were when the backup was taken, and every laptop
downloads its church's content again on its next synchronisation (keeping its
current copy until that completes). To move forward again, run
`./update.sh <version>`. If the current data cannot be backed up (a broken
server), add `--no-safety-copy`.

### Onto a new machine

1. Point the domain at the new machine, and copy the backup's folder and your
   copy of `.env` to it.
2. Clone the newest release, whatever version made the backup (an older
   release may not read it), and install it with that `.env`. The restore then
   puts back the version that made the backup:

   ```sh
   git clone --depth 1 --branch v0.7.0 https://github.com/jaylordibe/pakita.git
   cd pakita/deploy
   cp <your copy> .env     # set its PAKITA_VERSION to 0.7.0
   ./install.sh
   mkdir -p backups && cp -R <the backup's folder> backups/
   ./restore.sh backups/<date-time> --no-safety-copy
   ```

## Desktop installers

Download them from the project's
[releases page](https://github.com/jaylordibe/pakita/releases) only. Each
release lists SHA-256 checksums (`SHA256SUMS`) and carries a build provenance
attestation (`gh attestation verify <installer> --repo jaylordibe/pakita`).
They are not code-signed yet, so the first launch shows a warning:

- **macOS** says "Apple could not verify "Pakita" is free of malware". Click
  **Done** (not Move to Trash), then **System Settings → Privacy & Security**,
  scroll to the message about Pakita and click **Open Anyway**. Or, in
  Terminal: `xattr -dr com.apple.quarantine /Applications/Pakita.app`.
  Pakita then asks for the Mac's login password to use its keychain item,
  where it keeps the sign-in: enter it and choose **Always Allow**. Each new
  version asks once more.
- **Windows** SmartScreen says "Windows protected your PC": choose **More
  info → Run anyway**.

The app never updates itself. When a newer release is out, it shows a banner
whose **Download** opens the release page; install the new version over the
old one, and the laptop keeps its library and sign-in:

- **macOS**: open the `.dmg` and drag Pakita into Applications, choosing
  **Replace**.
- **Windows**: run the new `.exe`.
- **Linux**: `sudo apt install ./Pakita-<version>-linux-amd64.deb`, or replace
  the AppImage file.

A release that needs more than this (signing in again, say) says so in its
notes.

## Troubleshooting

- **The API does not become healthy:** `docker compose logs migrate api`.
  A missing or malformed setting is named in the first lines.
- **Files are not deleted, or `docker compose ps` shows the worker as
  unhealthy:** `docker compose logs worker`.
- **No certificate:** check that the domain's DNS points at this server and
  that ports 80 and 443 reach it: `docker compose logs caddy`.
- **The address range is in use:** set `PAKITA_EDGE_SUBNET`,
  `PAKITA_EDGE_DYNAMIC_RANGE` and `PAKITA_PROXY_ADDRESS` in `.env` (see
  `.env.example`).

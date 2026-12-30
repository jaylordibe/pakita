# AGENTS.md

Repository truth for every coding agent working on Pakita, a free, open-source
worship presentation app. This file covers the workspace. Each app's own rules
live in its own `AGENTS.md`, and are not repeated here:

| App                                                                                                      | Rules                                              |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `apps/api` — NestJS + Prisma + PostgreSQL backend, created from the `nestjs-api` template (see `NOTICE`) | [`apps/api/AGENTS.md`](apps/api/AGENTS.md)         |
| `apps/desktop` — Electron + Vue operator and projector app                                               | [`apps/desktop/AGENTS.md`](apps/desktop/AGENTS.md) |

Engineering methodology (gates, risk tiers, evidence language, review lenses)
comes from the `himoa` plugin. Where it conflicts with an `AGENTS.md`, the
`AGENTS.md` wins.

## Workspace

- **Package manager:** pnpm only, version pinned by `packageManager` in the
  root `package.json`. One lockfile, `pnpm-lock.yaml`, at the root.
- **Node:** 24 (`.nvmrc`, `.node-version`, `engines`).
- **Workspace settings live once, in `pnpm-workspace.yaml`:** the shared tool
  versions (`catalog:`), the 14-day minimum release age, the packages allowed
  to run install scripts (`allowBuilds`), dependency overrides, and
  dependency patches (`patchedDependencies`, files in `patches/`). A patch
  only backports an upstream fix that cannot be upgraded to yet, and its
  comment says when to drop it. A package
  uses `"<name>": "catalog:"` for a catalogued tool, never its own version.
- **A new install-script entry in `allowBuilds`** needs the same reason the
  existing ones have: the package cannot work without the native binary its
  script builds or downloads.
- **After any install that changes dependencies, run
  `pnpm --filter @pakita/api prisma:generate`.** The generated Prisma client
  is written inside pnpm's folder for `@prisma/client`, and that folder's name
  changes when its peer dependencies resolve differently (adding a package to
  either app can do it), leaving the API with no client. The symptom is
  `Cannot find module '.prisma/client/default'`.
- **Start coding agents at the workspace root.** Claude Code reads project
  settings only from the directory a session starts in, so the permission
  rules in `.claude/settings.json` (the only enforcement layer; see
  `apps/api/docs/engineering-conventions.md`) do not apply to a session
  started inside `apps/api` or `apps/desktop`.
- **Formatting:** one `.prettierrc` at the root serves every app. Format
  the files a change touches, never a whole folder: `prettier --write` over a
  directory rewrites unrelated documents and puts noise in the commit.
- **Committed files name no one.** Rules, docs and comments say "the
  operator", "an administrator", "an agent", never a person's name or
  account.
- **Licence:** AGPL-3.0-or-later (`LICENSE`). `NOTICE` keeps the template's
  MIT notice and its source commit. Every new dependency must have a licence
  compatible with AGPLv3.

## Workspace commands

| Purpose                            | Command                                                                         |
| ---------------------------------- | ------------------------------------------------------------------------------- |
| Install                            | `pnpm install --frozen-lockfile`                                                |
| Run one app's script               | `pnpm --filter @pakita/api <script>` / `pnpm --filter @pakita/desktop <script>` |
| Build, lint or unit-test every app | `pnpm build` / `pnpm lint` / `pnpm test`                                        |

Each app's own commands, and which of them count as evidence, are in its
`AGENTS.md`.

## Cross-app rules

- **The API's OpenAPI document is the contract the desktop consumes.** The
  desktop never hand-writes a type the API already publishes.
- **Live presentation never depends on the network.** The desktop presents
  only content already stored locally. Any change that would make presenting
  wait on a server request is a defect.
- **A contract change an older desktop cannot follow** (a field or endpoint
  removed, a shape changed) is done only with all of these:
  - the API's `API_LEVEL` raised, with a line saying what the level changed
    (`apps/api/src/modules/public/desktop-compatibility.ts`);
  - the desktop's `REQUIRED_API_LEVEL` raised to the same level
    (`apps/desktop/src/main/compatibility.ts`);
  - `openapi.json` exported and the desktop's types regenerated, in the same
    commit;
  - a data migration that reshapes synchronised content rotates every
    workspace's sync epoch, and a desktop migration (append-only) that
    re-reads in resync mode, so every laptop rebuilds its copy;
  - `MINIMUM_DESKTOP_VERSION` raised to the release that carries it, in that
    release's commit (older desktops are told to update, not left failing).
- **CI lives at the root** (`.github/workflows/`). GitHub never reads a
  workflow inside an app folder. The API and desktop checks run on pull
  requests, on demand, and inside every release (`publish-image.yml` runs
  them before it publishes), not on every push.
- **A release is a version tag** (`v1.2.3`, equal to every `package.json`
  version). `publish-image.yml` publishes the server images;
  `desktop-release.yml` uploads the installers to a draft GitHub release.
  Pushing a branch releases nothing.
- **Asked for a release, an agent carries it through:**
  1. A `chore: release X.Y.Z` commit sets the version in the three
     `package.json` files and the deploy kit (`deploy/.env.example`,
     `deploy/README.md`, `deploy/shared-server.md`). A release an older
     desktop cannot work with also raises `MINIMUM_DESKTOP_VERSION`
     (`apps/api/src/modules/public/desktop-compatibility.ts`).
  2. Before tagging, run what the release runs: the API's checks and full
     `pnpm test:e2e`, and the desktop's checks and `pnpm test:e2e`, with the
     release's versions in place. Then push the commit and see the `API`
     workflow pass on it (started on demand; it alone runs the deploy kit's
     install, update and restore). Only then push the lightweight tag
     `vX.Y.Z` on it.
  3. Watch both tag workflows (`gh run watch`); the API and desktop checks
     run inside `publish-image.yml` before anything is published.
  4. Once both succeed, write the release notes and publish the draft
     release (`gh release edit vX.Y.Z --notes-file … --draft=false`). The
     notes open with what a church must do: the desktop version it needs,
     and any step to take before updating its server.
     The two workflows are independent: `publish-image.yml` can publish the
     server images while `desktop-release.yml` fails, and the draft release is
     then never published. If either fails, report it, fix it, and release the
     next patch version (`X.Y.Z+1`). A pushed version tag is never moved or
     reused.
- **A church's server is `deploy/`** (Docker Compose and its install, update,
  backup and restore scripts, `deploy/README.md`). A restore brings back the
  version that made the backup, rotates every workspace's sync epoch, so
  laptops resynchronise, and ends every sign-in. The API workflow runs the kit
  on the built images: `.github/scripts/deploy-round-trip.sh`.

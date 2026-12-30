import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The API/desktop compatibility contract, stated once.
 *
 * - `API_LEVEL` rises by one whenever the API adds something a desktop may
 *   depend on. Changes within a level are backward compatible; a desktop
 *   built for level N works with any server at level N or above.
 * - A value added to an enum the desktop reads raises the level, and also
 *   `MINIMUM_DESKTOP_VERSION` unless every desktop still served can live
 *   without the rows that carry it. Desktops after 0.5.2 skip a media kind they
 *   do not know; 0.5.2 and older refuse the whole page.
 * - `MINIMUM_DESKTOP_VERSION` is the oldest desktop release this server still
 *   serves. Raise it only in a release whose notes say so.
 *
 * A desktop compares both against its own (see apps/desktop) and tells the
 * operator exactly which side to update.
 */
// 2: Bible translations (/api/bible-translations).
// 3: themes and playlists, also in the sync feed.
// 4: copying a song to another workspace.
// 5: no email, text or bot check — administrator-created accounts that must
//    replace their first password (PASSWORD_CHANGE_REQUIRED), and invitation
//    codes returned to the inviter.
// 6: platform accounts never join a workspace; only the platform admin
//    creates one, naming its owner; replacing a workspace's owner
//    (PUT /workspaces/:id/owner); a workspace's owner and admins create their
//    people's accounts (POST /workspaces/:id/accounts).
// 7: the account list (GET /users) says what each account belongs to:
//    `platformRoles` and `workspaceMemberships`.
// 8: searching accounts (GET /users: `search`, `isActive`,
//    `isPlatformAccount`) and a workspace's members by role
//    (GET /workspaces/:id/memberships: `roleName`).
// 9: background videos (/workspaces/:id/media, uploaded straight to
//    storage), `backgroundMediaId` on themes, and `media` in the sync feed.
// 10: still images as backgrounds (`kind` on media, `durationMs` null for
//    an image; uploaded with POST /files, purpose `background_image`).
// 11: a theme's text box (`textBox` on themes: where the text is fitted on
//    the screen, and where it sits inside the box).
// 12: saved backgrounds (/workspaces/:id/backgrounds, `backgrounds` in the
//    sync feed); a theme names `defaultBackgroundId` (its `background`,
//    `backgroundColor` and `backgroundMediaId` are computed from it, read
//    only, for older desktops); `slideThemeIds` on song sections.
// 13: `slideLayouts` on song sections (each slide's own text box and
//    alignment). Omitted on an update, a section keeps the layouts it has.
// 14: `slideShortcutKeys` on song sections (a key per slide, kept likewise).
// 15: `slideStyles` on song sections replaces `slideLayouts`: any of a
//    theme's settings and a background, per slide, kept likewise.
// 16: default styles replace themes: `/workspaces/:id/default-styles/:kind`
//    (`song`, `bible`) and `defaultStyles` in the sync feed; the themes
//    endpoints, `themes` in the feed, a playlist's `themeId` and
//    `slideThemeIds` on song sections are gone; a background is chosen
//    live only (no `backgroundId` in a style). Not backward compatible:
//    raise MINIMUM_DESKTOP_VERSION to the release that carries this.
// 17: `expectedSyncVersion` on a song update (refused with 409 when the
//    song changed since). Backward compatible.
// 18: `id` on creating a song, playlist or background: made by a laptop
//    that saves offline, so repeating the create never makes a second one.
//    Backward compatible.
// 19: named styles (`/workspaces/:id/styles`, `styles` in the sync feed), a
//    song's `styleId`, and each default a flag on a style. Backward
//    compatible: `/default-styles/:kind` and `defaultStyles` in the feed
//    still give the two defaults' looks.
export const API_LEVEL = 19;
// 0.4.1: API level 16 removed themes; an older desktop cannot read the feed.
export const MINIMUM_DESKTOP_VERSION = '0.4.1';

// This package's version, read once from its package.json: three levels up
// from both `src/modules/public` and the built `dist/modules/public`.
export const SERVER_VERSION: string = (
  JSON.parse(
    readFileSync(resolve(__dirname, '../../../package.json'), 'utf8'),
  ) as { version: string }
).version;

import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { SeededRoleName } from '../src/common/enums/seeded-role-name.enum';
import { PrismaService } from '../src/prisma/prisma.service';
import { SyncVersionService } from '../src/modules/sync/sync-version.service';
import { pauseBefore, runRace } from './setup/barrier';
import { truncateAll } from './setup/db';
import {
  addMembership,
  createPlatformAdmin,
  createRegularUser,
  createWorkspaceWithOwner,
  seedRbacCatalog,
  SeededUser,
  SeededWorkspace,
} from './setup/rbac';
import { createTestApp } from './setup/test-app';

interface ErrorBody {
  errorCode: string;
  details?: Array<{ field: string }>;
}
interface StyleBody {
  kind: string;
  textColor: string;
  font: string;
  textScale: number;
  textAlign: string;
  textBox: TextBox;
  syncVersion: number;
}
interface TextBox {
  left: number;
  top: number;
  width: number;
  height: number;
  verticalAlign: string;
}
interface PlaylistBody {
  id: string;
  name: string;
  serviceDate: string | null;
  syncVersion: number;
  items: Array<Record<string, unknown>>;
}
interface SyncBody {
  nextCursor: number;
  hasMore: boolean;
  songs: Array<{ id: string; syncVersion: number }>;
  defaultStyles: Array<{ syncVersion: number; defaultStyle: StyleBody }>;
  playlists: Array<{ id: string; isDeleted: boolean; syncVersion: number }>;
}

const FULL_SCREEN: TextBox = {
  left: 5,
  top: 5,
  width: 90,
  height: 90,
  verticalAlign: 'middle',
};
const LOWER_THIRD: TextBox = {
  left: 5,
  top: 66,
  width: 90,
  height: 30,
  verticalAlign: 'bottom',
};

const STYLE = {
  textColor: '#FFCC00',
  font: 'serif',
  textScale: 110,
  textAlign: 'left',
  textBox: LOWER_THIRD,
};

describe('Default styles and playlists (e2e)', () => {
  let app: INestApplication<App>;
  let owner: SeededUser;
  let staff: SeededUser;
  let stranger: SeededUser;
  let workspace: SeededWorkspace;
  let otherWorkspace: SeededWorkspace;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await truncateAll(app);
    await seedRbacCatalog(app);
    owner = await createRegularUser(app, 'owner@example.com');
    staff = await createRegularUser(app, 'staff@example.com');
    stranger = await createRegularUser(app, 'stranger@example.com');
    workspace = await createWorkspaceWithOwner(app, owner.id, 'main-branch');
    otherWorkspace = await createWorkspaceWithOwner(
      app,
      stranger.id,
      'other-branch',
    );
    await addMembership(
      app,
      workspace.id,
      staff.id,
      SeededRoleName.WORKSPACE_STAFF,
    );
  });

  afterAll(async () => {
    await app.close();
  });

  const as = (user: SeededUser) => {
    const withToken = (test: request.Test) =>
      test.set('Authorization', `Bearer ${user.token}`);
    const server = () => request(app.getHttpServer());
    return {
      get: (url: string) => withToken(server().get(url)),
      post: (url: string, body: object) =>
        withToken(server().post(url).send(body)),
      put: (url: string, body: object) =>
        withToken(server().put(url).send(body)),
      patch: (url: string, body: object) =>
        withToken(server().patch(url).send(body)),
      delete: (url: string) => withToken(server().delete(url)),
    };
  };
  const url = (resource: string, workspaceId = workspace.id) =>
    `/api/workspaces/${workspaceId}/${resource}`;

  async function putStyle(
    kind: string,
    body: object = STYLE,
  ): Promise<StyleBody> {
    return (
      await as(owner)
        .put(url(`default-styles/${kind}`), body)
        .expect(200)
    ).body as StyleBody;
  }

  async function createSong(workspaceId = workspace.id, as_ = owner) {
    const response = await as(as_)
      .post(url('songs', workspaceId), {
        title: 'Amazing Grace',
        sections: [
          { key: 'v1', kind: 'verse', label: 'Verse 1', lyrics: 'Amazing' },
        ],
      })
      .expect(201);
    return response.body as { id: string };
  }

  async function publishTranslation(
    adminEmail = 'admin@example.com',
  ): Promise<string> {
    const admin = await createPlatformAdmin(app, adminEmail);
    const draft = (
      await as(admin)
        .post('/api/bible-translations', {
          code: 'WEB',
          name: 'World English Bible',
          languageCode: 'en',
          licence: 'Public domain',
          attribution: 'WEB (public domain)',
        })
        .expect(201)
    ).body as { id: string };
    await as(admin)
      .put(`/api/bible-translations/${draft.id}/books/JHN/chapters/3`, {
        bookName: 'John',
        verses: [{ number: 16, text: 'For God so loved the world,' }],
      })
      .expect(204);
    await as(admin)
      .post(`/api/bible-translations/${draft.id}/publish`, {})
      .expect(200);
    return draft.id;
  }

  describe('default styles', () => {
    it('is the built-in look for a kind never set', async () => {
      const style = (
        await as(staff).get(url('default-styles/song')).expect(200)
      ).body as StyleBody;
      expect(style).toEqual({
        workspaceId: workspace.id,
        kind: 'song',
        textColor: '#ffffff',
        font: 'sans',
        textScale: 100,
        textAlign: 'center',
        textBox: FULL_SCREEN,
        syncVersion: 0,
      });
    });

    it('stores each kind whole, normalising its colour', async () => {
      const song = await putStyle('song');
      expect(song).toEqual({
        ...STYLE,
        workspaceId: workspace.id,
        kind: 'song',
        textColor: '#ffcc00',
        syncVersion: expect.any(Number) as unknown,
      });
      const replaced = await putStyle('song', {
        ...STYLE,
        textBox: FULL_SCREEN,
      });
      expect(replaced).toMatchObject({ textBox: FULL_SCREEN });
      expect(replaced.syncVersion).toBeGreaterThan(song.syncVersion);
      // The other kind is untouched.
      const bible = (
        await as(staff).get(url('default-styles/bible')).expect(200)
      ).body as StyleBody;
      expect(bible).toMatchObject({ font: 'sans', syncVersion: 0 });
    });

    it('refuses a bad value, a missing field, a bad text box and an unknown kind', async () => {
      const withoutBox: Partial<typeof STYLE> = { ...STYLE };
      delete withoutBox.textBox;
      for (const [body, field] of [
        [{ ...STYLE, font: 'comic' }, 'font'],
        [{ ...STYLE, textColor: 'white' }, 'textColor'],
        [{ ...STYLE, textScale: 300 }, 'textScale'],
        [{ ...STYLE, textAlign: 'right' }, 'textAlign'],
        // A background is chosen live, never by a style.
        [{ ...STYLE, backgroundId: null }, 'backgroundId'],
        [withoutBox, 'textBox'],
        [
          { ...STYLE, textBox: { ...LOWER_THIRD, left: 20, width: 90 } },
          'textBox.width',
        ],
        [
          { ...STYLE, textBox: { ...LOWER_THIRD, top: 80, height: 30 } },
          'textBox.height',
        ],
        [
          { ...STYLE, textBox: { ...LOWER_THIRD, verticalAlign: 'centre' } },
          'textBox.verticalAlign',
        ],
        [{ ...STYLE, textBox: { left: 5, top: 5 } }, 'textBox.width'],
        [{ ...STYLE, extra: true }, 'extra'],
      ] as const) {
        const response = await as(owner)
          .put(url('default-styles/song'), body)
          .expect(400);
        const errorBody = response.body as ErrorBody;
        expect(errorBody.errorCode).toBe('VALIDATION_FAILED');
        expect(errorBody.details?.map((detail) => detail.field)).toContain(
          field,
        );
      }
      await as(owner).put(url('default-styles/hymn'), STYLE).expect(400);
      await as(owner).get(url('default-styles/hymn')).expect(400);
    });

    it('keeps the text box on the screen in the database itself', async () => {
      await putStyle('song');
      const prisma = app.get(PrismaService);
      await expect(
        prisma.style.updateMany({
          where: { workspaceId: workspace.id, isSongDefault: true },
          data: { textBoxLeft: 50, textBoxWidth: 60 },
        }),
      ).rejects.toThrow(/styles_text_box_on_screen/);
    });

    it('lets staff read but not change them, and hides them from strangers', async () => {
      await as(staff).put(url('default-styles/song'), STYLE).expect(403);
      await as(stranger).get(url('default-styles/song')).expect(404);
      await as(stranger).put(url('default-styles/song'), STYLE).expect(404);
      await as(owner).get(url('default-styles/song')).expect(200);
    });
  });

  describe('playlists', () => {
    it('keeps saving a playlist whose song or translation was deleted since', async () => {
      const song = await createSong();
      const other = await createSong();
      const translationId = await publishTranslation();
      const passage = {
        kind: 'passage',
        bibleTranslationId: translationId,
        bookCode: 'JHN',
        startChapter: 3,
        startVerse: 16,
        endChapter: 3,
        endVerse: 16,
      };
      const playlist = (
        await as(owner)
          .post(url('playlists'), {
            name: 'Sunday',
            items: [{ kind: 'song', songId: song.id }, passage],
          })
          .expect(201)
      ).body as PlaylistBody;
      await as(owner)
        .delete(`${url('songs')}/${song.id}`)
        .expect(204);
      const admin = await createPlatformAdmin(app, 'remover@example.com');
      await as(admin)
        .delete(`/api/bible-translations/${translationId}`)
        .expect(204);

      // Adding a song still works, and what was deleted stays in place.
      const updated = (
        await as(owner)
          .patch(`${url('playlists')}/${playlist.id}`, {
            items: [
              { kind: 'song', songId: song.id },
              passage,
              { kind: 'song', songId: other.id },
            ],
          })
          .expect(200)
      ).body as PlaylistBody;
      expect(updated.items).toEqual([
        expect.objectContaining({ songId: song.id }),
        expect.objectContaining({ bibleTranslationId: translationId }),
        expect.objectContaining({ songId: other.id }),
      ]);

      // Something deleted can never be newly added, here or anywhere else.
      const fresh = await createSong();
      await as(owner)
        .delete(`${url('songs')}/${fresh.id}`)
        .expect(204);
      for (const send of [
        () =>
          as(owner).patch(`${url('playlists')}/${playlist.id}`, {
            items: [{ kind: 'song', songId: fresh.id }],
          }),
        () =>
          as(owner).post(url('playlists'), {
            name: 'New',
            items: [{ kind: 'song', songId: song.id }],
          }),
        () =>
          as(owner).post(url('playlists'), {
            name: 'New',
            items: [passage],
          }),
      ]) {
        const response = await send().expect(400);
        expect((response.body as ErrorBody).errorCode).toBe(
          'VALIDATION_FAILED',
        );
      }
    });

    it('stores a running order of songs and passages', async () => {
      const song = await createSong();
      const translationId = await publishTranslation();
      const playlist = (
        await as(owner)
          .post(url('playlists'), {
            name: 'Sunday service',
            serviceDate: '2026-11-15',
            items: [
              { kind: 'song', songId: song.id, arrangementName: 'Default' },
              {
                kind: 'passage',
                bibleTranslationId: translationId,
                bookCode: 'JHN',
                startChapter: 3,
                startVerse: 16,
                endChapter: 3,
                endVerse: 17,
              },
            ],
          })
          .expect(201)
      ).body as PlaylistBody;
      expect(playlist).toMatchObject({
        name: 'Sunday service',
        serviceDate: '2026-11-15',
      });
      expect(playlist).not.toHaveProperty('themeId');
      expect(playlist.items).toEqual([
        expect.objectContaining({
          position: 0,
          kind: 'song',
          songId: song.id,
          arrangementName: 'Default',
          bibleTranslationId: null,
        }),
        expect.objectContaining({
          position: 1,
          kind: 'passage',
          songId: null,
          bookCode: 'JHN',
          startVerse: 16,
          endVerse: 17,
        }),
      ]);

      const updated = (
        await as(owner)
          .patch(`${url('playlists')}/${playlist.id}`, {
            items: [{ kind: 'song', songId: song.id }],
            serviceDate: null,
          })
          .expect(200)
      ).body as PlaylistBody;
      expect(updated.items).toHaveLength(1);
      expect(updated.serviceDate).toBeNull();
      expect(updated.syncVersion).toBeGreaterThan(playlist.syncVersion);
    });

    it('refuses another workspace’s song, a theme, a draft translation and mixed fields', async () => {
      const foreignSong = await createSong(otherWorkspace.id, stranger);
      const cases: Array<[object, string]> = [
        [
          { items: [{ kind: 'song', songId: foreignSong.id }] },
          'items[0].songId',
        ],
        // A playlist has no theme of its own any more.
        [{ themeId: workspace.id, items: [] }, 'themeId'],
        [
          {
            items: [
              {
                kind: 'passage',
                bibleTranslationId: '00000000-0000-4000-8000-000000000000',
                bookCode: 'JHN',
                startChapter: 3,
                startVerse: 16,
                endChapter: 3,
                endVerse: 16,
              },
            ],
          },
          'items[0].bibleTranslationId',
        ],
        [
          {
            items: [
              {
                kind: 'song',
                songId: foreignSong.id,
                bookCode: 'JHN',
              },
            ],
          },
          'items[0].bookCode',
        ],
      ];
      for (const [body, field] of cases) {
        const response = await as(owner)
          .post(url('playlists'), { name: 'x', ...body })
          .expect(400);
        expect(
          (response.body as ErrorBody).details?.map((detail) => detail.field),
        ).toContain(field);
      }
    });

    it('refuses a passage that ends before it starts', async () => {
      const translationId = await publishTranslation();
      await as(owner)
        .post(url('playlists'), {
          name: 'x',
          items: [
            {
              kind: 'passage',
              bibleTranslationId: translationId,
              bookCode: 'JHN',
              startChapter: 3,
              startVerse: 17,
              endChapter: 3,
              endVerse: 16,
            },
          ],
        })
        .expect(400);
    });

    it('lets staff read but not plan, and hides playlists from strangers', async () => {
      const playlist = (
        await as(owner).post(url('playlists'), { name: 'x', items: [] })
      ).body as PlaylistBody;
      await as(staff)
        .get(`${url('playlists')}/${playlist.id}`)
        .expect(200);
      await as(staff)
        .post(url('playlists'), { name: 'y', items: [] })
        .expect(403);
      await as(staff)
        .patch(`${url('playlists')}/${playlist.id}`, { name: 'z' })
        .expect(403);
      await as(stranger)
        .get(`${url('playlists')}/${playlist.id}`)
        .expect(404);
    });
  });

  describe('edits', () => {
    it('answers a repeated create with the playlist it made', async () => {
      const id = randomUUID();
      const song = await createSong();
      const body = {
        id,
        name: 'Sunday',
        items: [{ kind: 'song', songId: song.id }],
      };
      const first = await as(owner).post(url('playlists'), body).expect(201);
      const again = await as(owner).post(url('playlists'), body).expect(201);
      expect((first.body as PlaylistBody).id).toBe(id);
      expect(again.body).toEqual(first.body);
      await as(owner)
        .patch(`${url('playlists')}/${id}`, { id: randomUUID() })
        .expect(400);
    });

    it('points passages at a corrected translation once it is published again', async () => {
      const song = await createSong();
      const translationId = await publishTranslation();
      const passage = {
        kind: 'passage',
        bibleTranslationId: translationId,
        bookCode: 'JHN',
        startChapter: 3,
        startVerse: 16,
        endChapter: 3,
        endVerse: 16,
      };
      const plan = async (name: string, items: object[]) =>
        (await as(owner).post(url('playlists'), { name, items }).expect(201))
          .body as PlaylistBody;
      const withPassage = await plan('Sunday', [
        { kind: 'song', songId: song.id },
        passage,
      ]);
      const withoutPassage = await plan('Songs', [
        { kind: 'song', songId: song.id },
      ]);
      const deleted = await plan('Deleted', [passage]);
      await as(owner)
        .delete(`${url('playlists')}/${deleted.id}`)
        .expect(204);
      const admin = await createPlatformAdmin(app, 'remover@example.com');
      await as(admin)
        .delete(`/api/bible-translations/${translationId}`)
        .expect(204);
      // Saved again while its translation is gone: the code must survive.
      const resaved = (
        await as(owner)
          .patch(`${url('playlists')}/${withPassage.id}`, {
            items: [{ kind: 'song', songId: song.id }, passage],
          })
          .expect(200)
      ).body as PlaylistBody;

      const correctedId = await publishTranslation('importer@example.com');

      expect(correctedId).not.toBe(translationId);
      const changes = (
        await as(staff)
          .get(`${url('sync/changes')}?cursor=${resaved.syncVersion}`)
          .expect(200)
      ).body as {
        playlists: Array<{ id: string; playlist: PlaylistBody | null }>;
      };
      // Only that playlist changed, so only it reaches the laptops again.
      expect(changes.playlists.map(({ id }) => id)).toEqual([withPassage.id]);
      expect(changes.playlists[0]?.playlist?.items).toEqual([
        expect.objectContaining({ songId: song.id, bibleTranslationId: null }),
        expect.objectContaining({ bibleTranslationId: correctedId }),
      ]);
      expect(withoutPassage.syncVersion).toBeLessThan(resaved.syncVersion);
    });

    it('does not edit a playlist deleted while the edit waited', async () => {
      const playlist = (
        await as(owner).post(url('playlists'), { name: 'x', items: [] })
      ).body as PlaylistBody;
      const { paused: edit } = await runRace(
        as(owner).patch(`${url('playlists')}/${playlist.id}`, { name: 'y' }),
        pauseBefore(app.get(SyncVersionService), 'claimNextVersion'),
        async () =>
          as(owner)
            .delete(`${url('playlists')}/${playlist.id}`)
            .expect(204),
      );
      expect(edit).toMatchObject({
        status: 'fulfilled',
        value: { status: 404 },
      });
      const row = await app
        .get(PrismaService)
        .playlist.findUniqueOrThrow({ where: { id: playlist.id } });
      expect(row.name).toBe('x');
    });

    it('refuses a service date that is not a day of the calendar', async () => {
      for (const serviceDate of ['2026', '2026-W01-1', '2026-02-30']) {
        await as(owner)
          .post(url('playlists'), { name: 'x', serviceDate, items: [] })
          .expect(400);
      }
    });

    it('refuses a playlist edit made from an older copy (409)', async () => {
      const playlist = (
        await as(owner).post(url('playlists'), { name: 'x', items: [] })
      ).body as PlaylistBody;
      const changed = (
        await as(owner)
          .patch(`${url('playlists')}/${playlist.id}`, {
            name: 'y',
            expectedSyncVersion: playlist.syncVersion,
          })
          .expect(200)
      ).body as PlaylistBody;
      const stale = await as(owner)
        .patch(`${url('playlists')}/${playlist.id}`, {
          name: 'z',
          expectedSyncVersion: playlist.syncVersion,
        })
        .expect(409);
      expect((stale.body as ErrorBody).errorCode).toBe('RESOURCE_CONFLICT');
      const reloaded = (
        await as(owner)
          .get(`${url('playlists')}/${playlist.id}`)
          .expect(200)
      ).body as PlaylistBody;
      expect(reloaded).toMatchObject({
        name: 'y',
        syncVersion: changed.syncVersion,
      });
    });

    it('refuses null for a field that must have a value (400, not 500)', async () => {
      const playlist = (
        await as(owner).post(url('playlists'), { name: 'x', items: [] })
      ).body as PlaylistBody;
      for (const body of [
        { ...STYLE, textColor: null },
        { ...STYLE, font: null },
      ]) {
        const response = await as(owner)
          .put(url('default-styles/song'), body)
          .expect(400);
        expect((response.body as ErrorBody).errorCode).toBe(
          'VALIDATION_FAILED',
        );
      }
      await as(owner)
        .patch(`${url('playlists')}/${playlist.id}`, { name: null })
        .expect(400);
    });
  });

  describe('sync feed', () => {
    it('carries a default style with its kind and text box', async () => {
      await putStyle('bible');
      const page = (
        await as(staff)
          .get(`${url('sync/changes')}?cursor=0`)
          .expect(200)
      ).body as SyncBody;
      expect(page).not.toHaveProperty('themes');
      expect(page.defaultStyles).toEqual([
        expect.objectContaining({
          defaultStyle: expect.objectContaining({
            kind: 'bible',
            textBox: LOWER_THIRD,
          }) as unknown,
        }),
      ]);
    });

    it('carries songs, default styles and playlists in one version order, with tombstones', async () => {
      const song = await createSong();
      const style = await putStyle('song');
      const playlist = (
        await as(owner).post(url('playlists'), {
          name: 'x',
          items: [{ kind: 'song', songId: song.id }],
        })
      ).body as PlaylistBody;
      await as(owner)
        .delete(`${url('playlists')}/${playlist.id}`)
        .expect(204);

      // Each row's latest change: the song, the style, then the playlist's
      // tombstone. Two per page, so the page boundary falls between kinds.
      const first = (
        await as(staff)
          .get(`${url('sync/changes')}?cursor=0&limit=2`)
          .expect(200)
      ).body as SyncBody;
      expect(first.hasMore).toBe(true);
      expect(first.songs.map((change) => change.id)).toEqual([song.id]);
      expect(first.defaultStyles).toEqual([
        { syncVersion: style.syncVersion, defaultStyle: style },
      ]);
      expect(first.playlists).toEqual([]);

      const second = (
        await as(staff)
          .get(`${url('sync/changes')}?cursor=${first.nextCursor}&limit=2`)
          .expect(200)
      ).body as SyncBody;
      expect(second.hasMore).toBe(false);
      expect(second.defaultStyles).toEqual([]);
      expect(second.playlists).toEqual([
        expect.objectContaining({ id: playlist.id, isDeleted: true }),
      ]);
    });
  });
});

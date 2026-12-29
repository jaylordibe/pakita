import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { SeededRoleName } from '../src/common/enums/seeded-role-name.enum';
import { PrismaService } from '../src/prisma/prisma.service';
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

interface StyleBody {
  id: string;
  name: string;
  font: string;
  isSongDefault: boolean;
  isBibleDefault: boolean;
  syncVersion: number;
}
interface SongBody {
  id: string;
  title: string;
  styleId: string | null;
  syncVersion: number;
}
interface SyncBody {
  nextCursor: number;
  hasMore: boolean;
  songs: Array<{ song: SongBody | null }>;
  styles: Array<{
    id: string;
    syncVersion: number;
    isDeleted: boolean;
    style: StyleBody | null;
  }>;
  defaultStyles: Array<{
    syncVersion: number;
    defaultStyle: { kind: string; font: string };
  }>;
}
interface ErrorBody {
  errorCode: string;
  details?: Array<{ field: string }>;
}

const STYLE = {
  name: 'Lower third',
  textColor: '#FFCC00',
  font: 'serif',
  textScale: 110,
  textAlign: 'left',
  textBox: {
    left: 5,
    top: 66,
    width: 90,
    height: 30,
    verticalAlign: 'bottom',
  },
};

// A workspace's named styles, which of them are the defaults, the style a
// song names, and all of it in the sync feed. The older desktops' view of the
// defaults (`default-styles/:kind`) is covered with playlists.
describe('Styles (e2e)', () => {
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

  const call = (
    user: SeededUser,
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body?: object,
    workspaceId = workspace.id,
  ) =>
    request(app.getHttpServer())
      [method](`/api/workspaces/${workspaceId}/${path}`)
      .set('Authorization', `Bearer ${user.token}`)
      .send(body);

  const createStyle = async (
    body: object = {},
    user = owner,
    workspaceId = workspace.id,
  ): Promise<StyleBody> =>
    (
      await call(
        user,
        'post',
        'styles',
        { ...STYLE, ...body },
        workspaceId,
      ).expect(201)
    ).body as StyleBody;

  const createSong = async (body: object = {}): Promise<SongBody> =>
    (
      await call(owner, 'post', 'songs', {
        title: 'Amazing Grace',
        sections: [
          { key: 'v1', kind: 'verse', label: 'Verse 1', lyrics: 'Amazing' },
        ],
        ...body,
      }).expect(201)
    ).body as SongBody;

  const getStyle = async (id: string): Promise<StyleBody> =>
    (await call(staff, 'get', `styles/${id}`).expect(200)).body as StyleBody;

  const changes = async (cursor = 0, limit = 100): Promise<SyncBody> =>
    (
      await call(
        staff,
        'get',
        `sync/changes?cursor=${cursor}&limit=${limit}`,
      ).expect(200)
    ).body as SyncBody;

  it('gives a new workspace a default for songs and one for the Bible', async () => {
    const admin = await createPlatformAdmin(app);
    const created = (
      await request(app.getHttpServer())
        .post('/api/workspaces')
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ name: 'New', slug: 'new', ownerEmail: 'owner@example.com' })
        .expect(201)
    ).body as { id: string };
    const list = (
      await call(
        owner,
        'get',
        'styles?sortOrder=asc',
        undefined,
        created.id,
      ).expect(200)
    ).body as { data: StyleBody[] };
    expect(
      list.data.map(({ name, isSongDefault, isBibleDefault }) => ({
        name,
        isSongDefault,
        isBibleDefault,
      })),
    ).toEqual([
      { name: 'Bible', isSongDefault: false, isBibleDefault: true },
      { name: 'Songs', isSongDefault: true, isBibleDefault: false },
    ]);
  });

  it('creates, edits, lists and deletes a style', async () => {
    const style = await createStyle();
    expect(style).toEqual({
      ...STYLE,
      textColor: '#ffcc00',
      id: expect.any(String) as unknown,
      workspaceId: workspace.id,
      isSongDefault: false,
      isBibleDefault: false,
      syncVersion: expect.any(Number) as unknown,
      createdAt: expect.any(String) as unknown,
      updatedAt: expect.any(String) as unknown,
    });
    const edited = (
      await call(owner, 'patch', `styles/${style.id}`, {
        name: 'Big',
      }).expect(200)
    ).body as StyleBody;
    expect(edited).toMatchObject({ name: 'Big', textBox: STYLE.textBox });
    expect(edited.syncVersion).toBeGreaterThan(style.syncVersion);

    await call(owner, 'delete', `styles/${style.id}`).expect(204);
    await call(owner, 'get', `styles/${style.id}`).expect(404);
    await call(owner, 'patch', `styles/${style.id}`, { name: 'x' }).expect(404);
    const page = await changes(edited.syncVersion);
    expect(page.styles).toEqual([
      expect.objectContaining({ id: style.id, isDeleted: true, style: null }),
    ]);
  });

  it('answers a repeated create with the style it made, and refuses a taken id', async () => {
    const id = randomUUID();
    const first = await createStyle({ id });
    const again = await createStyle({ id, name: 'Sent again' });
    expect(again).toEqual(first);
    await call(
      stranger,
      'post',
      'styles',
      { ...STYLE, id },
      otherWorkspace.id,
    ).expect(409);
  });

  it('moves a default to another style, in one step', async () => {
    const both = await createStyle({
      isSongDefault: true,
      isBibleDefault: true,
    });
    const serif = await createStyle({ name: 'Serif' });
    const after = (
      await call(owner, 'patch', `styles/${serif.id}`, {
        isSongDefault: true,
      }).expect(200)
    ).body as StyleBody;
    expect(after).toMatchObject({ isSongDefault: true, isBibleDefault: false });
    expect(await getStyle(both.id)).toMatchObject({
      isSongDefault: false,
      isBibleDefault: true,
    });
    // A page may end between the two: the new default is already the newest
    // flagged style.
    const page = await changes(serif.syncVersion, 1);
    expect(page).toMatchObject({
      hasMore: true,
      styles: [{ id: serif.id, style: { isSongDefault: true } }],
    });
    // Older desktops are told the new song look, and the Bible's again.
    const rest = await changes(serif.syncVersion);
    expect(rest.defaultStyles.map((entry) => entry.defaultStyle.kind)).toEqual([
      'song',
      'bible',
    ]);
  });

  it('gives an older desktop one look per kind from a style that is both', async () => {
    const both = await createStyle({
      isSongDefault: true,
      isBibleDefault: true,
    });
    const page = await changes();
    expect(page.styles).toHaveLength(1);
    expect(page.defaultStyles).toEqual(
      ['song', 'bible'].map((kind) => ({
        syncVersion: both.syncVersion,
        defaultStyle: expect.objectContaining({
          kind,
          font: 'serif',
        }) as object,
      })),
    );
    // Its edit reaches the same style.
    await call(owner, 'put', 'default-styles/song', {
      ...STYLE,
      name: undefined,
      font: 'sans',
    }).expect(200);
    expect(await getStyle(both.id)).toMatchObject({
      name: STYLE.name,
      font: 'sans',
      isSongDefault: true,
      isBibleDefault: true,
    });
  });

  it('always keeps a default: it is neither unset nor deleted', async () => {
    const style = await createStyle({ isSongDefault: true });
    for (const value of [false, null]) {
      const response = await call(owner, 'patch', `styles/${style.id}`, {
        isSongDefault: value,
      }).expect(400);
      expect((response.body as ErrorBody).details?.[0]?.field).toBe(
        'isSongDefault',
      );
    }
    const refused = await call(owner, 'delete', `styles/${style.id}`).expect(
      400,
    );
    expect((refused.body as ErrorBody).errorCode).toBe('VALIDATION_FAILED');
    await createStyle({ name: 'Next', isSongDefault: true });
    await call(owner, 'delete', `styles/${style.id}`).expect(204);
  });

  it('keeps one default of each kind in the database itself', async () => {
    await createStyle({ isBibleDefault: true });
    const second = await createStyle({ name: 'Second' });
    const prisma = app.get(PrismaService);
    await expect(
      prisma.style.update({
        where: { id: second.id },
        data: { isBibleDefault: true },
      }),
    ).rejects.toThrow();
  });

  it('keeps one default when two are chosen at once', async () => {
    const styles = await Promise.all(
      ['a', 'b', 'c', 'd'].map((name) => createStyle({ name })),
    );
    await Promise.all(
      styles.map((style) =>
        call(owner, 'patch', `styles/${style.id}`, {
          isSongDefault: true,
        }).expect(200),
      ),
    );
    const held = await Promise.all(styles.map((style) => getStyle(style.id)));
    expect(held.filter((style) => style.isSongDefault)).toHaveLength(1);
  });

  it('refuses a bad value, an empty name, null and a box off the screen', async () => {
    for (const [body, field] of [
      [{ name: ' ' }, 'name'],
      [{ name: null }, 'name'],
      [{ font: 'comic' }, 'font'],
      [{ font: null }, 'font'],
      [{ textScale: 300 }, 'textScale'],
      [{ textBox: null }, 'textBox'],
      [{ textBox: { ...STYLE.textBox, left: 20 } }, 'textBox.width'],
      [{ backgroundId: randomUUID() }, 'backgroundId'],
    ] as const) {
      const style = await createStyle();
      for (const [method, path, sent] of [
        ['post', 'styles', { ...STYLE, ...body }],
        ['patch', `styles/${style.id}`, body],
      ] as const) {
        const response = await call(owner, method, path, sent).expect(400);
        expect(
          (response.body as ErrorBody).details?.map((detail) => detail.field),
        ).toContain(field);
      }
    }
  });

  it('lets staff read but not change styles, and hides them from strangers', async () => {
    const style = await createStyle();
    const path = `styles/${style.id}`;
    await call(staff, 'get', path).expect(200);
    await call(staff, 'post', 'styles', STYLE).expect(403);
    await call(staff, 'patch', path, { name: 'x' }).expect(403);
    await call(staff, 'delete', path).expect(403);
    await call(stranger, 'get', 'styles').expect(404);
    await call(stranger, 'get', path).expect(404);
    await call(stranger, 'patch', path, { name: 'x' }).expect(404);
    await call(stranger, 'delete', path).expect(404);
    // Nor through a workspace of their own.
    await call(stranger, 'get', path, undefined, otherWorkspace.id).expect(404);
    await call(
      stranger,
      'patch',
      path,
      { name: 'x' },
      otherWorkspace.id,
    ).expect(404);
  });

  describe("a song's style", () => {
    it('is set, kept, changed and cleared', async () => {
      const style = await createStyle();
      const song = await createSong({ styleId: style.id });
      expect(song.styleId).toBe(style.id);
      expect((await createSong()).styleId).toBeNull();
      const patch = async (body: object) =>
        (await call(owner, 'patch', `songs/${song.id}`, body).expect(200))
          .body as SongBody;
      // An older desktop's edit does not send it: the song keeps its own.
      expect((await patch({ title: 'Grace' })).styleId).toBe(style.id);
      expect((await patch({ styleId: null })).styleId).toBeNull();
      expect((await patch({ styleId: style.id })).styleId).toBe(style.id);
      expect(
        (await changes()).songs.map((change) => change.song?.styleId),
      ).toContain(style.id);
    });

    it('must be of the same workspace', async () => {
      const foreign = await createStyle({}, stranger, otherWorkspace.id);
      const song = await createSong();
      for (const styleId of [foreign.id, randomUUID()]) {
        for (const response of [
          await call(owner, 'patch', `songs/${song.id}`, { styleId }),
          await call(owner, 'post', 'songs', {
            title: 'x',
            styleId,
            sections: [{ key: 'a', kind: 'verse', label: 'A', lyrics: 'a' }],
          }),
        ]) {
          expect(response.status).toBe(400);
          expect((response.body as ErrorBody).details?.[0]?.field).toBe(
            'styleId',
          );
        }
      }
    });

    it('counts as none once deleted, and the edit naming it is kept', async () => {
      const style = await createStyle();
      const song = await createSong({ styleId: style.id });
      await call(owner, 'delete', `styles/${style.id}`).expect(204);
      const edited = (
        await call(owner, 'patch', `songs/${song.id}`, {
          title: 'Edited offline',
          styleId: style.id,
        }).expect(200)
      ).body as SongBody;
      expect(edited).toMatchObject({ title: 'Edited offline', styleId: null });
    });

    it('stays behind when the song is copied to another workspace', async () => {
      await addMembership(
        app,
        otherWorkspace.id,
        owner.id,
        SeededRoleName.WORKSPACE_ADMIN,
      );
      const style = await createStyle();
      const song = await createSong({ styleId: style.id });
      const copy = (
        await call(owner, 'post', `songs/${song.id}/copy`, {
          targetWorkspaceId: otherWorkspace.id,
        }).expect(201)
      ).body as SongBody;
      expect(copy.styleId).toBeNull();
    });
  });
});

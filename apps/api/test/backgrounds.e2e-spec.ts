import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { SeededRoleName } from '../src/common/enums/seeded-role-name.enum';
import { truncateAll } from './setup/db';
import {
  addMembership,
  createRegularUser,
  createWorkspaceWithOwner,
  seedRbacCatalog,
  SeededUser,
  SeededWorkspace,
} from './setup/rbac';
import { createTestApp } from './setup/test-app';

// Saved backgrounds (a colour, a gradient, an image or a video), a theme's
// default background, and a song section's slide themes.

interface ErrorBody {
  errorCode: string;
  details?: Array<{ field: string }>;
}
interface BackgroundBody {
  id: string;
  name: string;
  kind: string;
  color: string;
  gradient: string | null;
  mediaId: string | null;
  syncVersion: number;
}
interface ThemeBody {
  id: string;
  defaultBackgroundId: string | null;
  background: string;
  backgroundColor: string;
  backgroundMediaId: string | null;
  syncVersion: number;
}
interface SongBody {
  id: string;
  sections: Array<{ id: string; slideThemeIds: Array<string | null> }>;
}

const THEME = {
  name: 'Sunday',
  textColor: '#ffffff',
  font: 'serif',
  textScale: 100,
  textAlign: 'center',
};
const DUSK = {
  name: 'Dusk',
  kind: 'gradient',
  color: '#000000',
  gradient: 'dusk',
};
const NAVY = { name: 'Navy', kind: 'solid', color: '#102030' };

describe('Backgrounds and slide themes (e2e)', () => {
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
      patch: (url: string, body: object) =>
        withToken(server().patch(url).send(body)),
      delete: (url: string) => withToken(server().delete(url)),
    };
  };
  const url = (resource: string, workspaceId = workspace.id) =>
    `/api/workspaces/${workspaceId}/${resource}`;

  async function createBackground(
    body: object,
    as_ = owner,
    workspaceId = workspace.id,
  ): Promise<BackgroundBody> {
    return (
      await as(as_).post(url('backgrounds', workspaceId), body).expect(201)
    ).body as BackgroundBody;
  }

  describe('backgrounds', () => {
    it('saves a colour and a gradient, keeping only what each kind needs', async () => {
      const navy = await createBackground({ ...NAVY, gradient: 'dusk' });
      expect(navy).toMatchObject({
        kind: 'solid',
        color: '#102030',
        gradient: null,
        mediaId: null,
      });
      const dusk = await createBackground(DUSK);
      expect(dusk).toMatchObject({ kind: 'gradient', gradient: 'dusk' });

      const listed = (await as(staff).get(url('backgrounds')).expect(200))
        .body as { data: BackgroundBody[] };
      expect(listed.data.map((row) => row.name).sort()).toEqual([
        'Dusk',
        'Navy',
      ]);
    });

    it('refuses a gradient without one, media without any, and bad values', async () => {
      for (const body of [
        { ...DUSK, gradient: undefined },
        { ...DUSK, gradient: 'solid' },
        { name: 'Clip', kind: 'video', color: '#000000' },
        { ...NAVY, color: 'navy' },
        { ...NAVY, kind: 'pattern' },
        { ...NAVY, name: '' },
      ]) {
        const response = await as(owner)
          .post(url('backgrounds'), body)
          .expect(400);
        expect((response.body as ErrorBody).errorCode).toBe(
          'VALIDATION_FAILED',
        );
      }
    });

    it('changes kind only when the new kind gets what it needs', async () => {
      const navy = await createBackground(NAVY);
      await as(owner)
        .patch(url(`backgrounds/${navy.id}`), { kind: 'gradient' })
        .expect(400);
      const changed = (
        await as(owner)
          .patch(url(`backgrounds/${navy.id}`), {
            kind: 'gradient',
            gradient: 'ocean',
          })
          .expect(200)
      ).body as BackgroundBody;
      expect(changed).toMatchObject({ kind: 'gradient', gradient: 'ocean' });
      expect(changed.syncVersion).toBeGreaterThan(navy.syncVersion);
      const back = (
        await as(owner)
          .patch(url(`backgrounds/${navy.id}`), { kind: 'solid' })
          .expect(200)
      ).body as BackgroundBody;
      expect(back.gradient).toBeNull();
    });

    it('lets staff read but not change backgrounds, and hides them from strangers', async () => {
      const navy = await createBackground(NAVY);
      await as(staff).post(url('backgrounds'), NAVY).expect(403);
      await as(staff)
        .patch(url(`backgrounds/${navy.id}`), { name: 'x' })
        .expect(403);
      await as(staff)
        .delete(url(`backgrounds/${navy.id}`))
        .expect(403);
      await as(stranger)
        .get(url(`backgrounds/${navy.id}`))
        .expect(404);
      await as(stranger).get(url('backgrounds')).expect(404);
      // Creating is refused outright (403), as for themes.
      await as(stranger).post(url('backgrounds'), NAVY).expect(403);
    });
  });

  describe('a theme’s default background', () => {
    it('shows it, and still tells older laptops the background it means', async () => {
      const dusk = await createBackground(DUSK);
      const theme = (
        await as(owner)
          .post(url('themes'), { ...THEME, defaultBackgroundId: dusk.id })
          .expect(201)
      ).body as ThemeBody;
      expect(theme).toMatchObject({
        defaultBackgroundId: dusk.id,
        background: 'dusk',
        backgroundColor: '#000000',
        backgroundMediaId: null,
      });

      const navy = await createBackground(NAVY);
      const moved = (
        await as(owner)
          .patch(url(`themes/${theme.id}`), { defaultBackgroundId: navy.id })
          .expect(200)
      ).body as ThemeBody;
      expect(moved).toMatchObject({
        background: 'solid',
        backgroundColor: '#102030',
      });

      const black = (
        await as(owner)
          .patch(url(`themes/${theme.id}`), { defaultBackgroundId: null })
          .expect(200)
      ).body as ThemeBody;
      expect(black).toMatchObject({
        defaultBackgroundId: null,
        background: 'solid',
        backgroundColor: '#000000',
      });
    });

    it('refuses another workspace’s background, and the old background fields', async () => {
      const theirs = await createBackground(NAVY, stranger, otherWorkspace.id);
      const refused = await as(owner)
        .post(url('themes'), { ...THEME, defaultBackgroundId: theirs.id })
        .expect(404);
      expect((refused.body as ErrorBody).errorCode).toBe('RESOURCE_NOT_FOUND');
      await as(owner)
        .post(url('themes'), {
          ...THEME,
          background: 'dusk',
          backgroundColor: '#000000',
        })
        .expect(400);
    });

    it('falls back to black when its background is deleted, and tells laptops', async () => {
      const dusk = await createBackground(DUSK);
      const theme = (
        await as(owner)
          .post(url('themes'), { ...THEME, defaultBackgroundId: dusk.id })
          .expect(201)
      ).body as ThemeBody;
      await as(owner)
        .delete(url(`backgrounds/${dusk.id}`))
        .expect(204);
      const reloaded = (
        await as(owner)
          .get(url(`themes/${theme.id}`))
          .expect(200)
      ).body as ThemeBody;
      expect(reloaded.defaultBackgroundId).toBeNull();
      expect(reloaded.syncVersion).toBeGreaterThan(theme.syncVersion);

      const sync = (
        await as(staff).get(url('sync/changes?cursor=0')).expect(200)
      ).body as {
        backgrounds: Array<{ id: string; isDeleted: boolean }>;
        themes: Array<{ id: string; theme: ThemeBody | null }>;
      };
      expect(sync.backgrounds).toEqual([
        expect.objectContaining({ id: dusk.id, isDeleted: true }),
      ]);
      expect(sync.themes).toEqual([
        expect.objectContaining({
          id: theme.id,
          theme: expect.objectContaining({
            defaultBackgroundId: null,
          }) as unknown,
        }),
      ]);
    });
  });

  describe('slide themes', () => {
    async function createTheme(name = 'Lower third'): Promise<string> {
      return (
        (
          await as(owner)
            .post(url('themes'), { ...THEME, name })
            .expect(201)
        ).body as { id: string }
      ).id;
    }
    const song = (slideThemeIds?: Array<string | null>) => ({
      title: 'Morning',
      sections: [
        {
          key: 'v1',
          kind: 'verse',
          label: 'Verse 1',
          lyrics: 'One\n\nTwo\n\nThree',
          ...(slideThemeIds && { slideThemeIds }),
        },
      ],
    });

    it('names a theme per slide, by position, dropping trailing gaps', async () => {
      const lower = await createTheme();
      const saved = (
        await as(owner)
          .post(url('songs'), song([null, lower, null]))
          .expect(201)
      ).body as SongBody;
      expect(saved.sections[0]?.slideThemeIds).toEqual([null, lower]);

      const plain = (await as(owner).post(url('songs'), song()).expect(201))
        .body as SongBody;
      expect(plain.sections[0]?.slideThemeIds).toEqual([]);
    });

    it('refuses another workspace’s theme and anything not a theme id', async () => {
      const theirs = (
        (
          await as(stranger)
            .post(url('themes', otherWorkspace.id), THEME)
            .expect(201)
        ).body as { id: string }
      ).id;
      for (const slideThemeIds of [[theirs], ['not-a-uuid'], [1]]) {
        const response = await as(owner)
          .post(url('songs'), song(slideThemeIds as Array<string | null>))
          .expect(400);
        expect((response.body as ErrorBody).errorCode).toBe(
          'VALIDATION_FAILED',
        );
      }
    });

    it('keeps a slide theme deleted since, so the song can still be saved', async () => {
      const lower = await createTheme();
      const saved = (
        await as(owner)
          .post(url('songs'), song([lower]))
          .expect(201)
      ).body as SongBody;
      await as(owner)
        .delete(url(`themes/${lower}`))
        .expect(204);
      const updated = (
        await as(owner)
          .patch(url(`songs/${saved.id}`), {
            ...song([lower]),
            title: 'Morning, edited',
          })
          .expect(200)
      ).body as SongBody;
      expect(updated.sections[0]?.slideThemeIds).toEqual([lower]);
      // A deleted theme is never newly named.
      await as(owner)
        .post(url('songs'), song([lower]))
        .expect(400);
    });

    it('leaves the slide themes behind when a song is copied to another church', async () => {
      // Before the owner's first request: their grants are cached then.
      const second = await createWorkspaceWithOwner(
        app,
        owner.id,
        'second-branch',
      );
      const lower = await createTheme();
      const saved = (
        await as(owner)
          .post(url('songs'), song([lower]))
          .expect(201)
      ).body as SongBody;
      const copy = (
        await as(owner)
          .post(url(`songs/${saved.id}/copy`), {
            targetWorkspaceId: second.id,
          })
          .expect(201)
      ).body as SongBody;
      expect(copy.sections[0]?.slideThemeIds).toEqual([]);
    });
  });
  describe('slide layouts', () => {
    const LOWER_THIRD = {
      textBox: {
        left: 5,
        top: 70,
        width: 90,
        height: 25,
        verticalAlign: 'bottom',
      },
      textAlign: 'left',
    };
    interface LayoutSongBody {
      id: string;
      sections: Array<{ id: string; slideLayouts: unknown[] }>;
    }
    const song = (slideLayouts?: unknown[], key = 'v1') => ({
      title: 'Evening',
      sections: [
        {
          key,
          kind: 'verse',
          label: 'Verse 1',
          lyrics: 'One\n\nTwo\n\nThree',
          ...(slideLayouts && { slideLayouts }),
        },
      ],
    });

    it('sets a slide its own text box and alignment, by position', async () => {
      const saved = (
        await as(owner)
          .post(url('songs'), song([null, LOWER_THIRD, null]))
          .expect(201)
      ).body as LayoutSongBody;
      expect(saved.sections[0]?.slideLayouts).toEqual([null, LOWER_THIRD]);

      const plain = (await as(owner).post(url('songs'), song()).expect(201))
        .body as LayoutSongBody;
      expect(plain.sections[0]?.slideLayouts).toEqual([]);
    });

    it('refuses a layout a theme’s text box would not allow', async () => {
      const box = LOWER_THIRD.textBox;
      for (const layout of [
        { ...LOWER_THIRD, textBox: { ...box, left: 95 } },
        { ...LOWER_THIRD, textBox: { ...box, left: 50, width: 60 } },
        { ...LOWER_THIRD, textBox: { ...box, verticalAlign: 'sideways' } },
        { ...LOWER_THIRD, textAlign: 'justify' },
        { ...LOWER_THIRD, textColor: '#ff0000' },
        { textAlign: 'left' },
        'lower third',
      ]) {
        const response = await as(owner)
          .post(url('songs'), song([layout]))
          .expect(400);
        expect((response.body as ErrorBody).errorCode).toBe(
          'VALIDATION_FAILED',
        );
      }
    });

    it('keeps the layouts when an update leaves them out, and clears them on request', async () => {
      const saved = (
        await as(owner)
          .post(url('songs'), song([LOWER_THIRD]))
          .expect(201)
      ).body as LayoutSongBody;
      const sectionId = saved.sections[0]!.id;
      // A client that does not know the field sends the section without it.
      const kept = (
        await as(owner)
          .patch(url(`songs/${saved.id}`), song(undefined, sectionId))
          .expect(200)
      ).body as LayoutSongBody;
      expect(kept.sections[0]?.slideLayouts).toEqual([LOWER_THIRD]);

      const cleared = (
        await as(owner)
          .patch(url(`songs/${saved.id}`), song([], kept.sections[0]!.id))
          .expect(200)
      ).body as LayoutSongBody;
      expect(cleared.sections[0]?.slideLayouts).toEqual([]);
    });

    it('takes the layouts along when a song is copied to another church', async () => {
      const second = await createWorkspaceWithOwner(
        app,
        owner.id,
        'third-branch',
      );
      const saved = (
        await as(owner)
          .post(url('songs'), song([LOWER_THIRD]))
          .expect(201)
      ).body as LayoutSongBody;
      const copy = (
        await as(owner)
          .post(url(`songs/${saved.id}/copy`), {
            targetWorkspaceId: second.id,
          })
          .expect(201)
      ).body as LayoutSongBody;
      expect(copy.sections[0]?.slideLayouts).toEqual([LOWER_THIRD]);
    });
  });
  describe('slide shortcut keys', () => {
    interface KeySongBody {
      id: string;
      sections: Array<{ id: string; slideShortcutKeys: Array<string | null> }>;
    }
    const verse = (slideShortcutKeys?: unknown[], key = 'v1') => ({
      key,
      kind: 'verse',
      label: 'Verse 1',
      lyrics: 'One\n\nTwo',
      ...(slideShortcutKeys && { slideShortcutKeys }),
    });
    const chorus = (slideShortcutKeys?: unknown[]) => ({
      key: 'c',
      kind: 'chorus',
      label: 'Chorus',
      lyrics: 'Sing',
      ...(slideShortcutKeys && { slideShortcutKeys }),
    });
    const song = (sections: unknown[]) => ({ title: 'Keys', sections });

    it('gives a slide a shortcut key, by position, in capitals', async () => {
      const saved = (
        await as(owner)
          .post(url('songs'), song([verse(['1', null]), chorus(['c'])]))
          .expect(201)
      ).body as KeySongBody;
      expect(saved.sections.map((entry) => entry.slideShortcutKeys)).toEqual([
        ['1'],
        ['C'],
      ]);
    });

    it('refuses a key the live controls use, an unknown key, or one on two slides', async () => {
      for (const sections of [
        [verse(['B'])],
        [verse(['t'])],
        [verse(['F1'])],
        [verse(['?'])],
        [verse([1])],
        [verse(['C']), chorus(['c'])],
        [verse(['2', '2'])],
      ]) {
        const response = await as(owner)
          .post(url('songs'), song(sections))
          .expect(400);
        expect((response.body as ErrorBody).errorCode).toBe(
          'VALIDATION_FAILED',
        );
      }
    });

    it('keeps the keys when an update leaves them out, and clears them on request', async () => {
      const saved = (
        await as(owner)
          .post(url('songs'), song([verse(['V'])]))
          .expect(201)
      ).body as KeySongBody;
      const kept = (
        await as(owner)
          .patch(
            url(`songs/${saved.id}`),
            song([verse(undefined, saved.sections[0]!.id)]),
          )
          .expect(200)
      ).body as KeySongBody;
      expect(kept.sections[0]?.slideShortcutKeys).toEqual(['V']);
      const cleared = (
        await as(owner)
          .patch(
            url(`songs/${saved.id}`),
            song([verse([], kept.sections[0]!.id)]),
          )
          .expect(200)
      ).body as KeySongBody;
      expect(cleared.sections[0]?.slideShortcutKeys).toEqual([]);
    });

    it('takes the keys along when a song is copied to another church', async () => {
      const second = await createWorkspaceWithOwner(
        app,
        owner.id,
        'fourth-branch',
      );
      const saved = (
        await as(owner)
          .post(url('songs'), song([chorus(['C'])]))
          .expect(201)
      ).body as KeySongBody;
      const copy = (
        await as(owner)
          .post(url(`songs/${saved.id}/copy`), {
            targetWorkspaceId: second.id,
          })
          .expect(201)
      ).body as KeySongBody;
      expect(copy.sections[0]?.slideShortcutKeys).toEqual(['C']);
    });
  });
});

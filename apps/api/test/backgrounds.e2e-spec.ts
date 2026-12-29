import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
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

// Saved backgrounds (a colour, a gradient, an image or a video), and a song
// section's slide styles and shortcut keys. A default style's background is
// covered with default styles.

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
const DUSK = {
  name: 'Dusk',
  kind: 'gradient',
  color: '#000000',
  gradient: 'dusk',
};
const NAVY = { name: 'Navy', kind: 'solid', color: '#102030' };

describe('Backgrounds and slide styles (e2e)', () => {
  let app: INestApplication<App>;
  let owner: SeededUser;
  let staff: SeededUser;
  let stranger: SeededUser;
  let workspace: SeededWorkspace;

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
    // A church of their own: what a stranger to this one usually has.
    await createWorkspaceWithOwner(app, stranger.id, 'other-branch');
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
    it('answers a repeated create with the background it made', async () => {
      const id = randomUUID();
      const first = await createBackground({ ...NAVY, id });
      expect(first.id).toBe(id);
      expect(await createBackground({ ...NAVY, id })).toEqual(first);
      const list = await as(owner).get(url('backgrounds')).expect(200);
      expect((list.body as { data: unknown[] }).data).toHaveLength(1);
      await as(owner)
        .patch(`${url('backgrounds')}/${id}`, { id: randomUUID() })
        .expect(400);
    });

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
      // Creating is refused outright (403).
      await as(stranger).post(url('backgrounds'), NAVY).expect(403);
    });

    it('hides a deleted background from the list and from a read by id', async () => {
      const navy = await createBackground(NAVY);
      await createBackground(DUSK);
      await as(owner)
        .delete(url(`backgrounds/${navy.id}`))
        .expect(204);

      const listed = (await as(owner).get(url('backgrounds')).expect(200))
        .body as { data: BackgroundBody[]; meta: { total: number } };
      expect(listed.data.map((row) => row.name)).toEqual(['Dusk']);
      expect(listed.meta.total).toBe(1);
      const missing = await as(owner)
        .get(url(`backgrounds/${navy.id}`))
        .expect(404);
      expect((missing.body as ErrorBody).errorCode).toBe('RESOURCE_NOT_FOUND');
    });
  });

  describe('slide styles', () => {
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
    interface StyleSongBody {
      id: string;
      sections: Array<{ id: string; slideStyles: unknown[] }>;
    }
    const song = (slideStyles?: unknown[], key = 'v1') => ({
      title: 'Evening',
      sections: [
        {
          key,
          kind: 'verse',
          label: 'Verse 1',
          lyrics: 'One\n\nTwo\n\nThree',
          ...(slideStyles && { slideStyles }),
        },
      ],
    });
    it('styles a slide where it differs from the song style, by position', async () => {
      const saved = (
        await as(owner)
          .post(
            url('songs'),
            song([
              null,
              LOWER_THIRD,
              { font: 'serif', textScale: 150, textColor: '#FFCC00' },
            ]),
          )
          .expect(201)
      ).body as StyleSongBody;
      expect(saved.sections[0]?.slideStyles).toEqual([
        null,
        LOWER_THIRD,
        {
          font: 'serif',
          textScale: 150,
          textColor: '#ffcc00',
        },
      ]);
      const plain = (await as(owner).post(url('songs'), song()).expect(201))
        .body as StyleSongBody;
      expect(plain.sections[0]?.slideStyles).toEqual([]);
      // A style that sets nothing is none.
      const empty = (
        await as(owner)
          .post(url('songs'), song([{}, { textAlign: 'left' }]))
          .expect(201)
      ).body as StyleSongBody;
      expect(empty.sections[0]?.slideStyles).toEqual([
        null,
        { textAlign: 'left' },
      ]);
    });

    it('refuses a style a default style would not allow, or a background (chosen live)', async () => {
      const box = LOWER_THIRD.textBox;
      const navy = (
        (await as(owner).post(url('backgrounds'), NAVY).expect(201)).body as {
          id: string;
        }
      ).id;
      for (const style of [
        { textBox: { ...box, left: 95 } },
        { textBox: { ...box, left: 50, width: 60 } },
        { textAlign: 'justify' },
        { font: 'comic' },
        { textScale: 300 },
        { textScale: 1.5 },
        { textColor: 'red' },
        { backgroundId: navy },
        { backgroundId: 'black' },
        { opacity: 1 },
        'lower third',
      ]) {
        const response = await as(owner)
          .post(url('songs'), song([style]))
          .expect(400);
        expect((response.body as ErrorBody).errorCode).toBe(
          'VALIDATION_FAILED',
        );
      }
    });

    it('keeps the styles when an update leaves them out, and clears them on request', async () => {
      const saved = (
        await as(owner)
          .post(url('songs'), song([LOWER_THIRD]))
          .expect(201)
      ).body as StyleSongBody;
      const sectionId = saved.sections[0]!.id;
      // A client that does not know the field sends the section without it.
      const kept = (
        await as(owner)
          .patch(url(`songs/${saved.id}`), song(undefined, sectionId))
          .expect(200)
      ).body as StyleSongBody;
      expect(kept.sections[0]?.slideStyles).toEqual([LOWER_THIRD]);

      const cleared = (
        await as(owner)
          .patch(url(`songs/${saved.id}`), song([], kept.sections[0]!.id))
          .expect(200)
      ).body as StyleSongBody;
      expect(cleared.sections[0]?.slideStyles).toEqual([]);
    });

    it('takes the styles along when a song is copied', async () => {
      const second = await createWorkspaceWithOwner(
        app,
        owner.id,
        'third-branch',
      );
      const saved = (
        await as(owner)
          .post(url('songs'), song([LOWER_THIRD]))
          .expect(201)
      ).body as StyleSongBody;
      const copy = (
        await as(owner)
          .post(url(`songs/${saved.id}/copy`), {
            targetWorkspaceId: second.id,
          })
          .expect(201)
      ).body as StyleSongBody;
      expect(copy.sections[0]?.slideStyles).toEqual([LOWER_THIRD]);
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

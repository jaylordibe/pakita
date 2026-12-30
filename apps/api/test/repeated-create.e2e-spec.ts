import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaService } from '../src/prisma/prisma.service';
import { truncateAll } from './setup/db';
import {
  createRegularUser,
  createWorkspaceWithOwner,
  seedRbacCatalog,
  SeededUser,
  SeededWorkspace,
} from './setup/rbac';
import { createTestApp } from './setup/test-app';

interface CreatedBody {
  id: string;
  syncVersion: number;
}

const RESOURCES = [
  [
    'songs',
    {
      title: 'Amazing Grace',
      sections: [
        { key: 'v1', kind: 'verse', label: 'Verse 1', lyrics: 'Amazing' },
      ],
    },
  ],
  ['playlists', { name: 'Sunday', items: [] }],
  ['backgrounds', { name: 'Deep blue', kind: 'solid', color: '#102030' }],
  [
    'styles',
    {
      name: 'Evening',
      textColor: '#ffffff',
      font: 'sans',
      textScale: 100,
      textAlign: 'center',
      textBox: {
        left: 0,
        top: 0,
        width: 100,
        height: 100,
        verticalAlign: 'middle',
      },
    },
  ],
] as const;

/** A laptop that lost the reply to a create sends it again with its own id. */
describe.each(RESOURCES)('A repeated create of %s (e2e)', (resource, body) => {
  let app: INestApplication<App>;
  let owner: SeededUser;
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
    stranger = await createRegularUser(app, 'stranger@example.com');
    workspace = await createWorkspaceWithOwner(app, owner.id, 'main');
    otherWorkspace = await createWorkspaceWithOwner(app, stranger.id, 'other');
  });

  afterAll(async () => {
    await app.close();
  });

  const create = (id: string | null, user = owner, inWorkspace = workspace) =>
    request(app.getHttpServer())
      .post(`/api/workspaces/${inWorkspace.id}/${resource}`)
      .set('Authorization', `Bearer ${user.token}`)
      .send({ ...body, id });
  const list = async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/workspaces/${workspace.id}/${resource}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    return (response.body as { data: CreatedBody[] }).data;
  };

  it('answers with the first one, and makes no second', async () => {
    const id = randomUUID();
    const first = (await create(id).expect(201)).body as CreatedBody;
    const repeated = (await create(id).expect(201)).body as CreatedBody;

    expect(first.id).toBe(id);
    expect(repeated).toEqual(first);
    expect(await list()).toHaveLength(1);
  });

  it('makes one when both copies arrive together', async () => {
    const id = randomUUID();
    const responses = await Promise.all([create(id), create(id), create(id)]);

    expect(responses.map(({ status }) => status)).toEqual([201, 201, 201]);
    expect(await list()).toHaveLength(1);
  });

  it('does not bring back one deleted since', async () => {
    const id = randomUUID();
    await create(id).expect(201);
    await request(app.getHttpServer())
      .delete(`/api/workspaces/${workspace.id}/${resource}/${id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(204);

    await create(id).expect(409);
    expect(await list()).toHaveLength(0);
  });

  it('refuses an id another workspace holds, and shows nothing of it', async () => {
    const id = randomUUID();
    await create(id).expect(201);

    const refused = await create(id, stranger, otherWorkspace).expect(409);
    expect(JSON.stringify(refused.body)).not.toContain(workspace.id);
    expect(await list()).toHaveLength(1);
  });

  it('refuses an id that is not a UUID', async () => {
    await create('not-a-uuid').expect(400);
    await create(null).expect(400);
    expect(await app.get(PrismaService).auditLog.count()).toBe(0);
  });
});

describe('A repeated create of a playlist whose song is gone (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
    await truncateAll(app);
    await seedRbacCatalog(app);
  });

  afterAll(async () => {
    await app.close();
  });

  it('still answers with the first one', async () => {
    const owner = await createRegularUser(app, 'owner@example.com');
    const workspace = await createWorkspaceWithOwner(app, owner.id);
    const post = (resource: string, body: object) =>
      request(app.getHttpServer())
        .post(`/api/workspaces/${workspace.id}/${resource}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send(body);
    const song = (await post('songs', RESOURCES[0][1]).expect(201))
      .body as CreatedBody;
    const playlist = {
      id: randomUUID(),
      name: 'Sunday',
      items: [{ kind: 'song', songId: song.id }],
    };
    const first = await post('playlists', playlist).expect(201);
    await request(app.getHttpServer())
      .delete(`/api/workspaces/${workspace.id}/songs/${song.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(204);

    const repeated = await post('playlists', playlist).expect(201);
    expect(repeated.body).toEqual(first.body);
    await post('playlists', { ...playlist, id: randomUUID() }).expect(400);
  });
});

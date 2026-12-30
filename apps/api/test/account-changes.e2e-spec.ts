import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { SeededRoleName } from '../src/common/enums/seeded-role-name.enum';
import { PrismaService } from '../src/prisma/prisma.service';
import { pauseBefore, runRace } from './setup/barrier';
import { truncateAll } from './setup/db';
import {
  createPlatformAdmin,
  createRegularUser,
  createWorkspaceWithOwner,
  roleIdFor,
  seedRbacCatalog,
  SeededUser,
  TEST_PASSWORD,
} from './setup/rbac';
import { createTestApp } from './setup/test-app';

interface ErrorBody {
  errorCode: string;
}

/**
 * What a change to an account does beyond its own row: to the sessions it
 * holds, to an erasure happening at the same time, and to the audit trail.
 */
describe('Account changes (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let admin: SeededUser;
  let person: SeededUser;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await truncateAll(app);
    await seedRbacCatalog(app);
    admin = await createPlatformAdmin(app);
    person = await createRegularUser(app, 'person@example.com');
  });

  afterAll(async () => {
    await app.close();
  });

  const send = (
    user: SeededUser,
    method: 'get' | 'post' | 'patch' | 'delete',
    url: string,
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${user.token}`)
      .send(body);

  describe('an administrator’s edit', () => {
    it.each([
      ['a new email', { email: 'moved@example.com' }],
      ['deactivation', { isActive: false }],
    ])('ends every session on %s', async (_change, body) => {
      await send(person, 'get', '/api/users/me').expect(200);

      await send(admin, 'patch', `/api/users/${person.id}`, body).expect(200);

      await send(person, 'get', '/api/users/me').expect(401);
      const live = await prisma.refreshToken.count({
        where: { userId: person.id, revokedAt: null },
      });
      expect(live).toBe(0);
    });

    it('keeps the sessions when neither changed', async () => {
      await send(admin, 'patch', `/api/users/${person.id}`, {
        email: 'PERSON@example.com',
        firstName: 'Renamed',
        isActive: true,
      }).expect(200);

      await send(person, 'get', '/api/users/me').expect(200);
    });

    it('records deactivation only when it happened', async () => {
      const edit = (isActive: boolean) =>
        send(admin, 'patch', `/api/users/${person.id}`, { isActive });
      await edit(true).expect(200);
      await edit(false).expect(200);

      const entries = await prisma.auditLog.findMany({
        where: { targetUserId: person.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(entries.map(({ metadata }) => metadata)).toMatchObject([
        { isActiveChanged: false },
        { isActiveChanged: true },
      ]);
    });

    it('writes nothing into an account closed while it waited', async () => {
      const paused = pauseBefore(prisma, '$transaction');
      const { paused: edit } = await runRace(
        send(admin, 'patch', `/api/users/${person.id}`, {
          firstName: 'Written',
        }),
        paused,
        () =>
          send(person, 'post', '/api/users/me/gdpr-erase', {
            currentPassword: TEST_PASSWORD,
          }).expect(204),
      );

      expect(edit).toMatchObject({
        status: 'fulfilled',
        value: { status: 404 },
      });
      const row = await prisma.user.findUniqueOrThrow({
        where: { id: person.id },
      });
      expect(row.firstName).toBe('Deleted');
    });

    it.each(['email', 'username', 'firstName', 'lastName', 'isActive'])(
      'refuses null for %s (400, not 500)',
      async (field) => {
        await send(admin, 'patch', `/api/users/${person.id}`, {
          [field]: null,
        }).expect(400);
      },
    );
  });

  describe('a person’s own edit', () => {
    it.each(['firstName', 'lastName'])(
      'refuses null for %s (400, not 500)',
      async (field) => {
        await send(person, 'patch', '/api/users/me', {
          [field]: null,
        }).expect(400);
      },
    );

    it('refuses a username change that names none (400, not 500)', async () => {
      await send(person, 'patch', '/api/users/me/username', {}).expect(400);
      await send(person, 'patch', '/api/users/me/username', {
        username: null,
      }).expect(400);
    });

    it('keeps the birthday that was sent, whatever its time or offset', async () => {
      const birthdayAfter = async (birthday: unknown) => {
        const response = await send(person, 'patch', '/api/users/me', {
          birthday,
        }).expect(200);
        return (response.body as { birthday: string | null }).birthday;
      };
      expect(await birthdayAfter('1990-05-17')).toMatch(/^1990-05-17/);
      expect(await birthdayAfter('1991-05-17T00:30:00+08:00')).toMatch(
        /^1991-05-17/,
      );
      expect(await birthdayAfter(null)).toBeNull();
      for (const birthday of [1990, '1990', '1990-W20-4', '1990-02-31']) {
        await send(person, 'patch', '/api/users/me', { birthday }).expect(400);
      }
    });

    it('does not rename an account closed while it waited', async () => {
      const paused = pauseBefore(prisma, '$transaction');
      const { paused: rename } = await runRace(
        send(person, 'patch', '/api/users/me/username', {
          username: 'taken-back',
        }),
        paused,
        () => send(admin, 'delete', `/api/users/${person.id}`).expect(204),
      );

      expect(rename).toMatchObject({
        status: 'fulfilled',
        value: { status: 404 },
      });
      const row = await prisma.user.findUniqueOrThrow({
        where: { id: person.id },
      });
      expect(row.username).not.toBe('taken-back');
    });
  });

  describe('closing an account', () => {
    it('needs the current password', async () => {
      await send(person, 'delete', '/api/users/me').expect(400);
      const response = await send(person, 'delete', '/api/users/me', {
        currentPassword: 'not-the-password-1',
      }).expect(401);
      expect((response.body as ErrorBody).errorCode).toBe(
        'CURRENT_PASSWORD_INCORRECT',
      );
      await send(person, 'get', '/api/users/me').expect(200);

      await send(person, 'delete', '/api/users/me', {
        currentPassword: TEST_PASSWORD,
      }).expect(204);
      await send(person, 'get', '/api/users/me').expect(401);
    });

    it.each([
      ['closing', 'delete', '/api/users/me'],
      ['erasing', 'post', '/api/users/me/gdpr-erase'],
    ] as const)(
      '%s refuses a password replaced while it waited',
      async (_, method, path) => {
        const paused = pauseBefore(prisma, '$transaction');
        const { paused: closing } = await runRace(
          send(person, method, path, { currentPassword: TEST_PASSWORD }),
          paused,
          () =>
            prisma.user.update({
              where: { id: person.id },
              data: { password: 'another-hash' },
            }),
        );
        expect(closing).toMatchObject({ value: { status: 401 } });
        expect(
          await prisma.user.findUniqueOrThrow({ where: { id: person.id } }),
        ).toMatchObject({ deletedAt: null });
      },
    );

    it('erases the person’s devices, and their address from the audit trail', async () => {
      const owner = await createRegularUser(app, 'owner@example.com');
      const workspace = await createWorkspaceWithOwner(app, owner.id);
      const memberships = `/api/workspaces/${workspace.id}/memberships`;
      const joined = await send(owner, 'post', memberships, {
        email: person.email,
        roleId: await roleIdFor(app, SeededRoleName.WORKSPACE_STAFF),
      }).expect(201);
      await send(
        owner,
        'delete',
        `${memberships}/${(joined.body as { id: string }).id}`,
      ).expect(204);
      await send(admin, 'patch', `/api/users/${person.id}`, {
        email: 'moved@example.com',
      }).expect(200);
      await prisma.deviceToken.create({
        data: {
          userId: person.id,
          token: 'device-token-of-person',
          appPlatform: 'mobile',
          deviceType: 'phone',
          deviceOs: 'ios',
          deviceOsVersion: '19',
        },
      });
      const auditedFor = async () =>
        JSON.stringify(
          await prisma.auditLog.findMany({
            where: { targetUserId: person.id },
            select: { metadata: true },
          }),
        );
      expect(await auditedFor()).toContain('moved@example.com');
      expect(await auditedFor()).toContain('"lastName":');
      const entriesBefore = await prisma.auditLog.count();

      const signIn = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ identifier: 'moved@example.com', password: TEST_PASSWORD })
        .expect(200);
      await request(app.getHttpServer())
        .post('/api/users/me/gdpr-erase')
        .set(
          'Authorization',
          `Bearer ${(signIn.body as { accessToken: string }).accessToken}`,
        )
        .send({ currentPassword: TEST_PASSWORD })
        .expect(204);

      const audited = await auditedFor();
      expect(audited).not.toContain('moved@example.com');
      expect(audited).not.toContain('person@example.com');
      expect(audited).not.toContain('"lastName":');
      expect(await prisma.auditLog.count()).toBeGreaterThan(entriesBefore);
      expect(await prisma.deviceToken.count()).toBe(0);
    });
  });
});

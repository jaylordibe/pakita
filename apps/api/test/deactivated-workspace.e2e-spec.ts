import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { SeededRoleName } from '../src/common/enums/seeded-role-name.enum';
import { PermissionLoaderService } from '../src/modules/authorization/permission-loader.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { pauseAfter, pauseBefore, runRace } from './setup/barrier';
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

/** `isActive: false` withdraws every member's access; the roster stays. */
describe('A deactivated workspace (e2e)', () => {
  let app: INestApplication<App>;
  let admin: SeededUser;
  let owner: SeededUser;
  let staff: SeededUser;
  let workspace: SeededWorkspace;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await truncateAll(app);
    await seedRbacCatalog(app);
    admin = await createPlatformAdmin(app);
    owner = await createRegularUser(app, 'owner@example.com');
    staff = await createRegularUser(app, 'staff@example.com');
    workspace = await createWorkspaceWithOwner(app, owner.id);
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

  const songsAs = (user: SeededUser) =>
    request(app.getHttpServer())
      .get(`/api/workspaces/${workspace.id}/songs`)
      .set('Authorization', `Bearer ${user.token}`);
  const syncAs = (user: SeededUser) =>
    request(app.getHttpServer())
      .get(`/api/workspaces/${workspace.id}/sync/changes?cursor=0`)
      .set('Authorization', `Bearer ${user.token}`);
  const updateWorkspace = (user: SeededUser, body: object) =>
    request(app.getHttpServer())
      .patch(`/api/workspaces/${workspace.id}`)
      .set('Authorization', `Bearer ${user.token}`)
      .send(body);

  it('shuts out every member at once, and lets them back in when reactivated', async () => {
    // Read first, so the members' grants are cached before the change.
    await songsAs(owner).expect(200);
    await songsAs(staff).expect(200);

    await updateWorkspace(admin, { isActive: false }).expect(200);
    await songsAs(owner).expect(404);
    await songsAs(staff).expect(404);
    await syncAs(staff).expect(404);
    await updateWorkspace(owner, { isActive: true }).expect(404);

    await updateWorkspace(admin, { isActive: true }).expect(200);
    await songsAs(owner).expect(200);
    await syncAs(staff).expect(200);
  });

  it('takes the authority to delete the workspace, not to edit it', async () => {
    const members = await Promise.all(
      (
        [
          SeededRoleName.WORKSPACE_ADMIN,
          SeededRoleName.WORKSPACE_MANAGER,
        ] as const
      ).map(async (roleName) => {
        const member = await createRegularUser(app, `${roleName}@example.com`);
        await addMembership(app, workspace.id, member.id, roleName);
        return member;
      }),
    );
    for (const member of members) {
      await updateWorkspace(member, { isActive: false }).expect(403);
      // Unchanged, or not named at all: still an edit of the profile.
      await updateWorkspace(member, {
        name: 'Renamed',
        isActive: true,
      }).expect(200);
    }
    await songsAs(owner).expect(200);

    await updateWorkspace(owner, { isActive: false }).expect(200);
    await songsAs(owner).expect(404);
  });

  it('shuts out someone who joined while it was being deactivated', async () => {
    const newcomer = await createRegularUser(app, 'newcomer@example.com');
    const paused = pauseBefore(app.get(PrismaService), '$transaction');
    const outcome = await runRace(
      updateWorkspace(admin, { isActive: false }),
      paused,
      async () => {
        await addMembership(
          app,
          workspace.id,
          newcomer.id,
          SeededRoleName.WORKSPACE_STAFF,
        );
        // Their grants are cached before the deactivation carries on.
        await songsAs(newcomer).expect(200);
      },
    );
    expect(outcome.racer.status).toBe('fulfilled');
    expect(outcome.paused).toMatchObject({ value: { status: 200 } });
    await songsAs(newcomer).expect(404);
  });

  it('audits the change', async () => {
    await updateWorkspace(admin, { isActive: false }).expect(200);
    const entry = await app.get(PrismaService).auditLog.findFirstOrThrow({
      where: { metadata: { path: ['isActive'], equals: false } },
    });
    expect(entry.actorId).toBe(admin.id);
  });

  it('never names someone who only renamed it meanwhile', async () => {
    const paused = pauseBefore(app.get(PrismaService), '$transaction');
    const outcome = await runRace(
      updateWorkspace(owner, { name: 'Renamed' }),
      paused,
      () => updateWorkspace(admin, { isActive: false }).expect(200),
    );
    expect(outcome.racer.status).toBe('fulfilled');
    expect(outcome.paused).toMatchObject({ value: { status: 200 } });
    const entries = await app.get(PrismaService).auditLog.findMany({
      where: { metadata: { path: ['isActive'], equals: false } },
    });
    expect(entries.map(({ actorId }) => actorId)).toEqual([admin.id]);
  });

  it.each(['name', 'slug', 'isActive'])(
    'refuses null for %s (400, not 500)',
    async (field) => {
      await updateWorkspace(owner, { [field]: null }).expect(400);
    },
  );

  it('never caches grants read before a withdrawal under the version after it', async () => {
    const loader = app.get(PermissionLoaderService);
    // Read from the database, not stored yet: the withdrawal lands in between.
    const paused = pauseAfter(loader, 'loadGrantsFromDatabase');
    const overtaken = songsAs(staff);
    const settled = Promise.allSettled([overtaken]);
    try {
      await paused.reached;
      await app.get(PrismaService).workspaceMembership.updateMany({
        where: { userId: staff.id },
        data: { status: 'suspended' },
      });
      await loader.invalidateUser(staff.id);
      paused.release();
      await settled;
    } finally {
      paused.restore();
    }

    await songsAs(staff).expect(404);
  });
});

import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types';
import { upsertSeedUser } from '../prisma/account-seeder';
import { SeededRoleName } from '../src/common/enums/seeded-role-name.enum';
import { RefreshTokenRetentionHandler } from '../src/modules/auth/refresh-token-retention.handler';
import { OAuthPayloadRetentionHandler } from '../src/modules/mcp-oauth/oauth-payload-retention.handler';
import { PrismaService } from '../src/prisma/prisma.service';
import { truncateAll } from './setup/db';
import {
  createRegularUser,
  seedRbacCatalog,
  TEST_PASSWORD,
} from './setup/rbac';
import { createTestApp } from './setup/test-app';

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;
const daysFromNow = (days: number) =>
  new Date(Date.now() + days * DAY_MILLISECONDS);

/** Work no request does: the retention sweep, and seeding an account. */
describe('Retention and seeding (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await truncateAll(app);
    await seedRbacCatalog(app);
  });

  afterAll(async () => {
    await app.close();
  });

  it('forgets an MCP client only once it is old and nothing it was granted remains', async () => {
    const client = (id: string, registeredDaysAgo: number) => ({
      model: 'Client',
      id,
      payload: { client_id: id },
      createdAt: daysFromNow(-registeredDaysAgo),
    });
    await prisma.oAuthPayload.createMany({
      data: [
        client('new', 29),
        client('unused', 31),
        client('in-use', 400),
        client('expired-only', 400),
        client('signing-in', 400),
        {
          model: 'Interaction',
          id: 'sign-in',
          payload: { params: { client_id: 'signing-in' } },
          expiresAt: daysFromNow(1),
        },
        {
          model: 'RefreshToken',
          id: 'live',
          payload: { clientId: 'in-use' },
          expiresAt: daysFromNow(1),
        },
        {
          model: 'RefreshToken',
          id: 'expired',
          payload: { clientId: 'expired-only' },
          expiresAt: daysFromNow(-1),
        },
      ],
    });

    await app.get(OAuthPayloadRetentionHandler).runOnce();

    const kept = await prisma.oAuthPayload.findMany({ orderBy: { id: 'asc' } });
    expect(kept.map(({ id }) => id)).toEqual([
      'in-use',
      'live',
      'new',
      'sign-in',
      'signing-in',
    ]);
  });

  it('deletes expired refresh tokens, and keeps a revoked one until it expires', async () => {
    const { id: userId } = await createRegularUser(app, 'sessions@example.com');
    const token = (tokenHash: string, expiresAt: Date, revokedAt?: Date) => ({
      userId,
      familyId: randomUUID(),
      tokenHash,
      expiresAt,
      revokedAt,
    });
    await prisma.refreshToken.createMany({
      data: [
        token('live', daysFromNow(1)),
        // What makes a stolen, already used token recognisable.
        token('revoked', daysFromNow(1), new Date()),
        token('expired', daysFromNow(-1)),
      ],
    });

    await app.get(RefreshTokenRetentionHandler).runOnce();

    const kept = await prisma.refreshToken.findMany({
      where: { userId, tokenHash: { in: ['live', 'revoked', 'expired'] } },
      orderBy: { tokenHash: 'asc' },
    });
    expect(kept.map(({ tokenHash }) => tokenHash)).toEqual(['live', 'revoked']);
  });

  it('seeds the live account of an address a deleted account also held', async () => {
    const email = 'seeded@example.com';
    const deleted = await createRegularUser(app, email);
    await prisma.user.update({
      where: { id: deleted.id },
      data: { deletedAt: new Date() },
    });
    const live = await createRegularUser(app, email);

    await upsertSeedUser(prisma, {
      label: 'engineer',
      email,
      password: TEST_PASSWORD,
      firstName: 'Seeded',
      lastName: 'Person',
      platformRoles: [SeededRoleName.PLATFORM_ENGINEER],
    });

    const holders = await prisma.userRole.findMany({
      select: { userId: true },
    });
    expect(holders).toEqual([{ userId: live.id }]);
  });
});

import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaService } from '../src/prisma/prisma.service';
import { truncateAll } from './setup/db';
import { createUser, seedRbacCatalog } from './setup/rbac';
import { createTestApp } from './setup/test-app';
import { firstElement } from './setup/elements';

const PASSWORD = 'correct-horse-battery-1';

interface TokenPair {
  accessToken: string;
  refreshToken: string;
}
interface ErrorBody {
  errorCode: string;
}

/**
 * Refresh-token rotation and replay detection.
 *
 * The contract these specs pin down, in one sentence: a refresh token is
 * single-use, and using one again is treated as theft, unless it can only be a
 * client whose reply was lost (within a minute, the replacement never used).
 * The second part is the part worth testing hardest — it is the only mechanism
 * that limits how long a stolen token stays useful, and it is invisible in
 * ordinary happy-path traffic, so nothing else would notice it regressing.
 */
describe('Auth refresh tokens (e2e)', () => {
  let app: INestApplication<App>;

  // An account with no session yet: these tests count refresh rows, so the
  // fixture's own session (createUser signs one in) is ended first.
  const createRegularUser = async (email: string): Promise<void> => {
    const { id } = await createUser(app, { email, firstName: 'Refresh' });
    await app.get(PrismaService).refreshToken.deleteMany({
      where: { userId: id },
    });
  };

  const login = async (email: string): Promise<TokenPair> => {
    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier: email, password: PASSWORD })
      .expect(200);
    return response.body as TokenPair;
  };

  const refresh = (refreshToken: string) =>
    request(app.getHttpServer())
      .post('/api/auth/refresh')
      .send({ refreshToken });

  const signedInUser = async (
    email = 'refresh@example.com',
  ): Promise<TokenPair> => {
    await createRegularUser(email);
    return login(email);
  };

  /** Moves every token's history back, as if this much time had passed. */
  const passTime = async (milliseconds: number): Promise<void> => {
    const { refreshToken } = app.get(PrismaService);
    for (const row of await refreshToken.findMany()) {
      const earlier = (date: Date) => new Date(date.getTime() - milliseconds);
      await refreshToken.update({
        where: { id: row.id },
        data: {
          createdAt: earlier(row.createdAt),
          consumedAt: row.consumedAt && earlier(row.consumedAt),
        },
      });
    }
  };
  /** Past the time in which a lost reply may be asked for again. */
  const passLostReplyWindow = () => passTime(61_000);

  const countLiveTokens = () =>
    app.get(PrismaService).refreshToken.count({
      where: { revokedAt: null, consumedAt: null },
    });
  const countReplaysRecorded = () =>
    app.get(PrismaService).auditLog.count({
      where: { action: 'auth.refresh_token.replay_detected' },
    });

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await truncateAll(app);
    await seedRbacCatalog(app);
  });

  afterAll(async () => {
    await app.close();
  });

  // ── issue ────────────────────────────────────────────────────────────────

  it('login issues an access token AND a refresh token', async () => {
    const tokens = await signedInUser();

    expect(typeof tokens.accessToken).toBe('string');
    expect(typeof tokens.refreshToken).toBe('string');
    expect(tokens.refreshToken.length).toBeGreaterThan(20);
  });

  // The token is the credential; the database must hold only a digest of it,
  // so that reading the table does not hand over usable sessions.
  it('stores only a hash of the refresh token, never the token itself', async () => {
    const tokens = await signedInUser();

    const prisma = app.get(PrismaService);
    const stored = await prisma.refreshToken.findMany({
      select: { tokenHash: true },
    });
    expect(stored).toHaveLength(1);
    const storedToken = firstElement(stored, 'stored refresh token');
    expect(storedToken.tokenHash).not.toBe(tokens.refreshToken);
    // SHA-256, hex-encoded.
    expect(storedToken.tokenHash).toMatch(/^[a-f0-9]{64}$/);
  });

  // ── rotation ─────────────────────────────────────────────────────────────

  it('exchanges a refresh token for a NEW pair', async () => {
    const tokens = await signedInUser();

    const response = await refresh(tokens.refreshToken).expect(200);
    const renewed = response.body as TokenPair;

    expect(renewed.accessToken).toBeTruthy();
    expect(renewed.refreshToken).not.toBe(tokens.refreshToken);
    expect(response.body.expiresIn).toEqual(expect.any(Number));
    expect(response.body.expiresIn).toBeGreaterThan(0);
  });

  it('issues an access token that actually authenticates', async () => {
    const tokens = await signedInUser();
    const response = await refresh(tokens.refreshToken).expect(200);

    await request(app.getHttpServer())
      .get('/api/users/me')
      .set(
        'Authorization',
        `Bearer ${(response.body as TokenPair).accessToken}`,
      )
      .expect(200);
  });

  it('retires the old refresh token on exchange', async () => {
    const tokens = await signedInUser();
    await refresh(tokens.refreshToken).expect(200);
    await passLostReplyWindow();

    const replay = await refresh(tokens.refreshToken).expect(401);
    expect((replay.body as ErrorBody).errorCode).toBe('REFRESH_TOKEN_INVALID');
  });

  // ── a lost reply ─────────────────────────────────────────────────────────

  // The server exchanged the token, and the answer never arrived (the network
  // dropped): the client can only try again with the token it still has.
  it('repeats an exchange whose reply was lost, and retires the reply nobody received', async () => {
    const tokens = await signedInUser();
    const lost = (await refresh(tokens.refreshToken).expect(200))
      .body as TokenPair;

    const second = (await refresh(tokens.refreshToken).expect(200))
      .body as TokenPair;
    const third = (await refresh(tokens.refreshToken).expect(200))
      .body as TokenPair;
    expect(
      new Set([lost, second, third].map((pair) => pair.refreshToken)).size,
    ).toBe(3);

    // One live token, however often it was repeated: the last one received.
    expect(await countLiveTokens()).toBe(1);
    await refresh(third.refreshToken).expect(200);
    expect(await countReplaysRecorded()).toBe(0);
  });

  it('does not extend the window by using it', async () => {
    const tokens = await signedInUser();
    await refresh(tokens.refreshToken).expect(200);
    await passTime(40_000);
    await refresh(tokens.refreshToken).expect(200);
    await passTime(40_000);
    await refresh(tokens.refreshToken).expect(401);
    expect(await countLiveTokens()).toBe(0);
  });

  it('ends the session when both the repeated exchange and the first are used', async () => {
    const tokens = await signedInUser();
    const received = (await refresh(tokens.refreshToken).expect(200))
      .body as TokenPair;
    // Someone holding a copy of the old token uses the window…
    const stolen = (await refresh(tokens.refreshToken).expect(200))
      .body as TokenPair;

    // …and the real client's next refresh presents what it received.
    await refresh(received.refreshToken).expect(401);
    await refresh(stolen.refreshToken).expect(401);
    expect(await countLiveTokens()).toBe(0);
    expect(await countReplaysRecorded()).toBeGreaterThan(0);
  });

  it('treats a repeat as replay once the replacement has been used', async () => {
    const tokens = await signedInUser();
    const renewed = (await refresh(tokens.refreshToken).expect(200))
      .body as TokenPair;
    await refresh(renewed.refreshToken).expect(200);

    await refresh(tokens.refreshToken).expect(401);
    expect(await countLiveTokens()).toBe(0);
    expect(await countReplaysRecorded()).toBe(1);
  });

  it('never revives a session that was ended, inside the window or not', async () => {
    const tokens = await signedInUser();
    const renewed = (await refresh(tokens.refreshToken).expect(200))
      .body as TokenPair;
    await request(app.getHttpServer())
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${renewed.accessToken}`)
      .send({ refreshToken: renewed.refreshToken })
      .expect(204);

    await refresh(tokens.refreshToken).expect(401);
    await refresh(renewed.refreshToken).expect(401);
    expect(await countLiveTokens()).toBe(0);
  });

  // ── replay detection ─────────────────────────────────────────────────────

  /**
   * The reason rotation exists.
   *
   * A correct client discards a refresh token once it has the new one, so a
   * later presentation means the token was captured. The server cannot tell
   * which presenter is the thief, so it trusts neither and ends the whole
   * chain — including the token it handed out to the legitimate client.
   * Signing the real user out is the intended cost; the alternative is an
   * attacker holding an indefinitely renewable session.
   */
  it('revokes the ENTIRE session family when a consumed token is replayed', async () => {
    const tokens = await signedInUser();
    const renewed = (await refresh(tokens.refreshToken).expect(200))
      .body as TokenPair;
    await passLostReplyWindow();

    // The attacker replays the token they captured.
    await refresh(tokens.refreshToken).expect(401);

    // …and the legitimate client's brand-new token is dead too.
    const legitimate = await refresh(renewed.refreshToken).expect(401);
    expect((legitimate.body as ErrorBody).errorCode).toBe(
      'REFRESH_TOKEN_INVALID',
    );
  });

  it('decides a CONCURRENT double-exchange as it does a sequential one', async () => {
    // The case a sequential test cannot reach: both requests look the token up
    // before either has consumed it. The family lock decides them one after
    // the other, so the second is a repeated exchange like any other — it
    // retires the first one's reply, and never leaves two live tokens.
    const tokens = await signedInUser();

    const pairs = (
      await Promise.all([
        refresh(tokens.refreshToken).expect(200),
        refresh(tokens.refreshToken).expect(200),
      ])
    ).map((response) => response.body as TokenPair);
    expect(await countLiveTokens()).toBe(1);

    // Both replies being used is the theft: whichever comes second ends the
    // session for both, and leaves a trace for whoever investigates it.
    for (const { refreshToken } of pairs) await refresh(refreshToken);
    expect(await countLiveTokens()).toBe(0);
    expect(await countReplaysRecorded()).toBeGreaterThan(0);
  });

  it('records the replay in the audit trail', async () => {
    const tokens = await signedInUser();
    await refresh(tokens.refreshToken).expect(200);
    await passLostReplyWindow();
    await refresh(tokens.refreshToken).expect(401);

    expect(await countReplaysRecorded()).toBe(1);
  });

  // ── rejection paths ──────────────────────────────────────────────────────

  // One code for unknown / expired / consumed / revoked. Distinguishing them
  // would confirm to a caller that a token it holds is genuine.
  it('rejects an unknown refresh token', async () => {
    await signedInUser();
    const response = await refresh('a'.repeat(43)).expect(401);
    expect((response.body as ErrorBody).errorCode).toBe(
      'REFRESH_TOKEN_INVALID',
    );
  });

  it('rejects an expired refresh token', async () => {
    const tokens = await signedInUser();
    const prisma = app.get(PrismaService);
    await prisma.refreshToken.updateMany({
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    await refresh(tokens.refreshToken).expect(401);
  });

  it('rejects a refresh token belonging to a deactivated account', async () => {
    const tokens = await signedInUser();
    const prisma = app.get(PrismaService);
    const user = await prisma.user.findFirstOrThrow({
      where: { email: 'refresh@example.com' },
    });
    await prisma.user.update({
      where: { id: user.id },
      data: { isActive: false },
    });

    await refresh(tokens.refreshToken).expect(401);
  });

  // A deactivated account must not merely fail once — the whole chain closes,
  // so nothing is left that would spring back to life if the account were
  // reactivated later.
  it('revokes every session when a deactivated account attempts refresh', async () => {
    const tokens = await signedInUser();
    const prisma = app.get(PrismaService);
    const user = await prisma.user.findFirstOrThrow({
      where: { email: 'refresh@example.com' },
    });
    await prisma.user.update({
      where: { id: user.id },
      data: { isActive: false },
    });
    await refresh(tokens.refreshToken).expect(401);

    const live = await prisma.refreshToken.count({
      where: { userId: user.id, revokedAt: null },
    });
    expect(live).toBe(0);
  });

  // ── logout ───────────────────────────────────────────────────────────────

  // Blocklisting the access token alone would be theatre: the client would
  // still hold a refresh token able to mint a replacement seconds later.
  it('logout revokes the refresh chain, not just the access token', async () => {
    const tokens = await signedInUser();

    await request(app.getHttpServer())
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({ refreshToken: tokens.refreshToken })
      .expect(204);

    await refresh(tokens.refreshToken).expect(401);
  });

  describe('logout with the refresh token as its only credential', () => {
    const logout = (refreshToken: string, accessToken?: string) => {
      const pending = request(app.getHttpServer()).post('/api/auth/logout');
      if (accessToken) {
        void pending.set('Authorization', `Bearer ${accessToken}`);
      }
      return pending.send({ refreshToken });
    };
    const signOutsRecorded = () =>
      app
        .get(PrismaService)
        .auditLog.findMany({ where: { action: 'auth.logout' } });

    it('ends that session, on that device only, and records who', async () => {
      const tokens = await signedInUser();
      const otherDevice = await login('refresh@example.com');

      await logout(tokens.refreshToken).expect(204);

      await refresh(tokens.refreshToken).expect(401);
      await refresh(otherDevice.refreshToken).expect(200);
      const { id } = await app
        .get(PrismaService)
        .user.findFirstOrThrow({ where: { email: 'refresh@example.com' } });
      expect(await signOutsRecorded()).toMatchObject([
        { actorId: id, targetUserId: id },
      ]);
    });

    it('ends it although the access token beside it has expired or is not one', async () => {
      const expired = app
        .get(JwtService)
        .sign({ sub: 'anyone' }, { expiresIn: -60 });
      await createRegularUser('refresh@example.com');
      for (const accessToken of [expired, 'not-a-token']) {
        const tokens = await login('refresh@example.com');
        await logout(tokens.refreshToken, accessToken).expect(204);
        await refresh(tokens.refreshToken).expect(401);
      }
    });

    it('answers an unknown or already ended one alike, and records nothing', async () => {
      const tokens = await signedInUser();
      await logout(tokens.refreshToken).expect(204);

      const ended = await logout(tokens.refreshToken).expect(204);
      const unknown = await logout('x'.repeat(43)).expect(204);

      expect(ended.body).toEqual(unknown.body);
      expect(await signOutsRecorded()).toHaveLength(1);
    });

    it('records each account it signed out, once', async () => {
      const first = await signedInUser('first@example.com');
      const second = await signedInUser('second@example.com');

      await logout(second.refreshToken, first.accessToken).expect(204);
      await logout(second.refreshToken, first.accessToken).expect(204);

      const { user } = app.get(PrismaService);
      const people = await user.findMany({
        where: { email: { in: ['first@example.com', 'second@example.com'] } },
      });
      const recorded = (await signOutsRecorded()).map((entry) => entry.actorId);
      expect(recorded.sort()).toEqual(people.map(({ id }) => id).sort());
    });

    it('refuses a sign-out that presents no credential', async () => {
      const expired = app
        .get(JwtService)
        .sign({ sub: 'anyone' }, { expiresIn: -60 });
      const without = (accessToken?: string) => {
        const pending = request(app.getHttpServer()).post('/api/auth/logout');
        if (accessToken) {
          void pending.set('Authorization', `Bearer ${accessToken}`);
        }
        return pending.send({}).expect(401);
      };
      const codes = [
        await without(),
        await without(expired),
        await without('not-a-token'),
      ].map((response) => (response.body as ErrorBody).errorCode);
      expect(codes).toEqual([
        'TOKEN_MISSING',
        'TOKEN_EXPIRED',
        'TOKEN_INVALID',
      ]);
    });
  });

  it('logout still succeeds when the client omits its refresh token', async () => {
    const tokens = await signedInUser();

    await request(app.getHttpServer())
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({})
      .expect(204);
  });

  // `passwordChangedAt` only invalidates stateless ACCESS tokens via their
  // `iat`. Refresh tokens are rows and carry no `iat`, so logout-all has to
  // revoke them explicitly or "sign me out everywhere" would leave every
  // device able to mint new access tokens.
  it('logout-all revokes refresh tokens on every device', async () => {
    await createRegularUser('multi@example.com');
    const firstDevice = await login('multi@example.com');
    const secondDevice = await login('multi@example.com');

    await request(app.getHttpServer())
      .post('/api/auth/logout-all')
      .set('Authorization', `Bearer ${firstDevice.accessToken}`)
      .expect(204);

    await refresh(firstDevice.refreshToken).expect(401);
    await refresh(secondDevice.refreshToken).expect(401);
  });

  // Two sign-ins are two independent chains. A replay on one must not sign the
  // user out of the other, or a single compromised device would take down every
  // session the user has.
  it('keeps separate logins in separate families', async () => {
    await createRegularUser('multi@example.com');
    const firstDevice = await login('multi@example.com');
    const secondDevice = await login('multi@example.com');

    await refresh(firstDevice.refreshToken).expect(200);
    await passLostReplyWindow();
    await refresh(firstDevice.refreshToken).expect(401);

    // The other device is untouched.
    await refresh(secondDevice.refreshToken).expect(200);
  });

  // ── why an access token was refused ──────────────────────────────────────

  it('says whether an access token expired, is missing, or is not one', async () => {
    const tokens = await signedInUser();
    const jwtService = app.get(JwtService);
    const { sub } = jwtService.decode<{ sub: string }>(tokens.accessToken);
    const reasonFor = async (authorization?: string) => {
      const call = request(app.getHttpServer()).get('/api/users/me');
      if (authorization) call.set('Authorization', authorization);
      return ((await call.expect(401)).body as ErrorBody).errorCode;
    };

    const expired = jwtService.sign({ sub }, { expiresIn: -10 });
    expect(await reasonFor(`Bearer ${expired}`)).toBe('TOKEN_EXPIRED');
    expect(await reasonFor()).toBe('TOKEN_MISSING');
    expect(await reasonFor('Bearer not-a-token')).toBe('TOKEN_INVALID');
    expect(await reasonFor(`Bearer ${tokens.accessToken}x`)).toBe(
      'TOKEN_INVALID',
    );
  });
});

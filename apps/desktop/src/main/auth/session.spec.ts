import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { ApiClient } from '../api/api-client';
import { CredentialStore, type SecretEncryption } from './credential-store';
import { Session, SignInRequiredError } from './session';

const keychain: SecretEncryption = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (plainText) => Buffer.from(plainText, 'utf8'),
  decryptStringAsync: async (encrypted) => ({
    result: encrypted.toString('utf8'),
    shouldReEncrypt: false,
  }),
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const tokens = (generation: number) => ({
  accessToken: `access-${generation}`,
  refreshToken: `refresh-${generation}`,
  expiresIn: 900,
  user: {
    id: signedInUserId,
    email: 'operator@example.org',
    firstName: 'Ann',
    lastName: 'Operator',
    isPasswordChangeRequired: generation === 1 && isFirstPasswordChosen,
  },
});

/** Who the server's answers are about. */
let signedInUserId = 'user-1';

// Whether the account's first session is on a password an administrator chose.
let isFirstPasswordChosen = false;

/** A tiny fake server: login, rotating refresh, and one protected route. */
function fakeServer() {
  const state = {
    generation: 1,
    refreshCalls: 0,
    expiredAccessTokens: new Set<string>(),
    isSessionRevoked: false,
    passwordChanges: [] as Array<Record<string, unknown>>,
    /** The device tokens each sign-in presented. */
    presentedDeviceTokens: [] as unknown[],
    signIns: 0,
    /** When set, a refresh waits for it before answering. */
    refreshGate: null as Promise<void> | null,
    /** When set, the protected route waits for it before answering. */
    protectedGate: null as Promise<void> | null,
    /** The access tokens the protected route was called with. */
    protectedTokens: [] as string[],
    loggedOutTokens: [] as string[],
    /** When set, every sign-in is refused (a wrong password). */
    isLoginRefused: false,
    /** Why an access token in `expiredAccessTokens` is refused. */
    refusalCode: 'TOKEN_EXPIRED',
  };
  const fetchFunction = async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = (init?.body ? JSON.parse(String(init.body)) : {}) as {
      refreshToken?: string;
    } & Record<string, unknown>;
    if (path === '/api/auth/login') {
      if (state.isLoginRefused) {
        return json(401, { errorCode: 'INVALID_CREDENTIALS' });
      }
      state.presentedDeviceTokens.push(body.deviceTokens);
      state.signIns += 1;
      return json(200, {
        ...tokens(state.generation),
        deviceToken: `device-${state.signIns}`,
      });
    }
    if (path === '/api/users/me/password') {
      state.passwordChanges.push(body);
      // The server ends every session and returns a fresh one.
      state.generation += 1;
      return json(200, tokens(state.generation));
    }
    if (path === '/api/auth/logout') {
      state.loggedOutTokens.push(body.refreshToken ?? '');
      return new Response(null, { status: 204 });
    }
    if (path === '/api/auth/refresh') {
      state.refreshCalls += 1;
      if (state.refreshGate) await state.refreshGate;
      if (
        state.isSessionRevoked ||
        body.refreshToken !== `refresh-${state.generation}`
      ) {
        return json(401, { errorCode: 'REFRESH_TOKEN_INVALID' });
      }
      state.generation += 1;
      return json(200, tokens(state.generation));
    }
    if (path === '/api/protected') {
      const token = headers.Authorization?.replace('Bearer ', '') ?? '';
      state.protectedTokens.push(token);
      if (state.protectedGate) await state.protectedGate;
      if (state.expiredAccessTokens.has(token)) {
        return json(401, { errorCode: state.refusalCode });
      }
      return json(200, { token });
    }
    return json(404, { errorCode: 'RESOURCE_NOT_FOUND' });
  };
  return { state, fetchFunction };
}

const protectedRequest = {
  method: 'GET' as const,
  path: '/api/protected',
  schema: z.object({ token: z.string() }),
};

describe('Session', () => {
  let directory: string;
  let server: ReturnType<typeof fakeServer>;
  let store: CredentialStore;
  let session: Session;

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), 'pakita-session-'));
    server = fakeServer();
    store = new CredentialStore(directory, keychain);
    session = await Session.restore(
      new ApiClient('https://pakita.example.org', server.fetchFunction),
      store,
      null,
    );
  });
  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it('signs in and remembers the account', async () => {
    const account = await session.signIn('operator', 'secret');

    expect(account).toEqual({
      origin: 'https://pakita.example.org',
      userId: 'user-1',
      email: 'operator@example.org',
      displayName: 'Ann Operator',
      isPasswordChangeRequired: false,
    });
    await expect(store.loadRefreshToken()).resolves.toBe('refresh-1');
    expect(session.isSignedIn).toBe(true);
    await expect(session.request(protectedRequest)).resolves.toEqual({
      token: 'access-1',
    });
  });

  it('sends the device token an earlier sign-in was given, even after sign-out', async () => {
    await session.signIn('operator', 'secret');
    session.signOut();
    await session.signIn('operator', 'secret');

    expect(server.state.presentedDeviceTokens).toEqual([[], ['device-1']]);
  });

  it.each([
    ['nothing arrived', () => Promise.reject(new Error('net::ERR_RESET'))],
    [
      'a proxy answered',
      () => Promise.resolve(new Response('Bad gateway', { status: 502 })),
    ],
  ])(
    'repeats a refresh on its own when %s, while the server still accepts it',
    async (_case, fail) => {
      vi.useFakeTimers();
      try {
        await session.signIn('operator', 'secret');
        let refreshes = 0;
        let isDown = true;
        const restarted = await Session.restore(
          new ApiClient('https://pakita.example.org', (url, init) => {
            if (String(url).endsWith('/refresh')) refreshes += 1;
            return isDown ? fail() : server.fetchFunction(url, init);
          }),
          store,
          store.loadAccount(),
        );
        await expect(restarted.request(protectedRequest)).rejects.toThrow();
        await vi.advanceTimersByTimeAsync(20_000);
        expect(refreshes).toBe(2);

        isDown = false;
        await vi.advanceTimersByTimeAsync(20_000);
        expect(refreshes).toBe(3);
        // Answered: nothing is left to repeat.
        await vi.advanceTimersByTimeAsync(60_000);
        await restarted.request(protectedRequest);
        expect(refreshes).toBe(3);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('refreshes once for concurrent requests after a restart', async () => {
    await session.signIn('operator', 'secret');
    const restarted = await Session.restore(
      new ApiClient('https://pakita.example.org', server.fetchFunction),
      store,
      store.loadAccount(),
    );

    const results = await Promise.all([
      restarted.request(protectedRequest),
      restarted.request(protectedRequest),
      restarted.request(protectedRequest),
    ]);
    expect(server.state.refreshCalls).toBe(1);
    expect(results.map((result) => result.token)).toEqual([
      'access-2',
      'access-2',
      'access-2',
    ]);
    await expect(store.loadRefreshToken()).resolves.toBe('refresh-2');
  });

  it('refreshes and retries once when the server says the token expired', async () => {
    await session.signIn('operator', 'secret');
    server.state.expiredAccessTokens.add('access-1');

    await expect(session.request(protectedRequest)).resolves.toEqual({
      token: 'access-2',
    });
  });

  it('asks for a new sign-in when the session was revoked, keeping the account', async () => {
    await session.signIn('operator', 'secret');
    server.state.expiredAccessTokens.add('access-1');
    server.state.isSessionRevoked = true;

    await expect(session.request(protectedRequest)).rejects.toBeInstanceOf(
      SignInRequiredError,
    );
    await expect(store.loadRefreshToken()).resolves.toBeNull();
    expect(session.getAccount()).not.toBeNull();
    expect(session.isSignedIn).toBe(false);
  });

  it('changes nothing when whoever signed in is not accepted', async () => {
    await session.signIn('operator', 'secret');
    const before = session.getAccount();
    await expect(
      session.signIn('operator', 'secret', async () => false),
    ).resolves.toBeNull();
    expect(session.getAccount()).toEqual(before);
    expect(session.isSignedIn).toBe(true);
  });

  it('forgets everything on sign-out', async () => {
    await session.signIn('operator', 'secret');
    session.signOut();
    expect(store.loadAccount()).toBeNull();
    await expect(store.loadRefreshToken()).resolves.toBeNull();
    await expect(session.request(protectedRequest)).rejects.toBeInstanceOf(
      SignInRequiredError,
    );
  });

  it('ends the session on the server without waiting for its answer', async () => {
    const signOuts: unknown[] = [];
    const silent = await Session.restore(
      new ApiClient('https://pakita.example.org', (url, init) => {
        if (new URL(url).pathname !== '/api/auth/logout') {
          return server.fetchFunction(url, init);
        }
        const { Authorization } = init?.headers as Record<string, string>;
        signOuts.push({ ...JSON.parse(String(init?.body)), Authorization });
        return new Promise<Response>(() => {}); // never answers
      }),
      store,
      null,
    );
    await silent.signIn('operator', 'secret');

    // Nothing for the app to wait on: not a promise of the server's answer.
    const result: unknown = silent.signOut();

    expect(result).toBeUndefined();
    // Both tokens stop working, not only the one that ends the session.
    expect(signOuts).toEqual([
      { refreshToken: 'refresh-1', Authorization: 'Bearer access-1' },
    ]);
    expect(store.loadAccount()).toBeNull();
    await expect(store.loadRefreshToken()).resolves.toBeNull();
  });

  describe('on a password an administrator chose', () => {
    beforeEach(() => {
      isFirstPasswordChosen = true;
    });
    afterEach(() => {
      isFirstPasswordChosen = false;
    });

    it('remembers that the password must be replaced', async () => {
      const account = await session.signIn('operator', 'temporary-1');
      expect(account?.isPasswordChangeRequired).toBe(true);
      expect(store.loadAccount()?.isPasswordChangeRequired).toBe(true);
    });

    it('continues on the fresh session the change returns, and lifts the flag', async () => {
      await session.signIn('operator', 'temporary-1');
      const account = await session.changePassword('temporary-1', 'mine-2');

      expect(server.state.passwordChanges).toEqual([
        { currentPassword: 'temporary-1', newPassword: 'mine-2' },
      ]);
      expect(account.isPasswordChangeRequired).toBe(false);
      expect(store.loadAccount()?.isPasswordChangeRequired).toBe(false);
      await expect(store.loadRefreshToken()).resolves.toBe('refresh-2');
      await expect(session.request(protectedRequest)).resolves.toEqual({
        token: 'access-2',
      });
    });
  });

  describe('a refresh still in flight', () => {
    async function pendingRefresh() {
      await session.signIn('operator', 'secret');
      let release!: () => void;
      server.state.refreshGate = new Promise((resolve) => {
        release = resolve;
      });
      server.state.expiredAccessTokens.add('access-1');
      const request = session.request(protectedRequest);
      await vi.waitFor(() => expect(server.state.refreshCalls).toBe(1));
      return { request, release };
    }

    it('cannot undo a sign-out: its new token is ended, not stored', async () => {
      const { request, release } = await pendingRefresh();

      session.signOut();
      release();

      await expect(request).rejects.toBeInstanceOf(SignInRequiredError);
      await vi.waitFor(() =>
        expect(server.state.loggedOutTokens).toContain('refresh-2'),
      );
      expect(existsSync(join(directory, 'credentials.bin'))).toBe(false);
      expect(store.loadAccount()).toBeNull();
      expect(session.isSignedIn).toBe(false);
    });

    it('keeps the session when a sign-in fails meanwhile', async () => {
      const { request, release } = await pendingRefresh();
      server.state.isLoginRefused = true;

      await expect(session.signIn('operator', 'wrong')).rejects.toThrow();
      release();

      await expect(request).resolves.toEqual({ token: 'access-2' });
      expect(session.isSignedIn).toBe(true);
      await expect(store.loadRefreshToken()).resolves.toBe('refresh-2');
    });

    it('cannot replace the tokens of someone who signed in meanwhile', async () => {
      const { request, release } = await pendingRefresh();
      server.state.generation = 7; // the next sign-in hands out tokens 7

      await session.signIn('second-operator', 'secret');
      release();

      await expect(request).rejects.toBeInstanceOf(SignInRequiredError);
      await expect(store.loadRefreshToken()).resolves.toBe('refresh-7');
      await expect(session.request(protectedRequest)).resolves.toEqual({
        token: 'access-7',
      });
    });
  });

  it('leaves this laptop’s session as it was when who signed in is refused', async () => {
    await session.signIn('operator', 'secret');
    server.state.generation = 7;
    await expect(
      session.signIn('someone', 'secret', () => {
        throw new Error('Stop presenting first.');
      }),
    ).rejects.toThrow('Stop presenting first.');

    expect(server.state.loggedOutTokens).toEqual(['refresh-7']);
    await expect(session.request(protectedRequest)).resolves.toEqual({
      token: 'access-1',
    });
    await expect(store.loadRefreshToken()).resolves.toBe('refresh-1');
  });

  it('never sends a refused request again as someone who signed in meanwhile', async () => {
    await session.signIn('operator', 'secret');
    let release!: () => void;
    server.state.protectedGate = new Promise((resolve) => {
      release = resolve;
    });
    server.state.refusalCode = 'SESSION_INVALIDATED';
    server.state.expiredAccessTokens.add('access-1');
    const request = session.request(protectedRequest);
    await vi.waitFor(() =>
      expect(server.state.protectedTokens).toEqual(['access-1']),
    );

    server.state.generation = 7;
    signedInUserId = 'user-2';
    try {
      await session.signIn('second-operator', 'secret');
    } finally {
      signedInUserId = 'user-1';
    }
    release();

    await expect(request).rejects.toBeInstanceOf(SignInRequiredError);
    expect(server.state.protectedTokens).toEqual(['access-1']);
  });

  it('refreshes once whatever reason the server gives for refusing the token', async () => {
    await session.signIn('operator', 'secret');
    for (const errorCode of ['TOKEN_INVALID', 'SESSION_INVALIDATED']) {
      server.state.refusalCode = errorCode;
      server.state.expiredAccessTokens.add(`access-${server.state.generation}`);
      const answered = await session.request(protectedRequest);
      expect(answered.token).toBe(`access-${server.state.generation}`);
    }
    expect(server.state.refreshCalls).toBe(2);

    // The session itself is over: the refresh says so.
    server.state.expiredAccessTokens.add(`access-${server.state.generation}`);
    server.state.isSessionRevoked = true;
    await expect(session.request(protectedRequest)).rejects.toBeInstanceOf(
      SignInRequiredError,
    );
  });
});

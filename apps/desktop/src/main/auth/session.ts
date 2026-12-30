import {
  ApiClient,
  ApiError,
  type ApiRequest,
  type ErrorCode,
  isOutcomeUnknown,
} from '../api/api-client';
import {
  loginResponseSchema,
  passwordSignInResponseSchema,
  type LoginResponse,
} from '../api/api-schemas';
import type { CredentialStore, StoredAccount } from './credential-store';

/**
 * How soon a refresh that got no answer is repeated. The server may have
 * replaced the refresh token all the same, and accepts the old one for only a
 * minute more (`LOST_REPLY_WINDOW_MILLISECONDS`, apps/api): well inside it, a
 * dropped connection never signs the laptop out.
 */
const REFRESH_REPEAT_MILLISECONDS = 20_000;

/** Refresh the access token this long before it expires. */
const EXPIRY_MARGIN_MILLISECONDS = 30_000;

// Server answers meaning the session itself is over: only signing in again
// helps (as opposed to a network problem, which a later retry fixes).
const SESSION_ENDED_CODES: ReadonlySet<ErrorCode | null> = new Set([
  'REFRESH_TOKEN_INVALID',
  'SESSION_INVALIDATED',
  'TOKEN_REVOKED',
  'USER_INACTIVE',
]);

// Answers to an access token that a fresh one may put right. When the session
// itself is over, the refresh says so.
const ACCESS_TOKEN_REFUSED_CODES: ReadonlySet<ErrorCode | null> = new Set([
  'TOKEN_EXPIRED',
  'TOKEN_INVALID',
  'TOKEN_REVOKED',
  'SESSION_INVALIDATED',
  'USER_INACTIVE',
]);

export class SignInRequiredError extends Error {
  constructor() {
    super('Sign in again to reach your church’s server.');
    this.name = 'SignInRequiredError';
  }
}

interface AccessToken {
  readonly value: string;
  readonly expiresAt: number;
}

/**
 * The signed-in operator. Holds both tokens in main-process memory (never in
 * a renderer) and persists the refresh token through the CredentialStore;
 * every authenticated request goes through `request`, which refreshes the
 * access token when it is about to expire or the server refuses it, and
 * retries once. Create one with `Session.restore`.
 *
 * The account is remembered even when it cannot reach the server, so the
 * laptop's synchronised content stays presentable offline.
 */
export class Session {
  private accessToken: AccessToken | null = null;
  private refreshInFlight: Promise<AccessToken> | null = null;
  private refreshTimer: NodeJS.Timeout | null = null;
  /**
   * Bumped by every session adopted (a sign-in, a password change) and
   * every sign-out. A refresh that finishes in a later
   * generation belongs to a session that no longer exists: its result is
   * discarded (and its new token ended), never stored.
   */
  private generation = 0;

  private constructor(
    private readonly api: ApiClient,
    private readonly store: CredentialStore,
    private account: StoredAccount | null,
    private refreshToken: string | null,
    private readonly now: () => number,
  ) {}

  /** The session for `account` (if any), with its stored refresh token. */
  static async restore(
    api: ApiClient,
    store: CredentialStore,
    account: StoredAccount | null,
    now: () => number = Date.now,
  ): Promise<Session> {
    const refreshToken = account ? await store.loadRefreshToken() : null;
    return new Session(api, store, account, refreshToken, now);
  }

  /** The account this laptop holds content for, if any. */
  getAccount(): StoredAccount | null {
    return this.account;
  }

  get isSignedIn(): boolean {
    return this.account !== null && this.refreshToken !== null;
  }

  /**
   * `mayContinueAs` is asked once the server says who this is, before this
   * laptop's session changes. Answering false returns null, and throwing
   * refuses the sign-in; either way the session just made is ended.
   */
  async signIn(
    identifier: string,
    password: string,
    mayContinueAs: (userId: string) => Promise<boolean> = async () => true,
  ): Promise<StoredAccount | null> {
    // Read, not bumped: a sign-in that fails (a wrong password) leaves the
    // current session, and any refresh of it in flight, as they were. One
    // that succeeds starts a new generation when it is adopted.
    const generation = this.generation;
    const response = await this.api.request({
      method: 'POST',
      path: '/api/auth/login',
      schema: passwordSignInResponseSchema,
      body: {
        identifier,
        password,
        deviceTokens: this.store.loadDeviceTokens(this.api.origin),
      },
    });
    // Kept even if this sign-in is then discarded below: the device did sign
    // in to that account.
    this.store.saveDeviceToken(
      this.api.origin,
      response.user.id,
      response.deviceToken,
    );
    let isAccepted = false;
    try {
      isAccepted = await mayContinueAs(response.user.id);
    } finally {
      if (!isAccepted) void this.endServerSession(response);
    }
    if (!isAccepted) return null;
    return this.adopt(response, generation);
  }

  /**
   * Changes the signed-in person's password. The server ends every other
   * session and answers with a fresh one for this laptop, which replaces the
   * current one. It is also how a password an administrator chose is
   * replaced, which lifts `isPasswordChangeRequired`.
   */
  async changePassword(
    currentPassword: string,
    newPassword: string,
  ): Promise<StoredAccount> {
    const generation = this.generation;
    const response = await this.request({
      method: 'PATCH',
      path: '/api/users/me/password',
      schema: loginResponseSchema,
      body: { currentPassword, newPassword },
    });
    if (generation !== this.generation) {
      // Signed out (or in again) while the change was on its way.
      void this.endServerSession(response);
      throw new SignInRequiredError();
    }
    return this.adopt(response, generation);
  }

  /** Makes a session the server just issued this laptop's session. */
  private async adopt(
    response: LoginResponse,
    generation: number,
  ): Promise<StoredAccount> {
    if (generation !== this.generation) {
      // Signed out (or in again) while this request was on its way.
      void this.endServerSession(response);
      throw new SignInRequiredError();
    }
    // A new generation: a refresh still in flight was made for the session
    // this one replaces, and must not overwrite it.
    this.generation += 1;
    const account: StoredAccount = {
      origin: this.api.origin,
      userId: response.user.id,
      email: response.user.email,
      displayName:
        `${response.user.firstName} ${response.user.lastName}`.trim(),
      isPasswordChangeRequired: response.user.isPasswordChangeRequired,
    };
    this.account = account;
    this.refreshToken = response.refreshToken;
    this.accessToken = this.toAccessToken(response);
    await this.store.save(account, response.refreshToken);
    return account;
  }

  /**
   * Forgets the account on this laptop, and ends the session on the server
   * without waiting for its answer (best effort: offline, the token simply
   * expires), so a server that does not respond never holds up a sign-out.
   */
  signOut(): void {
    this.generation += 1;
    const { refreshToken, accessToken } = this;
    this.accessToken = null;
    this.refreshToken = null;
    this.account = null;
    this.store.clear();
    // A refresh still in flight was started with this token: if the server
    // has already rotated it, that refresh ends its own new token when it
    // returns (see `refresh`), so either way no session outlives this call.
    if (refreshToken) {
      void this.endServerSession({
        refreshToken,
        accessToken: accessToken?.value,
      });
    }
  }

  /**
   * The refresh token is what ends the session. The access token, when there
   * is one, stops working at once too, not when it expires.
   */
  private async endServerSession({
    refreshToken,
    accessToken,
  }: {
    refreshToken: string;
    accessToken?: string;
  }): Promise<void> {
    await this.api
      .request<void>({
        method: 'POST',
        path: '/api/auth/logout',
        body: { refreshToken },
        accessToken,
      })
      .catch(() => undefined);
  }

  /** An authenticated request, refreshing the access token as needed. */
  async request<Result>(
    request: Omit<ApiRequest<Result>, 'accessToken'>,
  ): Promise<Result> {
    const token = await this.validAccessToken();
    const userId = this.account?.userId;
    try {
      return await this.api.request({ ...request, accessToken: token.value });
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 401 &&
        ACCESS_TOKEN_REFUSED_CODES.has(error.errorCode)
      ) {
        // Someone else signed in meanwhile: what this person sent is never
        // sent again as them.
        if (this.account?.userId !== userId) throw new SignInRequiredError();
        // Only the one refused: another request may have refreshed already.
        if (this.accessToken === token) this.accessToken = null;
        const refreshed = await this.validAccessToken();
        return this.api.request({ ...request, accessToken: refreshed.value });
      }
      throw error;
    }
  }

  private async validAccessToken(): Promise<AccessToken> {
    if (
      this.accessToken &&
      this.accessToken.expiresAt - EXPIRY_MARGIN_MILLISECONDS > this.now()
    ) {
      return this.accessToken;
    }
    // One refresh at a time: refresh tokens rotate, so two concurrent
    // refreshes would spend the same token twice and end the session.
    this.refreshInFlight ??= this.refresh().finally(() => {
      this.refreshInFlight = null;
    });
    return this.refreshInFlight;
  }

  private async refresh(): Promise<AccessToken> {
    const generation = this.generation;
    const { refreshToken } = this;
    if (!this.account || !refreshToken) {
      throw new SignInRequiredError();
    }
    try {
      const response = await this.api.request({
        method: 'POST',
        path: '/api/auth/refresh',
        schema: loginResponseSchema,
        body: { refreshToken },
      });
      if (generation !== this.generation) {
        // Signed out (or in as someone else) meanwhile: the token just
        // issued belongs to no one now. End it rather than keep it.
        void this.endServerSession(response);
        throw new SignInRequiredError();
      }
      this.refreshToken = response.refreshToken;
      this.accessToken = this.toAccessToken(response);
      await this.store.saveRefreshToken(response.refreshToken);
      return this.accessToken;
    } catch (error) {
      if (generation !== this.generation) {
        // Whatever happened, it happened to a session that no longer exists.
        throw new SignInRequiredError();
      }
      if (
        error instanceof ApiError &&
        SESSION_ENDED_CODES.has(error.errorCode)
      ) {
        // Keep the account (its content stays presentable); drop the token.
        this.refreshToken = null;
        this.store.clearRefreshToken();
        throw new SignInRequiredError();
      }
      if (isOutcomeUnknown(error)) this.repeatRefreshSoon();
      throw error;
    }
  }

  private repeatRefreshSoon(): void {
    const { generation } = this;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      if (generation !== this.generation) return;
      // Another failure repeats it again; an ended session shows as such.
      this.validAccessToken().catch(() => undefined);
    }, REFRESH_REPEAT_MILLISECONDS);
    this.refreshTimer.unref();
  }

  private toAccessToken(response: LoginResponse): AccessToken {
    return {
      value: response.accessToken,
      expiresAt: this.now() + response.expiresIn * 1000,
    };
  }
}

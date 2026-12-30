import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

import { readJsonFile, writeJsonFile } from '../storage/json-file';

/** The subset of Electron's `safeStorage` the store uses. */
export interface SecretEncryption {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(plainText: string): Promise<Buffer>;
  decryptStringAsync(
    encrypted: Buffer,
  ): Promise<{ result: string; shouldReEncrypt: boolean }>;
  /** Linux only: which keyring backs the encryption. */
  getSelectedStorageBackend?(): string;
}

const accountSchema = z.object({
  origin: z.string(),
  userId: z.string(),
  email: z.string(),
  displayName: z.string(),
  // The account still has a password an administrator chose; the server
  // answers almost nothing until it is replaced. Absent in an account saved
  // before this field existed, which never needed it.
  isPasswordChangeRequired: z.boolean().default(false),
});
export type StoredAccount = z.infer<typeof accountSchema>;

// Device tokens by server origin, then by account id.
const deviceTokensSchema = z.record(
  z.string(),
  z.record(z.string(), z.string()),
);

/** The most device tokens kept for one server (a shared laptop's people). */
const MAX_DEVICE_TOKENS_PER_SERVER = 10;

/**
 * Remembers who is signed in on this laptop, so its synchronised content can
 * be presented at the next start without the network.
 *
 * - `account.json`: who, on which server — not secret.
 * - `credentials.bin`: the refresh token, encrypted by the operating
 *   system's keychain (Electron `safeStorage`). The access token is never
 *   stored; it lives in memory only.
 * - `sign-in-devices.json`: each account's device token per server (the API's
 *   `SignInDeviceTokenService`), sent at sign-in so a stranger's failed
 *   guesses at the account cannot keep this laptop out. Not secret on its own
 *   — the password is still checked — and kept across sign-out, which is
 *   exactly when it is needed.
 *
 * Where the system offers no real keychain (Linux's `basic_text` fallback
 * encrypts with a hard-coded key), or the keychain refuses (the operator
 * denied macOS's prompt), the refresh token is NOT stored: the operator signs
 * in again after a restart, and offline presenting still works.
 */
export class CredentialStore {
  private readonly accountPath: string;
  private readonly credentialsPath: string;
  private readonly deviceTokensPath: string;
  /** Counts what was decided about the token: an older save is dropped. */
  private revision = 0;

  constructor(
    userDataDirectory: string,
    private readonly encryption: SecretEncryption,
  ) {
    this.accountPath = join(userDataDirectory, 'account.json');
    this.credentialsPath = join(userDataDirectory, 'credentials.bin');
    this.deviceTokensPath = join(userDataDirectory, 'sign-in-devices.json');
  }

  /** The device tokens this laptop holds for a server, for any account. */
  loadDeviceTokens(origin: string): string[] {
    const all = readJsonFile(this.deviceTokensPath, deviceTokensSchema, {});
    return Object.values(all[origin] ?? {}).slice(
      -MAX_DEVICE_TOKENS_PER_SERVER,
    );
  }

  /** Keeps the device token a sign-in to this account was given. */
  saveDeviceToken(origin: string, userId: string, token: string): void {
    const all = readJsonFile(this.deviceTokensPath, deviceTokensSchema, {});
    const forServer = { ...(all[origin] ?? {}) };
    // Re-inserted last, so the oldest account's token is the one dropped.
    delete forServer[userId];
    forServer[userId] = token;
    const kept = Object.entries(forServer).slice(-MAX_DEVICE_TOKENS_PER_SERVER);
    writeJsonFile(this.deviceTokensPath, {
      ...all,
      [origin]: Object.fromEntries(kept),
    });
  }

  async canStoreSecrets(): Promise<boolean> {
    if (!(await this.encryption.isAsyncEncryptionAvailable())) {
      return false;
    }
    return this.encryption.getSelectedStorageBackend?.() !== 'basic_text';
  }

  loadAccount(): StoredAccount | null {
    return readJsonFile(this.accountPath, accountSchema.nullable(), null);
  }

  async loadRefreshToken(): Promise<string | null> {
    // No stored token: do not touch the keychain at all (on macOS its first
    // use by an app can show a permission prompt).
    if (!existsSync(this.credentialsPath) || !(await this.canStoreSecrets())) {
      return null;
    }
    try {
      const decrypted = await this.encryption.decryptStringAsync(
        readFileSync(this.credentialsPath),
      );
      // The keychain rotated its key: store the secret under the new one.
      if (decrypted.shouldReEncrypt) {
        await this.saveRefreshToken(decrypted.result);
      }
      return decrypted.result;
    } catch {
      // Unreadable (another user's keychain, a damaged file): sign in again.
      return null;
    }
  }

  async save(account: StoredAccount, refreshToken: string): Promise<void> {
    writeJsonFile(this.accountPath, account);
    await this.saveRefreshToken(refreshToken);
  }

  async saveRefreshToken(refreshToken: string): Promise<void> {
    this.revision += 1;
    const { revision } = this;
    if (!(await this.canStoreSecrets())) {
      return;
    }
    let encrypted: Buffer;
    try {
      encrypted = await this.encryption.encryptStringAsync(refreshToken);
    } catch {
      // The keychain refused (on macOS, the operator denied its prompt):
      // treat it as no keychain. The sign-in or refresh still succeeds; the
      // token is not kept, and the superseded one on disk is removed so it
      // is never tried again.
      if (revision === this.revision) this.clearRefreshToken();
      return;
    }
    // Signed out, or a newer token saved, while the keychain was answering:
    // writing this one now would bring back what was forgotten.
    if (revision !== this.revision) return;
    writeFileSync(this.credentialsPath, encrypted, { mode: 0o600 });
  }

  /** Forgets the refresh token but keeps the account (its offline content). */
  clearRefreshToken(): void {
    this.revision += 1;
    rmSync(this.credentialsPath, { force: true });
  }

  clear(): void {
    this.clearRefreshToken();
    rmSync(this.accountPath, { force: true });
  }
}

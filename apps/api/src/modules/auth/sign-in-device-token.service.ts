import { Injectable } from '@nestjs/common';
import type { User } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { deriveKey } from '../../common/util/key-derivation.util';

/** The account a token names, with the session cutoff it is bound to. */
export type DeviceTokenAccount = Pick<User, 'id' | 'passwordChangedAt'>;

const KEY_LABEL = 'auth/sign-in-device-token/v1';
const NONCE_BYTES = 16;

/**
 * Device tokens for password sign-in: OWASP's "device cookie" defence against
 * the lockout an account-wide failure limit invites
 * (https://owasp.org/www-community/Slow_Down_Online_Guessing_Attacks_with_Device_Cookies).
 *
 * A successful password sign-in is answered with a token naming the account
 * and a random device id, signed with a key derived from `JWT_SECRET`. A
 * client presenting that token for the same account later is a device the
 * account has signed in from, so its attempts are counted per device rather
 * than per account (`SignInFailureLimitService`): strangers guessing at the
 * account cannot keep that device out, and the device itself still gets only
 * the per-account number of attempts.
 *
 * Stateless: the token is `<account id>.<device id>.<signature>`. The
 * signature also covers the account's session cutoff (`passwordChangedAt`),
 * so everything that ends the account's sessions (a password change or reset,
 * logout everywhere, deactivation) also retires its device tokens: a device
 * must sign in again before its attempts stop counting against the account.
 * It grants nothing alone — the password is still checked; rotating
 * `JWT_SECRET` invalidates every one.
 */
@Injectable()
export class SignInDeviceTokenService {
  private readonly key: Buffer;

  constructor(configService: ConfigService) {
    this.key = deriveKey(
      configService.getOrThrow<string>('jwt.secret'),
      KEY_LABEL,
      32,
    );
  }

  /** A new token for a device that has just signed in to this account. */
  issue(account: DeviceTokenAccount): string {
    const deviceId = randomBytes(NONCE_BYTES).toString('base64url');
    return `${account.id}.${deviceId}.${this.sign(account, deviceId)}`;
  }

  /**
   * The device id of the first token that is genuine, names this account and
   * was issued under its current session cutoff, or null. Any other token is
   * ignored, not refused: a laptop shared by several people presents all of
   * theirs, and a device whose token a credential change retired simply
   * counts against the account until it signs in again.
   */
  deviceIdFor(
    account: DeviceTokenAccount,
    tokens: readonly string[],
  ): string | null {
    for (const token of tokens) {
      const [tokenUserId, deviceId, signature, ...rest] = token.split('.');
      if (
        rest.length === 0 &&
        tokenUserId === account.id &&
        deviceId &&
        signature &&
        isSameSignature(signature, this.sign(account, deviceId))
      ) {
        return deviceId;
      }
    }
    return null;
  }

  private sign(account: DeviceTokenAccount, deviceId: string): string {
    const sessionCutoff = account.passwordChangedAt?.getTime() ?? 'none';
    return createHmac('sha256', this.key)
      .update(`${account.id}.${deviceId}.${sessionCutoff}`)
      .digest('base64url');
  }
}

function isSameSignature(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return (
    leftBuffer.length === rightBuffer.length &&
    timingSafeEqual(leftBuffer, rightBuffer)
  );
}

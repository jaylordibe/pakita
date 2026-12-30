import type { PrismaClient } from '@prisma/client';
import { SeededRoleName } from '../src/common/enums/seeded-role-name.enum';
import {
  accountPasswordMessage,
  isAccountPassword,
} from '../src/common/util/account-password.util';
import { hashPassword } from '../src/common/util/password-hashing.util';
import { HELD_MEMBERSHIP_OF_LIVE_WORKSPACE } from '../src/modules/authorization/platform-account.policy';
import { assignPlatformRole } from './rbac-seeder';

// Creates the accounts the seeders need, with a hashed password
// that passes the account password rule. Shared by `prisma/seed.ts` (the
// SEED_* admin and user) and `prisma/sample-church.ts` (the sample church's
// people), so both make an account the same way.

export interface SeedUser {
  label: string;
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  // PLATFORM-scope roles granted through `user_roles`. Empty for an ordinary
  // account — platform roles are staff roles, and self-service capability comes
  // from AUTHENTICATED_USER_PERMISSIONS rather than from a row here.
  platformRoles: readonly SeededRoleName[];
}

/** Refuses a password the API itself would refuse (the seeders bypass its validation). */
export function assertAccountPassword(password: string, field: string): void {
  if (!isAccountPassword(password)) {
    throw new Error(accountPasswordMessage(field));
  }
}

export async function upsertSeedUser(
  prisma: PrismaClient,
  user: SeedUser,
): Promise<void> {
  const email = user.email.toLowerCase();
  // Email is unique only among live rows (partial index), so deleted accounts
  // may hold it too: the live one is the account, whichever was made first.
  const existing = await prisma.user.findFirst({
    where: { email },
    orderBy: { deletedAt: { sort: 'desc', nulls: 'first' } },
  });

  // Platform roles never go to a deleted account: restoring one by seeding
  // would hand the administrator role to whatever the row was before.
  if (existing?.deletedAt && user.platformRoles.length > 0) {
    throw new Error(
      `${email} belongs to a deleted account; refusing to give it ${user.platformRoles.join(', ')}. Use another email.`,
    );
  }

  // Platform accounts never belong to a church (`PlatformAccountPolicy`);
  // the seeder writes roles directly, so it asks the same question itself.
  if (existing && user.platformRoles.length > 0) {
    const membership = await prisma.workspaceMembership.findFirst({
      where: { userId: existing.id, ...HELD_MEMBERSHIP_OF_LIVE_WORKSPACE },
      select: { id: true },
    });
    if (membership) {
      throw new Error(
        `${email} belongs to a church, so it cannot be given ${user.platformRoles.join(', ')}. Platform staff use a separate account: use another email.`,
      );
    }
  }

  let userId: string;
  if (existing) {
    // Idempotent re-run: don't clobber anything. If an operator has
    // manually rotated the seeded admin's password, a repeat seed should
    // not reset it.
    console.log(
      `[seed] ${user.label}: already exists (${email}) — leaving as is.`,
    );
    userId = existing.id;
  } else {
    const created = await prisma.user.create({
      data: {
        email,
        password: await hashPassword(user.password),
        passwordChangedAt: new Date(),
        firstName: user.firstName,
        lastName: user.lastName,
      },
    });
    console.log(
      `[seed] ${user.label}: created ${created.email} (${created.id})`,
    );
    userId = created.id;
  }

  // Role links are reconciled on every run even for a pre-existing user, so a
  // seeded admin that predates RBAC picks up its `user_roles` rows.
  if (user.platformRoles.length === 0) return;
  for (const roleName of user.platformRoles) {
    await assignPlatformRole(prisma, userId, roleName);
  }
  console.log(
    `[seed] ${user.label}: platform role(s) ${user.platformRoles.join(', ')} in sync`,
  );
}

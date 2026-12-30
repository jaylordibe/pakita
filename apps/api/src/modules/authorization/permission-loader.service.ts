import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type {
  AuthorizationAction,
  AuthorizationSubject,
} from '../../common/authorization/permission-catalog';
import { WorkspaceMembershipStatus } from '../../common/enums/workspace-membership-status.enum';
import type { PermissionOwnership } from '../../common/enums/permission-ownership.enum';
import type { RoleScope } from '../../common/enums/role-scope.enum';
import { RedisService } from '../../common/redis/redis.service';
import { PrismaService } from '../../prisma/prisma.service';
import type {
  AuthorizationGrants,
  WorkspaceMembershipGrant,
  PermissionGrant,
} from './ability.factory';

// Namespaces every cached grant set by the shape it was written in.
//
// Bump it in YOUR project whenever `AuthorizationGrants` changes shape. During
// a rolling deploy both versions of the code are live at once, so without this
// the new build reads an entry the old build wrote, deserializes it into a
// shape whose fields are now `undefined`, and silently mis-authorizes for the
// rest of that key's TTL.
//
// It stays at v1 here on purpose. This is a template: a clone starts from an
// empty Redis, so there is no earlier shape for anything to be incompatible
// with, and shipping a "v2" would encode a migration history that never
// happened for the person cloning it.
const GRANTS_CACHE_VERSION = 'v1';
const GRANTS_KEY_PREFIX = `authz:${GRANTS_CACHE_VERSION}:grants`;

// Names one user's current cache entry; a new value retires the old entry.
// Replacing the name, rather than deleting the entry, also covers a request
// that read the database just before a revocation: it stores what it read
// under the old name, which nobody reads any more.
const USER_VERSION_KEY_PREFIX = `authz:${GRANTS_CACHE_VERSION}:user-version`;
const NO_VERSION = 'none';
// How much longer than a cached entry its user's version is kept: an entry
// written under `none` by a request already running when the version was set
// has expired long before `none` is current again.
const USER_VERSION_MARGIN_SECONDS = 3600;

// A monotonically increasing counter embedded in every cache key. Bumping it
// invalidates every cached grant on the platform with one atomic INCR — the
// right tool when a *role definition* changes and every holder of that role
// is affected. Stale keys are never deleted; they simply age out via TTL.
export const AUTHORIZATION_EPOCH_KEY = 'authz:epoch';

// Workspace-scoped grants come from a LIVE, ACTIVE workspace, and from an
// ACTIVE membership. Each part is load-bearing and none is redundant.
//
// LIVE WORKSPACE: soft-deleting a workspace deliberately leaves its membership
// rows in place, so that restoring it brings the roster back too. Without this
// filter every member would keep workspace-scoped authority over a workspace
// nobody can see any more — and since `workspace_memberships` carries no
// `deletedAt` of its own, those grants still resolve to real rows: the roster,
// including names and emails, would stay readable after the workspace was gone.
//
// ACTIVE WORKSPACE: `isActive: false` closes a church's access without deleting
// it. Its members keep their memberships and
// hold no authority until it is active again.
//
// ACTIVE MEMBERSHIP: `SUSPENDED` and `LEFT` rows both still name a role, and a
// suspended owner still has rank 100 recorded against them. Status
// is the ONLY thing standing between "we withdrew this person's access" and
// "they kept it", and it has to be applied here because a guard runs before any
// row is loaded and cannot see a status at all.
//
// All must be written explicitly. `prisma.scoped` rewrites TOP-LEVEL reads
// only, so a nested collection is never filtered by the soft-delete extension.
const ACTIVE_MEMBERSHIP_OF_USABLE_WORKSPACE = {
  status: WorkspaceMembershipStatus.ACTIVE,
  workspace: { deletedAt: null, isActive: true },
} as const;

// Shape of the one nested query below. Declared so the mapping code stays
// typed without leaking Prisma's generated payload types outward.
interface RolePermissionRow {
  permission: {
    action: string;
    subject: string;
    scope: string;
    ownership: string;
  };
}

@Injectable()
export class PermissionLoaderService {
  private readonly logger = new Logger(PermissionLoaderService.name);
  private readonly grantsCacheTtlSeconds: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    configService: ConfigService,
  ) {
    this.grantsCacheTtlSeconds = configService.getOrThrow<number>(
      'authorization.grantsCacheTtlSeconds',
    );
  }

  // Grants for one user: their PLATFORM roles' permissions, plus the
  // permissions of each workspace role they hold, tagged with the workspace.
  //
  // Redis is a cache, never an authority. Any failure — outage, corrupt JSON,
  // parse error — falls through to the database. There is no path here where a
  // Redis problem grants access it shouldn't; the worst case is a slow request.
  // (Contrast JwtStrategy's logout blocklist, which fails *open* by design.)
  async loadGrants(userId: string): Promise<AuthorizationGrants> {
    // Read BEFORE the database: grants are only ever cached under the version
    // that was current when their read began.
    const cacheKey = await this.resolveCacheKey(userId);
    // Unknown: bypass the cache entirely rather than guess — see
    // `resolveCacheKey`.
    if (cacheKey === null) {
      return this.loadGrantsFromDatabase(userId);
    }

    const cached = await this.readCachedGrants(cacheKey);
    if (cached) return cached;

    const grants = await this.loadGrantsFromDatabase(userId);
    await this.writeCachedGrants(cacheKey, grants);
    return grants;
  }

  // Called whenever a user's own role set changes: a platform role assigned or
  // revoked, or a workspace membership added, changed, or removed. Call it
  // after the change has committed.
  async invalidateUser(userId: string): Promise<void> {
    try {
      await this.redis.client.set(
        `${USER_VERSION_KEY_PREFIX}:${userId}`,
        randomUUID(),
        'EX',
        this.grantsCacheTtlSeconds + USER_VERSION_MARGIN_SECONDS,
      );
    } catch (error) {
      // A failed invalidation means the user keeps stale grants until the TTL
      // expires. Log loudly: this is the one place the backstop matters.
      this.logger.error(
        `Failed to invalidate authorization cache for user ${userId}; ` +
          `stale grants persist for up to ${this.grantsCacheTtlSeconds}s: ` +
          (error instanceof Error ? error.message : String(error)),
      );
    }
  }

  // Called when a ROLE's definition changes (its permission set was edited),
  // which affects every holder of that role. One atomic INCR retires every
  // cached grant on the platform.
  async invalidateAllUsers(): Promise<void> {
    try {
      await this.redis.client.incr(AUTHORIZATION_EPOCH_KEY);
    } catch (error) {
      this.logger.error(
        'Failed to bump the authorization epoch; stale grants persist for up to ' +
          `${this.grantsCacheTtlSeconds}s: ` +
          (error instanceof Error ? error.message : String(error)),
      );
    }
  }

  /**
   * Where this user's grants are cached now, or `null` when Redis could not
   * answer.
   *
   * `null` rather than a default, because there is no safe default. A guessed
   * epoch or version names an entry that may still be live (stale entries are
   * never deleted, they age out), so one failed read during a failover would
   * serve grants that had been revoked.
   */
  private async resolveCacheKey(userId: string): Promise<string | null> {
    try {
      const [epoch, version] = await this.redis.client.mget(
        AUTHORIZATION_EPOCH_KEY,
        `${USER_VERSION_KEY_PREFIX}:${userId}`,
      );
      return `${GRANTS_KEY_PREFIX}:${epoch ?? '0'}:${userId}:${version ?? NO_VERSION}`;
    } catch {
      return null;
    }
  }

  private async readCachedGrants(
    cacheKey: string,
  ): Promise<AuthorizationGrants | null> {
    try {
      const raw = await this.redis.client.get(cacheKey);
      return raw ? (JSON.parse(raw) as AuthorizationGrants) : null;
    } catch (error) {
      this.logger.warn(
        `Authorization grants cache read failed (falling back to the database): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return null;
    }
  }

  private async writeCachedGrants(
    cacheKey: string,
    grants: AuthorizationGrants,
  ): Promise<void> {
    try {
      await this.redis.client.set(
        cacheKey,
        JSON.stringify(grants),
        'EX',
        this.grantsCacheTtlSeconds,
      );
    } catch (error) {
      this.logger.warn(
        `Authorization grants cache write failed (request still served): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  // The cache-free read. Pass the transaction when the answer must hold under
  // the locks it took. One round trip: Prisma resolves both nested collections
  // in a single engine call, so this is not an N+1 despite the four levels of
  // nesting.
  async loadGrantsFromDatabase(
    userId: string,
    client: Prisma.TransactionClient = this.prisma,
  ): Promise<AuthorizationGrants> {
    const userWithRoles = await client.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: {
        userRoles: {
          select: {
            role: { select: { permissions: { select: PERMISSION_SELECT } } },
          },
        },
        memberships: {
          where: ACTIVE_MEMBERSHIP_OF_USABLE_WORKSPACE,
          select: {
            id: true,
            workspaceId: true,
            status: true,
            roleId: true,
            role: {
              select: {
                name: true,
                permissions: { select: PERMISSION_SELECT },
              },
            },
          },
        },
      },
    });

    if (!userWithRoles) {
      // Soft-deleted or absent. JwtStrategy already rejects these, so this is
      // defence in depth: an empty grant set authorizes nothing.
      return { platformPermissions: [], workspaceMemberships: [] };
    }

    const platformPermissions = userWithRoles.userRoles.flatMap((userRole) =>
      userRole.role.permissions.map(toPermissionGrant),
    );

    const workspaceMemberships: WorkspaceMembershipGrant[] =
      userWithRoles.memberships.map((membership) => ({
        membershipId: membership.id,
        workspaceId: membership.workspaceId,
        roleId: membership.roleId,
        roleName: membership.role.name,
        // Plain `String` column; cast at the single database→application
        // boundary the grants pass through, alongside the permission casts.
        status: membership.status as WorkspaceMembershipStatus,
        permissions: membership.role.permissions.map(toPermissionGrant),
      }));

    return { platformPermissions, workspaceMemberships };
  }
}

const PERMISSION_SELECT = {
  permission: {
    select: { action: true, subject: true, scope: true, ownership: true },
  },
} as const;

// The DB columns are plain `String` (this codebase declares no Postgres enums),
// so the enum types are asserted here, at the single database→application
// boundary the grants pass through.
function toPermissionGrant(row: RolePermissionRow): PermissionGrant {
  return {
    action: row.permission.action as AuthorizationAction,
    subject: row.permission.subject as AuthorizationSubject,
    scope: row.permission.scope as RoleScope,
    ownership: row.permission.ownership as PermissionOwnership,
  };
}

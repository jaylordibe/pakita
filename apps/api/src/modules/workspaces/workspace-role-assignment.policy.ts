import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  taggedSubject,
  type AppAbility,
} from '../../common/authorization/app-ability';
import { WorkspaceMembershipStatus } from '../../common/enums/workspace-membership-status.enum';
import { RoleScope } from '../../common/enums/role-scope.enum';
import { SeededRoleName } from '../../common/enums/seeded-role-name.enum';
import { Errors } from '../../common/errors/errors';
import { PrismaService } from '../../prisma/prisma.service';

/** A workspace role, resolved and validated as assignable. */
export interface AssignableWorkspaceRole {
  id: string;
  name: string;
  rank: number;
}

/**
 * The roles a caller may hand out WITHOUT holding role-assignment authority.
 *
 * An allowlist, not a denylist, and that direction is the guardrail: a workspace
 * role added to the catalog tomorrow is privileged by default and has to be
 * named here deliberately to become handable-out. A denylist would silently
 * admit it.
 *
 * This is the role that confers no authority over other people —
 * `WORKSPACE_STAFF` reads the workspace and its roster. Everything above it can
 * grow, suspend, or re-rank the roster, which is exactly the authority
 * `assignRole` gates.
 */
const NON_PRIVILEGED_WORKSPACE_ROLES: readonly SeededRoleName[] = [
  SeededRoleName.WORKSPACE_STAFF,
];

/**
 * The one place that decides whether a caller may hand out a given role.
 *
 * Two independent bounds, and both are needed:
 *
 *   1. **Authority** — a caller without `assignRole WorkspaceMembership` may only
 *      choose from `NON_PRIVILEGED_WORKSPACE_ROLES`.
 *   2. **Ceiling** — a caller WITH it still cannot exceed their own rank.
 *
 * The rank ceiling alone was not enough, and the gap was not obvious: rank 40 is
 * not GREATER than rank 40, so a `WORKSPACE_MANAGER` — who holds
 * `create WorkspaceMembership` but deliberately not `assignRole` — could appoint
 * a peer manager, and then another, without ever holding the permission that
 * governs handing out roles. The catalog says a manager "can grow the roster but
 * not assign roles"; only the first half of that was true.
 *
 * Shared by memberships and invitations because an invitation IS a role
 * assignment, merely deferred. Enforcing it on one path and not the other means
 * the rule is whichever endpoint the caller picks.
 *
 * Each read takes an optional `client`: inside a `$transaction`, pass its
 * transaction. A read on another connection while the transaction holds one
 * needs a second from the pool, and enough of those at once exhaust it.
 */
@Injectable()
export class WorkspaceRoleAssignmentPolicy {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Resolves a role id to a role that may be attached to a membership.
   *
   * The write-path half of scope integrity: refuse before any row is touched,
   * with a clean 403. The read-path half — the one that actually bounds
   * authority if this check is ever bypassed — is in `AbilityFactory`.
   */
  async loadAssignableRole(
    roleId: string,
    client: Prisma.TransactionClient = this.prisma,
  ): Promise<AssignableWorkspaceRole> {
    const role = await client.role.findUnique({
      where: { id: roleId },
      select: { id: true, name: true, rank: true, scope: true },
    });
    if (!role) {
      throw Errors.resourceNotFound('Role');
    }
    if ((role.scope as RoleScope) !== RoleScope.WORKSPACE) {
      throw Errors.roleNotAssignable();
    }
    return { id: role.id, name: role.name, rank: role.rank };
  }

  /**
   * The caller's rank within this workspace.
   *
   * A caller with no ACTIVE membership here has no ceiling to compare against
   * and is refused outright rather than defaulted to anything. That includes
   * every platform account: none holds a membership, so none assigns a
   * workspace role. (A platform admin replaces a workspace's OWNER through
   * `WorkspaceMembershipsService.replaceOwner`, which is not a role
   * assignment by a member and does not come through here.)
   */
  async resolveActorRank(
    workspaceId: string,
    actorId: string,
    client: Prisma.TransactionClient = this.prisma,
  ): Promise<number> {
    const actorRank = await this.findActorRank(workspaceId, actorId, client);
    if (actorRank === null) {
      throw Errors.roleNotAssignable();
    }
    return actorRank;
  }

  assertRankPermits(actorRank: number, targetRank: number): void {
    if (targetRank > actorRank) {
      throw Errors.roleNotAssignable();
    }
  }

  /**
   * The roles `assertMayAssign` would accept from this caller, as a filter: an
   * assignment picker offers exactly these. Matches nothing, rather than
   * refusing, for a caller with no active membership: it filters a list, and a
   * 403 there would tell anyone which workspaces they belong to.
   */
  async assignableRolesFilter(
    workspaceId: string,
    actorId: string,
    ability: AppAbility,
  ): Promise<Prisma.RoleWhereInput> {
    const actorRank = await this.findActorRank(workspaceId, actorId);
    if (actorRank === null) {
      return { id: { in: [] } };
    }
    return {
      scope: RoleScope.WORKSPACE,
      rank: { lte: actorRank },
      ...(!this.mayAssignRoles(ability, workspaceId) && {
        name: { in: [...NON_PRIVILEGED_WORKSPACE_ROLES] },
      }),
    };
  }

  /**
   * Both bounds, applied to one role the caller has chosen.
   *
   * Returns the caller's ceiling so a caller that needs it again — to check the
   * role being replaced, say — does not re-query for it.
   */
  async assertMayAssign(
    workspaceId: string,
    actorId: string,
    role: AssignableWorkspaceRole,
    ability: AppAbility,
    {
      targetUserId,
      client,
    }: { targetUserId?: string; client?: Prisma.TransactionClient } = {},
  ): Promise<number> {
    if (
      !this.mayAssignRoles(ability, workspaceId, targetUserId) &&
      !NON_PRIVILEGED_WORKSPACE_ROLES.includes(role.name as SeededRoleName)
    ) {
      throw Errors.roleNotAssignable();
    }

    const actorRank = await this.resolveActorRank(workspaceId, actorId, client);
    this.assertRankPermits(actorRank, role.rank);
    return actorRank;
  }

  // An INSTANCE check, never a bare subject type: CASL ignores conditions on a
  // type check, so `can('assignRole', 'WorkspaceMembership')` answers true for
  // anyone holding the permission in ANY workspace — including one they merely
  // belong to.
  private mayAssignRoles(
    ability: AppAbility,
    workspaceId: string,
    targetUserId?: string,
  ): boolean {
    return ability.can(
      'assignRole',
      taggedSubject('WorkspaceMembership', {
        workspaceId,
        ...(targetUserId ? { userId: targetUserId } : {}),
      }),
    );
  }

  private async findActorRank(
    workspaceId: string,
    actorId: string,
    client: Prisma.TransactionClient = this.prisma,
  ): Promise<number | null> {
    const membership = await client.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: actorId } },
      select: { status: true, role: { select: { rank: true } } },
    });
    if (
      !membership ||
      (membership.status as WorkspaceMembershipStatus) !==
        WorkspaceMembershipStatus.ACTIVE
    ) {
      return null;
    }
    return membership.role.rank;
  }
}

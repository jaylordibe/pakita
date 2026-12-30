import { Prisma } from '@prisma/client';
import { WorkspaceMembershipStatus } from '../../../common/enums/workspace-membership-status.enum';
import { Errors } from '../../../common/errors/errors';
import type { WorkspaceMembershipRow } from './dto/workspace-membership-response.dto';

export const MEMBERSHIP_INCLUDE = {
  user: { select: { id: true, email: true, firstName: true, lastName: true } },
  role: { select: { id: true, name: true, description: true, rank: true } },
} as const;

/**
 * What the membership row said about a tenure, just before it was overwritten.
 *
 * The index signature is what makes this assignable to Prisma's
 * `InputJsonObject` — an interface without one is not, and this value's only
 * destination is `audit_logs.metadata`.
 */
export interface MembershipTenureSnapshot {
  [field: string]: string | null;
  status: string;
  roleName: string;
  joinedAt: string;
  endedAt: string | null;
}

/**
 * Joins (or re-joins, after leaving) one account to a workspace with a role:
 * the one owner of that rule, for a member added directly and for an accepted
 * invitation.
 *
 * The caller must already have passed
 * `WorkspaceOwnershipPolicy.assertUserMayHoldActiveMembership` and locked the
 * workspace, in that order, inside `transaction`. The membership is therefore
 * read as it is now: an account that already holds an active or suspended one
 * is refused, so a stale invitation can neither lift a suspension nor demote
 * an owner.
 *
 * Re-joining is an UPDATE, never an INSERT: `@@unique([workspaceId, userId])`
 * is unconditional. `joinedAt` is reset because it records the start of the
 * CURRENT tenure. The tenure being overwritten is returned for the audit
 * trail, which is where membership history is kept.
 */
export async function joinWorkspace(
  transaction: Prisma.TransactionClient,
  {
    workspaceId,
    userId,
    roleId,
    notes,
    invitedBy,
    actorId,
    now,
    alreadyMemberMessage = 'That person already has a membership in this workspace',
  }: {
    workspaceId: string;
    userId: string;
    roleId: string;
    notes?: string;
    /** Who brought them in; kept from the first tenure on a re-join. */
    invitedBy: string | null;
    actorId: string;
    now: Date;
    alreadyMemberMessage?: string;
  },
): Promise<{
  membership: WorkspaceMembershipRow;
  previousTenure: MembershipTenureSnapshot | null;
}> {
  const existing = await transaction.workspaceMembership.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: {
      id: true,
      status: true,
      joinedAt: true,
      endedAt: true,
      role: { select: { name: true } },
    },
  });
  if (!existing) {
    const membership = await transaction.workspaceMembership.create({
      data: {
        workspaceId,
        userId,
        roleId,
        status: WorkspaceMembershipStatus.ACTIVE,
        joinedAt: now,
        invitedBy,
        notes,
        createdBy: actorId,
        updatedBy: actorId,
      },
      include: MEMBERSHIP_INCLUDE,
    });
    return { membership, previousTenure: null };
  }

  if (
    (existing.status as WorkspaceMembershipStatus) !==
    WorkspaceMembershipStatus.LEFT
  ) {
    throw Errors.resourceConflict(alreadyMemberMessage);
  }
  const membership = await transaction.workspaceMembership.update({
    where: { id: existing.id },
    data: {
      roleId,
      status: WorkspaceMembershipStatus.ACTIVE,
      joinedAt: now,
      endedAt: null,
      notes,
      updatedBy: actorId,
    },
    include: MEMBERSHIP_INCLUDE,
  });
  return {
    membership,
    // Dates become ISO strings because the value goes into a `Json` column.
    previousTenure: {
      status: existing.status,
      roleName: existing.role.name,
      joinedAt: existing.joinedAt.toISOString(),
      endedAt: existing.endedAt?.toISOString() ?? null,
    },
  };
}

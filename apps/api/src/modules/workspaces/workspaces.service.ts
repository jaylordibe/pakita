import { Injectable } from '@nestjs/common';
import { Workspace, Prisma } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import type { AppAbility } from '../../common/authorization/app-ability';
import { buildOrderBy, MetaQueryDto } from '../../common/dto/meta-query.dto';
import { PaginationMeta } from '../../common/dto/paginated-response.dto';
import { WorkspaceMembershipStatus } from '../../common/enums/workspace-membership-status.enum';
import { SeededRoleName } from '../../common/enums/seeded-role-name.enum';
import { Errors } from '../../common/errors/errors';
import { buildAuditSnapshot } from '../../common/util/audit-snapshot.util';
import { rejectNullFields } from '../../common/util/reject-null-fields.util';
import { PrismaService } from '../../prisma/prisma.service';
import { AbilityScopedQueryService } from '../authorization/ability-scoped-query.service';
import { PermissionCheckService } from '../authorization/permission-check.service';
import { PermissionLoaderService } from '../authorization/permission-loader.service';
import { StylesService } from '../styles/styles.service';
import { WorkspaceOwnershipPolicy } from './workspace-ownership.policy';
import { CreateWorkspaceDto } from './dto/create-workspace.dto';
import { UpdateWorkspaceDto } from './dto/update-workspace.dto';

@Injectable()
export class WorkspacesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly abilityScopedQueryService: AbilityScopedQueryService,
    private readonly permissionCheckService: PermissionCheckService,
    private readonly permissionLoaderService: PermissionLoaderService,
    private readonly workspaceOwnershipPolicy: WorkspaceOwnershipPolicy,
    private readonly stylesService: StylesService,
  ) {}

  /**
   * Creates a workspace owned by the account the caller names, atomically.
   *
   * Only the platform admin holds `create Workspace`. The admin never becomes a
   * member — a platform account never belongs to a workspace — so the owner is
   * an existing ordinary account, named by email. A workspace without an owner
   * is unadministrable, so the workspace and the owner's membership are one
   * transaction.
   */
  async create(dto: CreateWorkspaceDto, actorId: string): Promise<Workspace> {
    // `slug` is unique only among live rows (partial index), so a soft-deleted
    // workspace releases its slug. Check the live set explicitly rather than
    // relying on P2002, whose message would not distinguish the two cases.
    const slugTaken = await this.prisma.scoped.workspace.findFirst({
      where: { slug: dto.slug },
      select: { id: true },
    });
    if (slugTaken) {
      throw Errors.uniqueConstraintViolation('slug');
    }
    const owner = await this.prisma.scoped.user.findFirst({
      where: { email: dto.ownerEmail },
      select: { id: true },
    });
    if (!owner) {
      throw Errors.resourceNotFound('User');
    }

    const { workspace, membershipId } = await this.prisma.$transaction(
      async (transaction) => {
        // The founding owner's user row. No workspace row exists yet to lock, so
        // this is the only rendezvous point — and it is the one that matters: an
        // account being deleted, or given a platform role, concurrently must not
        // come out of the race owning a brand-new workspace.
        await this.workspaceOwnershipPolicy.assertUserMayHoldActiveMembership(
          transaction,
          owner.id,
        );

        const created = await transaction.workspace.create({
          data: {
            name: dto.name,
            slug: dto.slug,
            description: dto.description,
            isActive: dto.isActive,
            createdBy: actorId,
            updatedBy: actorId,
          },
        });

        const ownerRole = await transaction.role.findUniqueOrThrow({
          where: { name: SeededRoleName.WORKSPACE_OWNER },
          select: { id: true },
        });
        const membership = await transaction.workspaceMembership.create({
          data: {
            workspaceId: created.id,
            userId: owner.id,
            roleId: ownerRole.id,
            status: WorkspaceMembershipStatus.ACTIVE,
            // `joined_at` is NOT NULL, and the owner joins the instant the
            // workspace exists.
            joinedAt: new Date(),
            invitedBy: actorId,
            createdBy: actorId,
            updatedBy: actorId,
          },
          select: { id: true },
        });
        await this.stylesService.createDefaults(
          transaction,
          created.id,
          actorId,
        );

        return { workspace: created, membershipId: membership.id };
      },
    );

    // The owner's authorization just changed — they now hold WORKSPACE_OWNER
    // in a workspace that did not exist a moment ago. Drop their cached grants
    // so their very next request sees it.
    await this.permissionLoaderService.invalidateUser(owner.id);

    await this.auditService.record({
      action: 'workspace.created',
      actorId,
      targetUserId: owner.id,
      metadata: { workspaceId: workspace.id, slug: workspace.slug },
    });
    // The founding membership is a JOIN, and audit events are this template's
    // membership history (see `WorkspaceMembership` in schema.prisma). Without
    // this row the one tenure that every workspace starts with — its owner's —
    // would be the only one with no recorded beginning.
    await this.auditService.record({
      action: 'workspace_membership.added',
      actorId,
      targetUserId: owner.id,
      metadata: {
        workspaceId: workspace.id,
        membershipId,
        roleName: SeededRoleName.WORKSPACE_OWNER,
        isFoundingOwner: true,
        isRejoin: false,
      },
    });
    return workspace;
  }

  // Lists only the workspaces the caller may `read`: their own memberships,
  // or every workspace for the platform staff (their unconditional
  // `read any workspace` widens the filter to nothing). No `@RequirePermission(..., { isAdministrative: true })` needed —
  // the query does the scoping.
  async findPaginated(
    query: MetaQueryDto,
    ability: AppAbility,
  ): Promise<{ data: Workspace[]; meta: PaginationMeta }> {
    const { page, perPage } = query;
    // `buildWhereOrEmpty`, not `buildWhere`: a user who belongs to no workspace
    // sees an empty page, not a 403.
    const where = this.abilityScopedQueryService.buildWhereOrEmpty(
      ability,
      'read',
      'Workspace',
      this.buildSearchFilter(query),
    );
    const [data, total] = await this.prisma.$transaction([
      this.prisma.scoped.workspace.findMany({
        where,
        orderBy: buildOrderBy(
          query,
          ['createdAt', 'updatedAt', 'name', 'slug'] as const,
          'createdAt',
        ),
        skip: (page - 1) * perPage,
        take: perPage,
      }),
      this.prisma.scoped.workspace.count({ where }),
    ]);
    return {
      data,
      meta: { page, perPage, total, totalPages: Math.ceil(total / perPage) },
    };
  }

  private buildSearchFilter(query: MetaQueryDto): Prisma.WorkspaceWhereInput {
    if (!query.search) return {};
    return {
      OR: [
        { name: { contains: query.search, mode: 'insensitive' } },
        { slug: { contains: query.search, mode: 'insensitive' } },
      ],
    };
  }

  /**
   * Loads a workspace the caller may READ, else 404.
   *
   * Visibility and permission are two different questions, and they deserve
   * two different answers:
   *
   *   - cannot READ it       → 404. A 403 would confirm the workspace exists,
   *                            which across a tenant boundary is itself a leak.
   *   - can read, cannot act → 403, via `assertMayAct`. The caller already sees
   *                            this workspace through `GET`; telling them it
   *                            "does not exist" when they try to edit it would
   *                            be a lie, and a confusing one.
   *
   * `…OrEmpty` so a caller holding NO grant on Workspace gets the same 404 as
   * one holding grants on *other* workspaces — otherwise the status code would
   * reveal whether the caller belongs to any workspace at all.
   */
  async findById(id: string, ability: AppAbility): Promise<Workspace> {
    const workspace = await this.prisma.scoped.workspace.findFirst({
      where: this.abilityScopedQueryService.buildRecordWhereOrEmpty(
        ability,
        'read',
        'Workspace',
        id,
      ),
    });
    if (!workspace) {
      throw Errors.resourceNotFound('Workspace');
    }
    return workspace;
  }

  // The caller can see this workspace. May they do THIS to it? An instance
  // check, because the verdict depends on the record's own tenant.
  private assertMayAct(
    ability: AppAbility,
    action: 'update' | 'delete',
    workspace: Workspace,
  ): void {
    this.permissionCheckService.assertCan(ability, action, 'Workspace', {
      id: workspace.id,
    });
  }

  async update(
    id: string,
    dto: UpdateWorkspaceDto,
    ability: AppAbility,
    actorId: string,
  ): Promise<Workspace> {
    rejectNullFields(dto, ['name', 'slug', 'isActive']);
    const existing = await this.findById(id, ability);
    this.assertMayAct(ability, 'update', existing);

    if (dto.slug) {
      const slugTaken = await this.prisma.scoped.workspace.findFirst({
        where: { slug: dto.slug, id: { not: id } },
        select: { id: true },
      });
      if (slugTaken) {
        throw Errors.uniqueConstraintViolation('slug');
      }
    }

    const { updated, isActiveChanged, affectedUserIds } =
      await this.prisma.$transaction(async (transaction) => {
        // Every roster change takes this lock too, so the roster read below is
        // the one whose access this change gives or withdraws.
        const current = await this.lockLive(transaction, id);
        const isActiveChanged =
          dto.isActive !== undefined && dto.isActive !== current.isActive;
        // It shuts everyone out, the owner included, so it takes the authority
        // to delete the workspace. Editing its profile is not enough.
        if (isActiveChanged) this.assertMayAct(ability, 'delete', current);
        return {
          isActiveChanged,
          updated: await transaction.workspace.update({
            where: { id },
            data: {
              name: dto.name,
              slug: dto.slug,
              description: dto.description,
              isActive: dto.isActive,
              updatedBy: actorId,
            },
          }),
          affectedUserIds: isActiveChanged
            ? await findRosterUserIds(transaction, id)
            : [],
        };
      });
    await this.invalidateGrantsFor(affectedUserIds);
    await this.auditService.record({
      action: 'workspace.updated',
      actorId,
      metadata: {
        workspaceId: id,
        ...(isActiveChanged && { isActive: updated.isActive }),
      },
    });
    return updated;
  }

  // Soft delete. `workspace_memberships` rows are left in place: the membership
  // is history, and a restore (clearing `deletedAt`) must bring the roster back
  // with it. The scoped client hides the workspace from every read, and
  // `PermissionLoaderService` stops issuing its workspace-scoped grants.
  async remove(
    id: string,
    ability: AppAbility,
    actorId: string,
  ): Promise<void> {
    const existing = await this.findById(id, ability);
    this.assertMayAct(ability, 'delete', existing);

    const affectedUserIds = await this.prisma.$transaction(
      async (transaction) => {
        await this.lockLive(transaction, id);
        await transaction.workspace.update({
          where: { id },
          data: { deletedAt: new Date(), deletedBy: actorId },
        });
        return findRosterUserIds(transaction, id);
      },
    );
    await this.invalidateGrantsFor(affectedUserIds);

    await this.auditService.record({
      action: 'workspace.soft_deleted',
      actorId,
      // Snapshot what it WAS. Soft delete hides the row; only the audit trail
      // records its state at the moment of deletion.
      metadata: { workspaceId: id, snapshot: buildAuditSnapshot(existing) },
    });
  }

  /** The workspace as it is now, locked against every roster change. */
  private async lockLive(
    transaction: Prisma.TransactionClient,
    id: string,
  ): Promise<Workspace> {
    await this.workspaceOwnershipPolicy.lockWorkspace(transaction, id);
    const workspace = await transaction.workspace.findFirst({
      where: { id, deletedAt: null },
    });
    if (!workspace) {
      throw Errors.resourceNotFound('Workspace');
    }
    return workspace;
  }

  /**
   * Drops the cached grants of everyone whose access to a workspace changed.
   *
   * Serial over the whole roster, which is acceptable because deleting or
   * deactivating a workspace is a rare, human-initiated action. A bulk version
   * of either belongs on the queue.
   */
  private async invalidateGrantsFor(userIds: string[]): Promise<void> {
    for (const userId of userIds) {
      await this.permissionLoaderService.invalidateUser(userId);
    }
  }
}

/**
 * Everyone on the roster, whatever their status: a suspended member holds no
 * authority now, but grants cached while they were active may still be live.
 */
async function findRosterUserIds(
  transaction: Prisma.TransactionClient,
  workspaceId: string,
): Promise<string[]> {
  const memberships = await transaction.workspaceMembership.findMany({
    where: { workspaceId },
    select: { userId: true },
  });
  return memberships.map((membership) => membership.userId);
}

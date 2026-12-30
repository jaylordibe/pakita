import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AppAbility } from '../../common/authorization/app-ability';
import { buildOrderBy } from '../../common/dto/meta-query.dto';
import { PaginationMeta } from '../../common/dto/paginated-response.dto';
import { Errors } from '../../common/errors/errors';
import { PrismaService } from '../../prisma/prisma.service';
import { WorkspaceRoleAssignmentPolicy } from '../workspaces/workspace-role-assignment.policy';
import { RoleQueryDto } from './dto/role-query.dto';
import type { RoleRow } from './dto/role-response.dto';

const ROLE_INCLUDE = {
  permissions: { include: { permission: true } },
} as const;

/**
 * Read-only projection of `permission-catalog.ts`.
 *
 * There is deliberately no create / update / delete. Roles are code; the
 * `roles` and `role_permissions` tables are a projection written by
 * `pnpm prisma:seed`, and `PermissionCatalogIntegrityService` refuses to boot
 * the application if the two ever disagree.
 */
@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceRoleAssignmentPolicy: WorkspaceRoleAssignmentPolicy,
  ) {}

  async findPaginated(
    query: RoleQueryDto,
    actorId: string,
    ability: AppAbility,
  ): Promise<{ data: RoleRow[]; meta: PaginationMeta }> {
    const { page, perPage, search } = query;

    const where: Prisma.RoleWhereInput = {};
    if (search) {
      where.name = { contains: search, mode: 'insensitive' };
    }
    if (query.scope) {
      where.scope = query.scope;
    }

    if (query.assignableIn) {
      // An assignment picker: the roles the write path would accept from this
      // caller, and no others.
      where.AND =
        await this.workspaceRoleAssignmentPolicy.assignableRolesFilter(
          query.assignableIn,
          actorId,
          ability,
        );
    }

    const [data, total] = await this.prisma.$transaction([
      this.prisma.role.findMany({
        where,
        include: ROLE_INCLUDE,
        orderBy: buildOrderBy(
          query,
          ['createdAt', 'name', 'rank', 'scope'] as const,
          'rank',
        ),
        skip: (page - 1) * perPage,
        take: perPage,
      }),
      this.prisma.role.count({ where }),
    ]);

    return {
      data,
      meta: { page, perPage, total, totalPages: Math.ceil(total / perPage) },
    };
  }

  async findById(id: string): Promise<RoleRow> {
    const role = await this.prisma.role.findUnique({
      where: { id },
      include: ROLE_INCLUDE,
    });
    if (!role) {
      throw Errors.resourceNotFound('Role');
    }
    return role;
  }
}

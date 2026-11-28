import { Injectable } from '@nestjs/common';
import type { Background, Prisma } from '@prisma/client';
import type { AppAbility } from '../../common/authorization/app-ability';
import { buildOrderBy } from '../../common/dto/meta-query.dto';
import { PaginationMeta } from '../../common/dto/paginated-response.dto';
import { BackgroundKind } from '../../common/enums/background-kind.enum';
import { MediaKind } from '../../common/enums/media-kind.enum';
import { Errors } from '../../common/errors/errors';
import { rejectNullFields } from '../../common/util/reject-null-fields.util';
import { PrismaService } from '../../prisma/prisma.service';
import { AbilityScopedQueryService } from '../authorization/ability-scoped-query.service';
import { PermissionCheckService } from '../authorization/permission-check.service';
import { MediaService } from '../media/media.service';
import { SyncVersionService } from '../sync/sync-version.service';
import { BackgroundListQueryDto } from './dto/background-list-query.dto';
import { CreateBackgroundDto } from './dto/create-background.dto';
import { UpdateBackgroundDto } from './dto/update-background.dto';

const BACKGROUND_SORTABLE_COLUMNS = ['name', 'createdAt', 'updatedAt'] as const;

/** The fields a kind keeps: a gradient its gradient, an image or video its media. */
interface Shape {
  readonly kind: BackgroundKind;
  readonly gradient: string | null;
  readonly mediaId: string | null;
}

function shapeOf(
  kind: BackgroundKind,
  gradient: string | null | undefined,
  mediaId: string | null | undefined,
): Shape {
  return {
    kind,
    gradient: kind === BackgroundKind.GRADIENT ? (gradient ?? null) : null,
    mediaId:
      kind === BackgroundKind.IMAGE || kind === BackgroundKind.VIDEO
        ? (mediaId ?? null)
        : null,
  };
}

/**
 * A workspace's saved backgrounds. Every write is one transaction that claims
 * the workspace's next sync version for each row it changes; deleting one
 * also changes the themes that used it as their default.
 */
@Injectable()
export class BackgroundsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly abilityScopedQueryService: AbilityScopedQueryService,
    private readonly permissionCheckService: PermissionCheckService,
    private readonly syncVersionService: SyncVersionService,
    private readonly mediaService: MediaService,
  ) {}

  async create(
    workspaceId: string,
    dto: CreateBackgroundDto,
    actorId: string,
  ): Promise<Background> {
    const shape = shapeOf(dto.kind, dto.gradient, dto.mediaId);
    return this.prisma.$transaction(async (transaction) => {
      const syncVersion = await this.syncVersionService.claimNextVersion(
        transaction,
        workspaceId,
      );
      await this.assertMediaUsable(transaction, workspaceId, shape);
      return transaction.background.create({
        data: {
          name: dto.name,
          color: dto.color,
          ...shape,
          workspaceId,
          syncVersion,
          createdBy: actorId,
          updatedBy: actorId,
        },
      });
    });
  }

  async findPaginated(
    workspaceId: string,
    query: BackgroundListQueryDto,
    ability: AppAbility,
  ): Promise<{ data: Background[]; meta: PaginationMeta }> {
    this.abilityScopedQueryService.assertWorkspaceReachable(
      ability,
      'read',
      'Background',
      workspaceId,
    );
    const { page, perPage } = query;
    const where = this.abilityScopedQueryService.buildWhereOrEmpty(
      ability,
      'read',
      'Background',
      {
        workspaceId,
        ...(query.search && {
          name: { contains: query.search, mode: 'insensitive' as const },
        }),
      },
    );
    const [data, total] = await this.prisma.$transaction([
      this.prisma.scoped.background.findMany({
        where,
        orderBy: buildOrderBy(query, BACKGROUND_SORTABLE_COLUMNS, 'name'),
        skip: (page - 1) * perPage,
        take: perPage,
      }),
      this.prisma.scoped.background.count({ where }),
    ]);
    return {
      data,
      meta: { page, perPage, total, totalPages: Math.ceil(total / perPage) },
    };
  }

  /** A background the caller cannot read is not found (404), never forbidden. */
  async findById(
    workspaceId: string,
    backgroundId: string,
    ability: AppAbility,
  ): Promise<Background> {
    const background = await this.prisma.scoped.background.findFirst({
      where: this.abilityScopedQueryService.buildWhereOrEmpty(
        ability,
        'read',
        'Background',
        { id: backgroundId, workspaceId },
      ),
    });
    if (!background) throw Errors.resourceNotFound('Background');
    return background;
  }

  async update(
    workspaceId: string,
    backgroundId: string,
    dto: UpdateBackgroundDto,
    ability: AppAbility,
    actorId: string,
  ): Promise<Background> {
    rejectNullFields(dto, ['name', 'kind', 'color']);
    const existing = await this.findById(workspaceId, backgroundId, ability);
    this.assertMayAct(ability, 'update', existing);
    // The result must be a whole background of its (possibly new) kind.
    const kind = dto.kind ?? (existing.kind as BackgroundKind);
    const shape = shapeOf(
      kind,
      dto.gradient !== undefined ? dto.gradient : existing.gradient,
      dto.mediaId !== undefined ? dto.mediaId : existing.mediaId,
    );
    assertWhole(shape);
    return this.prisma.$transaction(async (transaction) => {
      const syncVersion = await this.syncVersionService.claimNextVersion(
        transaction,
        workspaceId,
      );
      await this.assertStillLive(transaction, backgroundId);
      await this.assertMediaUsable(transaction, workspaceId, shape);
      return transaction.background.update({
        where: { id: backgroundId },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.color !== undefined && { color: dto.color }),
          ...shape,
          syncVersion,
          updatedBy: actorId,
        },
      });
    });
  }

  /**
   * Soft delete, so the deletion reaches laptops as a tombstone. The themes
   * that showed it by default show black instead, each as a change of its
   * own, so laptops learn of it.
   */
  async remove(
    workspaceId: string,
    backgroundId: string,
    ability: AppAbility,
    actorId: string,
  ): Promise<void> {
    const existing = await this.findById(workspaceId, backgroundId, ability);
    this.assertMayAct(ability, 'delete', existing);
    await this.prisma.$transaction(async (transaction) => {
      const syncVersion = await this.syncVersionService.claimNextVersion(
        transaction,
        workspaceId,
      );
      await this.assertStillLive(transaction, backgroundId);
      const users = await transaction.theme.findMany({
        where: {
          workspaceId,
          defaultBackgroundId: backgroundId,
          deletedAt: null,
        },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      for (const theme of users) {
        await transaction.theme.update({
          where: { id: theme.id },
          data: {
            defaultBackgroundId: null,
            updatedBy: actorId,
            syncVersion: await this.syncVersionService.claimNextVersion(
              transaction,
              workspaceId,
            ),
          },
        });
      }
      await transaction.background.update({
        where: { id: backgroundId },
        data: {
          deletedAt: new Date(),
          deletedBy: actorId,
          updatedBy: actorId,
          syncVersion,
        },
      });
    });
  }

  private async assertMediaUsable(
    transaction: Prisma.TransactionClient,
    workspaceId: string,
    shape: Shape,
  ): Promise<void> {
    if (!shape.mediaId) return;
    await this.mediaService.assertUsableAsBackground(
      transaction,
      workspaceId,
      shape.mediaId,
      shape.kind === BackgroundKind.IMAGE ? MediaKind.IMAGE : MediaKind.VIDEO,
    );
  }

  // Under the counter's lock: a background deleted since it was read is not
  // revived.
  private async assertStillLive(
    transaction: Prisma.TransactionClient,
    backgroundId: string,
  ): Promise<void> {
    const background = await transaction.background.findFirst({
      where: { id: backgroundId, deletedAt: null },
      select: { id: true },
    });
    if (!background) throw Errors.resourceNotFound('Background');
  }

  // The caller can already read the background (findById passed), so
  // refusing the write is a 403, not a 404.
  private assertMayAct(
    ability: AppAbility,
    action: 'update' | 'delete',
    background: Background,
  ): void {
    this.permissionCheckService.assertCan(ability, action, 'Background', {
      id: background.id,
      workspaceId: background.workspaceId,
    });
  }
}

/** An update that changes the kind must bring what the new kind needs. */
function assertWhole(shape: Shape): void {
  const isMedia =
    shape.kind === BackgroundKind.IMAGE || shape.kind === BackgroundKind.VIDEO;
  if (shape.kind === BackgroundKind.GRADIENT && !shape.gradient) {
    throw Errors.validationFailed([
      {
        field: 'gradient',
        constraints: ['a gradient background needs a gradient'],
      },
    ]);
  }
  if (isMedia && !shape.mediaId) {
    throw Errors.validationFailed([
      {
        field: 'mediaId',
        constraints: [
          `${shape.kind === BackgroundKind.IMAGE ? 'an image' : 'a video'} background needs its media`,
        ],
      },
    ]);
  }
}

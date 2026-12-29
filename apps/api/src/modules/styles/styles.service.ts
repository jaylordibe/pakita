import { Injectable } from '@nestjs/common';
import type { Prisma, Style } from '@prisma/client';
import type { AppAbility } from '../../common/authorization/app-ability';
import { buildOrderBy } from '../../common/dto/meta-query.dto';
import { PaginationMeta } from '../../common/dto/paginated-response.dto';
import type { TextBoxDto } from '../../common/dto/text-box.dto';
import { DefaultStyleKind } from '../../common/enums/default-style-kind.enum';
import { Errors } from '../../common/errors/errors';
import { rejectNullFields } from '../../common/util/reject-null-fields.util';
import {
  isRetriedCreate,
  RETRIED_CREATE_SELECT,
} from '../../common/util/retried-create.util';
import { PrismaService } from '../../prisma/prisma.service';
import { AbilityScopedQueryService } from '../authorization/ability-scoped-query.service';
import { PermissionCheckService } from '../authorization/permission-check.service';
import { SyncVersionService } from '../sync/sync-version.service';
import {
  BUILT_IN_LOOK,
  DEFAULT_FLAG,
  FIRST_STYLE_NAME,
} from './built-in-style';
import { CreateStyleDto } from './dto/create-style.dto';
import { StyleListQueryDto } from './dto/style-list-query.dto';
import { UpdateStyleDto } from './dto/update-style.dto';

const STYLE_SORTABLE_COLUMNS = ['name', 'createdAt', 'updatedAt'] as const;

/** Which kinds of slide a write makes a style the default of. */
interface DefaultClaims {
  readonly isSongDefault?: boolean;
  readonly isBibleDefault?: boolean;
}

/**
 * A workspace's styles: named looks that songs choose from, one of them the
 * default for songs and one for the Bible (one style may be both). Every
 * write is one transaction that claims the workspace's next sync version for
 * each row it changes.
 */
@Injectable()
export class StylesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly abilityScopedQueryService: AbilityScopedQueryService,
    private readonly permissionCheckService: PermissionCheckService,
    private readonly syncVersionService: SyncVersionService,
  ) {}

  /** A new workspace's two styles, inside the transaction that creates it. */
  async createDefaults(
    transaction: Prisma.TransactionClient,
    workspaceId: string,
    actorId: string,
  ): Promise<void> {
    for (const kind of Object.values(DefaultStyleKind)) {
      await transaction.style.create({
        data: {
          ...BUILT_IN_LOOK,
          name: FIRST_STYLE_NAME[kind],
          [DEFAULT_FLAG[kind]]: true,
          workspaceId,
          syncVersion: await this.syncVersionService.claimNextVersion(
            transaction,
            workspaceId,
          ),
          createdBy: actorId,
          updatedBy: actorId,
        },
      });
    }
  }

  async create(
    workspaceId: string,
    dto: CreateStyleDto,
    actorId: string,
  ): Promise<Style> {
    // Omitted is allowed; `null` would pass `@IsOptional()`.
    rejectNullFields(dto, ['isSongDefault', 'isBibleDefault']);
    const { id, textBox, ...settings } = dto;
    if (id) {
      const held = await this.prisma.style.findUnique({
        where: { id },
        select: RETRIED_CREATE_SELECT,
      });
      if (isRetriedCreate(held, workspaceId, actorId)) {
        return this.prisma.scoped.style.findFirstOrThrow({
          where: { id, workspaceId },
        });
      }
    }
    return this.prisma.$transaction(async (transaction) => {
      const syncVersion = await this.syncVersionService.claimNextVersion(
        transaction,
        workspaceId,
      );
      await this.releaseDefaults(transaction, workspaceId, dto, null, actorId);
      return transaction.style.create({
        data: {
          ...(id && { id }),
          ...settings,
          ...textBoxColumns(textBox),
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
    query: StyleListQueryDto,
    ability: AppAbility,
  ): Promise<{ data: Style[]; meta: PaginationMeta }> {
    this.abilityScopedQueryService.assertWorkspaceReachable(
      ability,
      'read',
      'Style',
      workspaceId,
    );
    const { page, perPage } = query;
    const where = this.abilityScopedQueryService.buildWhereOrEmpty(
      ability,
      'read',
      'Style',
      {
        workspaceId,
        ...(query.search && {
          name: { contains: query.search, mode: 'insensitive' as const },
        }),
      },
    );
    const [data, total] = await this.prisma.$transaction([
      this.prisma.scoped.style.findMany({
        where,
        orderBy: buildOrderBy(query, STYLE_SORTABLE_COLUMNS, 'name'),
        skip: (page - 1) * perPage,
        take: perPage,
      }),
      this.prisma.scoped.style.count({ where }),
    ]);
    return {
      data,
      meta: { page, perPage, total, totalPages: Math.ceil(total / perPage) },
    };
  }

  /** A style the caller cannot read is not found (404), never forbidden. */
  async findById(
    workspaceId: string,
    styleId: string,
    ability: AppAbility,
  ): Promise<Style> {
    const style = await this.prisma.scoped.style.findFirst({
      where: this.abilityScopedQueryService.buildWhereOrEmpty(
        ability,
        'read',
        'Style',
        { id: styleId, workspaceId },
      ),
    });
    if (!style) throw Errors.resourceNotFound('Style');
    return style;
  }

  async update(
    workspaceId: string,
    styleId: string,
    dto: UpdateStyleDto,
    ability: AppAbility,
    actorId: string,
  ): Promise<Style> {
    rejectNullFields(dto, [
      'name',
      'textColor',
      'font',
      'textScale',
      'textAlign',
      'textBox',
      'isSongDefault',
      'isBibleDefault',
    ]);
    const existing = await this.findById(workspaceId, styleId, ability);
    this.assertMayAct(ability, 'update', existing);
    const { textBox, ...settings } = dto;
    return this.prisma.$transaction(async (transaction) => {
      const syncVersion = await this.syncVersionService.claimNextVersion(
        transaction,
        workspaceId,
      );
      await this.assertStillLive(transaction, styleId);
      await this.releaseDefaults(
        transaction,
        workspaceId,
        dto,
        styleId,
        actorId,
      );
      return transaction.style.update({
        where: { id: styleId },
        data: {
          ...settings,
          ...(textBox && textBoxColumns(textBox)),
          syncVersion,
          updatedBy: actorId,
        },
      });
    });
  }

  /**
   * Soft delete, so the deletion reaches laptops as a tombstone. Songs that
   * named it are left as they are and take the song default. A default style
   * is refused: there is always one for songs and one for the Bible.
   */
  async remove(
    workspaceId: string,
    styleId: string,
    ability: AppAbility,
    actorId: string,
  ): Promise<void> {
    const existing = await this.findById(workspaceId, styleId, ability);
    this.assertMayAct(ability, 'delete', existing);
    await this.prisma.$transaction(async (transaction) => {
      const syncVersion = await this.syncVersionService.claimNextVersion(
        transaction,
        workspaceId,
      );
      const style = await this.assertStillLive(transaction, styleId);
      if (style.isSongDefault || style.isBibleDefault) {
        throw Errors.validationFailed([
          {
            field: style.isSongDefault ? 'isSongDefault' : 'isBibleDefault',
            constraints: [
              `this is the default style for ${style.isSongDefault ? 'songs' : 'the Bible'}; make another style the default first`,
            ],
          },
        ]);
      }
      await transaction.style.update({
        where: { id: styleId },
        data: {
          deletedAt: new Date(),
          deletedBy: actorId,
          updatedBy: actorId,
          syncVersion,
        },
      });
    });
  }

  /**
   * Takes the default(s) a write claims from the style that holds them, so
   * the write can set them. Each style changed gets a version of its own,
   * after the claiming one: a laptop that stops between the two still finds
   * the newer default (the flagged style with the highest version).
   */
  private async releaseDefaults(
    transaction: Prisma.TransactionClient,
    workspaceId: string,
    claims: DefaultClaims,
    claimingStyleId: string | null,
    actorId: string,
  ): Promise<void> {
    const taken = [
      ...(claims.isSongDefault ? [{ isSongDefault: true }] : []),
      ...(claims.isBibleDefault ? [{ isBibleDefault: true }] : []),
    ];
    if (taken.length === 0) return;
    const holders = await transaction.style.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        OR: taken,
        ...(claimingStyleId && { id: { not: claimingStyleId } }),
      },
      select: { id: true },
    });
    for (const holder of holders) {
      await transaction.style.update({
        where: { id: holder.id },
        data: {
          ...(claims.isSongDefault && { isSongDefault: false }),
          ...(claims.isBibleDefault && { isBibleDefault: false }),
          syncVersion: await this.syncVersionService.claimNextVersion(
            transaction,
            workspaceId,
          ),
          updatedBy: actorId,
        },
      });
    }
  }

  // Under the counter's lock: a style deleted since it was read is not
  // revived, and its flags are the ones in force.
  private async assertStillLive(
    transaction: Prisma.TransactionClient,
    styleId: string,
  ): Promise<{ isSongDefault: boolean; isBibleDefault: boolean }> {
    const style = await transaction.style.findFirst({
      where: { id: styleId, deletedAt: null },
      select: { isSongDefault: true, isBibleDefault: true },
    });
    if (!style) throw Errors.resourceNotFound('Style');
    return style;
  }

  // The caller can already read the style (findById passed), so refusing the
  // write is a 403, not a 404.
  private assertMayAct(
    ability: AppAbility,
    action: 'update' | 'delete',
    style: Style,
  ): void {
    this.permissionCheckService.assertCan(ability, action, 'Style', {
      id: style.id,
      workspaceId: style.workspaceId,
    });
  }
}

/** The columns a text box is stored in. */
export function textBoxColumns(box: TextBoxDto) {
  return {
    textBoxLeft: box.left,
    textBoxTop: box.top,
    textBoxWidth: box.width,
    textBoxHeight: box.height,
    textVerticalAlign: box.verticalAlign,
  };
}

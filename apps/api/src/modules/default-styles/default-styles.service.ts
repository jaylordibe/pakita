import { Injectable } from '@nestjs/common';
import type { AppAbility } from '../../common/authorization/app-ability';
import { DefaultStyleKind } from '../../common/enums/default-style-kind.enum';
import { Errors } from '../../common/errors/errors';
import { PrismaService } from '../../prisma/prisma.service';
import { AbilityScopedQueryService } from '../authorization/ability-scoped-query.service';
import { PermissionCheckService } from '../authorization/permission-check.service';
import { SyncVersionService } from '../sync/sync-version.service';
import { builtInStyle } from './built-in-style';
import type { DefaultStyleSource } from './dto/default-style-response.dto';
import { UpdateDefaultStyleDto } from './dto/update-default-style.dto';

/**
 * A workspace's default styles: one per kind of slide, each a whole look. A
 * kind never set is the built-in look; the first write stores it. Every write
 * claims the workspace's next sync version, so laptops receive it.
 */
@Injectable()
export class DefaultStylesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly abilityScopedQueryService: AbilityScopedQueryService,
    private readonly permissionCheckService: PermissionCheckService,
    private readonly syncVersionService: SyncVersionService,
  ) {}

  /** A workspace the caller cannot read is not found (404). */
  async findByKind(
    workspaceId: string,
    kind: DefaultStyleKind,
    ability: AppAbility,
  ): Promise<DefaultStyleSource> {
    this.abilityScopedQueryService.assertWorkspaceReachable(
      ability,
      'read',
      'DefaultStyle',
      workspaceId,
    );
    const stored = await this.prisma.defaultStyle.findFirst({
      where: this.abilityScopedQueryService.buildWhereOrEmpty(
        ability,
        'read',
        'DefaultStyle',
        { workspaceId, kind },
      ),
    });
    return stored ?? builtInStyle(workspaceId, kind);
  }

  /** A caller who cannot read the style gets 404; one who can, 403. */
  async update(
    workspaceId: string,
    kind: DefaultStyleKind,
    dto: UpdateDefaultStyleDto,
    ability: AppAbility,
    actorId: string,
  ): Promise<DefaultStyleSource> {
    this.abilityScopedQueryService.assertWorkspaceReachable(
      ability,
      'read',
      'DefaultStyle',
      workspaceId,
    );
    this.permissionCheckService.assertCan(ability, 'update', 'DefaultStyle', {
      workspaceId,
    });
    return this.prisma.$transaction(async (transaction) => {
      // Under the counter's lock, which a background delete also takes: the
      // background cannot be deleted between this check and the write.
      const syncVersion = await this.syncVersionService.claimNextVersion(
        transaction,
        workspaceId,
      );
      if (dto.backgroundId) {
        const background = await transaction.background.findFirst({
          where: { id: dto.backgroundId, workspaceId, deletedAt: null },
          select: { id: true },
        });
        if (!background) throw Errors.resourceNotFound('Background');
      }
      const look = {
        textColor: dto.textColor,
        font: dto.font,
        textScale: dto.textScale,
        textAlign: dto.textAlign,
        textBoxLeft: dto.textBox.left,
        textBoxTop: dto.textBox.top,
        textBoxWidth: dto.textBox.width,
        textBoxHeight: dto.textBox.height,
        textVerticalAlign: dto.textBox.verticalAlign,
        backgroundId: dto.backgroundId,
        syncVersion,
        updatedBy: actorId,
      };
      return transaction.defaultStyle.upsert({
        where: { workspaceId_kind: { workspaceId, kind } },
        update: look,
        create: { ...look, workspaceId, kind, createdBy: actorId },
      });
    });
  }
}

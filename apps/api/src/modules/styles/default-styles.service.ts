import { Injectable } from '@nestjs/common';
import type { AppAbility } from '../../common/authorization/app-ability';
import { DefaultStyleKind } from '../../common/enums/default-style-kind.enum';
import { PrismaService } from '../../prisma/prisma.service';
import { AbilityScopedQueryService } from '../authorization/ability-scoped-query.service';
import { PermissionCheckService } from '../authorization/permission-check.service';
import { SyncVersionService } from '../sync/sync-version.service';
import {
  BUILT_IN_LOOK,
  DEFAULT_FLAG,
  FIRST_STYLE_NAME,
} from './built-in-style';
import type { DefaultStyleSource } from './dto/default-style-response.dto';
import { UpdateDefaultStyleDto } from './dto/update-default-style.dto';
import { textBoxColumns } from './styles.service';

/**
 * A workspace's default styles by kind of slide, for desktops older than API
 * level 19: the look of the style that is the kind's default (see
 * `StylesService`).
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
      'Style',
      workspaceId,
    );
    const stored = await this.prisma.scoped.style.findFirst({
      where: this.abilityScopedQueryService.buildWhereOrEmpty(
        ability,
        'read',
        'Style',
        { workspaceId, [DEFAULT_FLAG[kind]]: true },
      ),
    });
    return stored ?? { ...BUILT_IN_LOOK, workspaceId, syncVersion: 0 };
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
      'Style',
      workspaceId,
    );
    this.permissionCheckService.assertCan(ability, 'update', 'Style', {
      workspaceId,
    });
    return this.prisma.$transaction(async (transaction) => {
      const syncVersion = await this.syncVersionService.claimNextVersion(
        transaction,
        workspaceId,
      );
      const { textBox, ...settings } = dto;
      const look = {
        ...settings,
        ...textBoxColumns(textBox),
        syncVersion,
        updatedBy: actorId,
      };
      const isDefault = { [DEFAULT_FLAG[kind]]: true };
      const current = await transaction.style.findFirst({
        where: { workspaceId, deletedAt: null, ...isDefault },
        select: { id: true },
      });
      if (current) {
        return transaction.style.update({
          where: { id: current.id },
          data: look,
        });
      }
      return transaction.style.create({
        data: {
          ...look,
          ...isDefault,
          name: FIRST_STYLE_NAME[kind],
          workspaceId,
          createdBy: actorId,
        },
      });
    });
  }
}

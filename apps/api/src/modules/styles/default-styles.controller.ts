import {
  Body,
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { AppAbility } from '../../common/authorization/app-ability';
import { CurrentAbility } from '../../common/decorators/current-ability.decorator';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { DefaultStyleKind } from '../../common/enums/default-style-kind.enum';
import { DefaultStylesService } from './default-styles.service';
import { DefaultStyleResponseDto } from './dto/default-style-response.dto';
import { UpdateDefaultStyleDto } from './dto/update-default-style.dto';

// `:workspaceId` is the tenant the guard evaluates the workspace-scoped grant
// against; every query below is also scoped by it. Kept for desktops older
// than API level 19, which know one style per kind of slide: `:kind` names
// the workspace's style that is that kind's default.
@ApiTags('Default styles')
@ApiBearerAuth()
@Controller('workspaces/:workspaceId/default-styles')
export class DefaultStylesController {
  constructor(private readonly defaultStylesService: DefaultStylesService) {}

  @Get(':kind')
  @RequirePermission('read', 'Style', { isDeniedAsNotFound: true })
  @ApiOkResponse({ type: DefaultStyleResponseDto })
  async findByKind(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('kind', new ParseEnumPipe(DefaultStyleKind)) kind: DefaultStyleKind,
    @CurrentAbility() ability: AppAbility,
  ): Promise<DefaultStyleResponseDto> {
    return new DefaultStyleResponseDto(
      await this.defaultStylesService.findByKind(workspaceId, kind, ability),
      kind,
    );
  }

  /** Replaces that style's whole look (its name and defaults stay). */
  @Put(':kind')
  @RequirePermission('update', 'Style', { isDeniedAsNotFound: true })
  @ApiOkResponse({ type: DefaultStyleResponseDto })
  async update(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('kind', new ParseEnumPipe(DefaultStyleKind)) kind: DefaultStyleKind,
    @Body() dto: UpdateDefaultStyleDto,
    @CurrentAbility() ability: AppAbility,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<DefaultStyleResponseDto> {
    return new DefaultStyleResponseDto(
      await this.defaultStylesService.update(
        workspaceId,
        kind,
        dto,
        ability,
        user.id,
      ),
      kind,
    );
  }
}

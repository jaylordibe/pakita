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
// against; every query below is also scoped by it. A workspace has one
// default style per kind, so `:kind` names it; laptops receive both through
// the sync feed.
@ApiTags('Default styles')
@ApiBearerAuth()
@Controller('workspaces/:workspaceId/default-styles')
export class DefaultStylesController {
  constructor(private readonly defaultStylesService: DefaultStylesService) {}

  @Get(':kind')
  @RequirePermission('read', 'DefaultStyle', { isDeniedAsNotFound: true })
  @ApiOkResponse({ type: DefaultStyleResponseDto })
  async findByKind(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('kind', new ParseEnumPipe(DefaultStyleKind)) kind: DefaultStyleKind,
    @CurrentAbility() ability: AppAbility,
  ): Promise<DefaultStyleResponseDto> {
    return new DefaultStyleResponseDto(
      await this.defaultStylesService.findByKind(workspaceId, kind, ability),
    );
  }

  /** Replaces the style whole (the first write stores the built-in's). */
  @Put(':kind')
  @RequirePermission('update', 'DefaultStyle', { isDeniedAsNotFound: true })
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
    );
  }
}

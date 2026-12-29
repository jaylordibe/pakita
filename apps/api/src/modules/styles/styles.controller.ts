import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { AppAbility } from '../../common/authorization/app-ability';
import { ApiPaginatedResponse } from '../../common/decorators/api-paginated-response.decorator';
import { CurrentAbility } from '../../common/decorators/current-ability.decorator';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { PaginatedResponseDto } from '../../common/dto/paginated-response.dto';
import { CreateStyleDto } from './dto/create-style.dto';
import { StyleListQueryDto } from './dto/style-list-query.dto';
import { StyleResponseDto } from './dto/style-response.dto';
import { UpdateStyleDto } from './dto/update-style.dto';
import { StylesService } from './styles.service';

// `:workspaceId` is the tenant the guard evaluates the workspace-scoped grant
// against; every query below is also scoped by it.
@ApiTags('Styles')
@ApiBearerAuth()
@Controller('workspaces/:workspaceId/styles')
export class StylesController {
  constructor(private readonly stylesService: StylesService) {}

  @Post()
  @RequirePermission('create', 'Style')
  @ApiCreatedResponse({ type: StyleResponseDto })
  async create(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: CreateStyleDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<StyleResponseDto> {
    return new StyleResponseDto(
      await this.stylesService.create(workspaceId, dto, user.id),
    );
  }

  @Get()
  @RequirePermission('read', 'Style', { isDeniedAsNotFound: true })
  @ApiPaginatedResponse(StyleResponseDto)
  async findPaginated(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() query: StyleListQueryDto,
    @CurrentAbility() ability: AppAbility,
  ): Promise<PaginatedResponseDto<StyleResponseDto>> {
    const { data, meta } = await this.stylesService.findPaginated(
      workspaceId,
      query,
      ability,
    );
    return { data: data.map((row) => new StyleResponseDto(row)), meta };
  }

  @Get(':styleId')
  @RequirePermission('read', 'Style', { isDeniedAsNotFound: true })
  @ApiOkResponse({ type: StyleResponseDto })
  async findById(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('styleId', ParseUUIDPipe) styleId: string,
    @CurrentAbility() ability: AppAbility,
  ): Promise<StyleResponseDto> {
    return new StyleResponseDto(
      await this.stylesService.findById(workspaceId, styleId, ability),
    );
  }

  @Patch(':styleId')
  @RequirePermission('update', 'Style', { isDeniedAsNotFound: true })
  @ApiOkResponse({ type: StyleResponseDto })
  async update(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('styleId', ParseUUIDPipe) styleId: string,
    @Body() dto: UpdateStyleDto,
    @CurrentAbility() ability: AppAbility,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<StyleResponseDto> {
    return new StyleResponseDto(
      await this.stylesService.update(
        workspaceId,
        styleId,
        dto,
        ability,
        user.id,
      ),
    );
  }

  @Delete(':styleId')
  @RequirePermission('delete', 'Style', { isDeniedAsNotFound: true })
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('styleId', ParseUUIDPipe) styleId: string,
    @CurrentAbility() ability: AppAbility,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.stylesService.remove(workspaceId, styleId, ability, user.id);
  }
}

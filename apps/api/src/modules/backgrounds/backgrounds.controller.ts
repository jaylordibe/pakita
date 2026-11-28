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
import { CreateBackgroundDto } from './dto/create-background.dto';
import { BackgroundListQueryDto } from './dto/background-list-query.dto';
import { BackgroundResponseDto } from './dto/background-response.dto';
import { UpdateBackgroundDto } from './dto/update-background.dto';
import { BackgroundsService } from './backgrounds.service';

// `:workspaceId` is the tenant the guard evaluates the workspace-scoped grant
// against; every query below is also scoped by it.
@ApiTags('Backgrounds')
@ApiBearerAuth()
@Controller('workspaces/:workspaceId/backgrounds')
export class BackgroundsController {
  constructor(private readonly backgroundsService: BackgroundsService) {}

  @Post()
  @RequirePermission('create', 'Background')
  @ApiCreatedResponse({ type: BackgroundResponseDto })
  async create(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: CreateBackgroundDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BackgroundResponseDto> {
    return new BackgroundResponseDto(
      await this.backgroundsService.create(workspaceId, dto, user.id),
    );
  }

  @Get()
  @RequirePermission('read', 'Background', { isDeniedAsNotFound: true })
  @ApiPaginatedResponse(BackgroundResponseDto)
  async findPaginated(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() query: BackgroundListQueryDto,
    @CurrentAbility() ability: AppAbility,
  ): Promise<PaginatedResponseDto<BackgroundResponseDto>> {
    const { data, meta } = await this.backgroundsService.findPaginated(
      workspaceId,
      query,
      ability,
    );
    return { data: data.map((row) => new BackgroundResponseDto(row)), meta };
  }

  @Get(':backgroundId')
  @RequirePermission('read', 'Background', { isDeniedAsNotFound: true })
  @ApiOkResponse({ type: BackgroundResponseDto })
  async findById(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('backgroundId', ParseUUIDPipe) backgroundId: string,
    @CurrentAbility() ability: AppAbility,
  ): Promise<BackgroundResponseDto> {
    return new BackgroundResponseDto(
      await this.backgroundsService.findById(
        workspaceId,
        backgroundId,
        ability,
      ),
    );
  }

  @Patch(':backgroundId')
  @RequirePermission('update', 'Background', { isDeniedAsNotFound: true })
  @ApiOkResponse({ type: BackgroundResponseDto })
  async update(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('backgroundId', ParseUUIDPipe) backgroundId: string,
    @Body() dto: UpdateBackgroundDto,
    @CurrentAbility() ability: AppAbility,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BackgroundResponseDto> {
    return new BackgroundResponseDto(
      await this.backgroundsService.update(
        workspaceId,
        backgroundId,
        dto,
        ability,
        user.id,
      ),
    );
  }

  @Delete(':backgroundId')
  @RequirePermission('delete', 'Background', { isDeniedAsNotFound: true })
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('backgroundId', ParseUUIDPipe) backgroundId: string,
    @CurrentAbility() ability: AppAbility,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.backgroundsService.remove(
      workspaceId,
      backgroundId,
      ability,
      user.id,
    );
  }
}

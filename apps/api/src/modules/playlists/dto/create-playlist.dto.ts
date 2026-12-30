import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsCalendarDate } from '../../../common/decorators/is-calendar-date.decorator';
import { PlaylistItemInputDto } from './playlist-item-input.dto';

export const MAX_PLAYLIST_ITEMS = 100;

export class CreatePlaylistDto {
  /**
   * The new playlist's id, when the client makes it (a laptop that saves while
   * offline). Repeating a create with the same id returns the playlist it made
   * instead of a second one; an id used for anything else is refused (409).
   */
  @IsOptional()
  @IsUUID()
  id?: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  /** The service's date, `YYYY-MM-DD`; `null` for none. */
  @IsOptional()
  @ValidateIf((_dto, value) => value !== null)
  @IsCalendarDate()
  @MaxLength(10)
  serviceDate?: string | null;

  /** In presentation order. */
  @ApiProperty({ maxItems: MAX_PLAYLIST_ITEMS })
  @IsArray()
  @ArrayMaxSize(MAX_PLAYLIST_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => PlaylistItemInputDto)
  items!: PlaylistItemInputDto[];
}

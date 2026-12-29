import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { SongContentDto } from './song-content.dto';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class CreateSongDto extends SongContentDto {
  /**
   * The new song's id, when the client makes it (a laptop that saves while
   * offline). Repeating a create with the same id returns the song it made
   * instead of a second one; an id used for anything else is refused (409).
   */
  @IsOptional()
  @IsUUID()
  id?: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  artist?: string;

  /**
   * The style the song's slides are drawn with where they set nothing of
   * their own; `null` or omitted: the workspace's song default. A style
   * deleted since is taken as none.
   */
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  styleId?: string | null;
}

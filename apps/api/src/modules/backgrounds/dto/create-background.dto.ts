import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { BackgroundKind } from '../../../common/enums/background-kind.enum';
import { ThemeBackground } from '../../../common/enums/theme.enum';
import { HEX_COLOUR } from '../../../common/constants/colour.constants';

/** The bundled gradients a gradient background may name. */
export const BACKGROUND_GRADIENTS = Object.values(ThemeBackground).filter(
  (value) => value !== ThemeBackground.SOLID,
);

export class CreateBackgroundDto {
  /**
   * The new background's id, when the client makes it (a laptop that saves while
   * offline). Repeating a create with the same id returns the background it made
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
  @MaxLength(60)
  name!: string;

  @ApiProperty({ enum: BackgroundKind, enumName: 'BackgroundKind' })
  @IsEnum(BackgroundKind)
  kind!: BackgroundKind;

  /**
   * `#rrggbb`: a solid background's colour, and what a laptop shows for an
   * image or a video it does not hold yet.
   */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsString()
  @Matches(HEX_COLOUR, { message: 'color must be #rrggbb' })
  color!: string;

  /** Required for a `gradient` background: one of the bundled gradients. */
  @ApiPropertyOptional({
    enum: ThemeBackground,
    enumName: 'ThemeBackground',
    nullable: true,
  })
  @ValidateIf(
    (dto: CreateBackgroundDto) =>
      dto.kind === BackgroundKind.GRADIENT ||
      (dto.gradient !== undefined && dto.gradient !== null),
  )
  @IsIn(BACKGROUND_GRADIENTS, {
    message: `gradient must be one of ${BACKGROUND_GRADIENTS.join(', ')} for a gradient background`,
  })
  gradient?: ThemeBackground | null;

  /**
   * Required for an `image` or `video` background: media of that kind,
   * uploaded for it. The background owns it: giving the background other
   * media, or deleting the background, deletes this media too, unless
   * another background still shows it.
   */
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @ValidateIf(
    (dto: CreateBackgroundDto) =>
      dto.kind === BackgroundKind.IMAGE ||
      dto.kind === BackgroundKind.VIDEO ||
      (dto.mediaId !== undefined && dto.mediaId !== null),
  )
  @IsUUID()
  mediaId?: string | null;
}

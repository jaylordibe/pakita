import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  Equals,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { HEX_COLOUR } from '../../../common/constants/colour.constants';
import { TextBoxDto } from '../../../common/dto/text-box.dto';
import { ThemeFont, ThemeTextAlign } from '../../../common/enums/theme.enum';

/** A named look for slides, which any song (or the Bible) may use. */
export class CreateStyleDto {
  /**
   * The new style's id, when the client makes it (a laptop that saves while
   * offline). Repeating a create with the same id returns the style it made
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

  /** `#rrggbb`. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsString()
  @Matches(HEX_COLOUR, { message: 'textColor must be #rrggbb' })
  textColor!: string;

  @ApiProperty({ enum: ThemeFont, enumName: 'ThemeFont' })
  @IsEnum(ThemeFont)
  font!: ThemeFont;

  /** Text size as a percentage of the standard size. */
  @IsInt()
  @Min(50)
  @Max(200)
  textScale!: number;

  @ApiProperty({ enum: ThemeTextAlign, enumName: 'ThemeTextAlign' })
  @IsEnum(ThemeTextAlign)
  textAlign!: ThemeTextAlign;

  /** Where the text is fitted on the screen, and where it sits in the box. */
  @IsObject()
  @ValidateNested()
  @Type(() => TextBoxDto)
  textBox!: TextBoxDto;

  /**
   * `true` makes this the look of every song that names no style, in place
   * of the style that was. There is always one, so it is never set to
   * `false`: make another style the default instead.
   */
  @ApiPropertyOptional({ type: Boolean, enum: [true] })
  @IsOptional()
  @Equals(true, { message: 'make another style the default for songs instead' })
  isSongDefault?: boolean;

  /** As `isSongDefault`, for Bible passages. */
  @ApiPropertyOptional({ type: Boolean, enum: [true] })
  @IsOptional()
  @Equals(true, {
    message: 'make another style the default for the Bible instead',
  })
  isBibleDefault?: boolean;
}

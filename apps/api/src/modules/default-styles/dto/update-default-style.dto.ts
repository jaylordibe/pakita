import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsObject,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { HEX_COLOUR } from '../../../common/constants/colour.constants';
import { TextBoxDto } from '../../../common/dto/text-box.dto';
import { ThemeFont, ThemeTextAlign } from '../../../common/enums/theme.enum';

const toLowerCase = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

/**
 * A default style, written whole: how the workspace's slides of its kind look
 * where they set nothing of their own.
 */
export class UpdateDefaultStyleDto {
  /** `#rrggbb`. */
  @Transform(toLowerCase)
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
   * A saved background of this workspace, drawn under the text (the operator
   * can choose another live); `null`: black.
   */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  @ValidateIf((_dto, value) => value !== null)
  @IsUUID()
  backgroundId!: string | null;
}

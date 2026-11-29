import { ApiPropertyOptional } from '@nestjs/swagger';
import { plainToInstance, Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  registerDecorator,
  validateSync,
  ValidateNested,
  ValidationOptions,
} from 'class-validator';
import { HEX_COLOUR } from '../../../common/constants/colour.constants';
import { ThemeFont, ThemeTextAlign } from '../../../common/enums/theme.enum';
import { TextBoxDto } from '../../../common/dto/text-box.dto';

/** A slide's background when it is to be black, whatever its style's. */
export const BLACK_SLIDE_BACKGROUND = 'black';

const UUID_OR_BLACK =
  /^(black|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/**
 * How one slide looks where it differs from the workspace's song style: any
 * of a style's settings, each by the same rules. Anything it leaves out
 * follows the song style.
 */
export class SlideStyleDto {
  @ApiPropertyOptional({ enum: ThemeFont, enumName: 'ThemeFont' })
  @IsOptional()
  @IsEnum(ThemeFont)
  font?: ThemeFont;

  /** Text size as a percentage of the standard size. */
  @IsOptional()
  @IsInt()
  @Min(50)
  @Max(200)
  textScale?: number;

  /** `#rrggbb`. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsOptional()
  @IsString()
  @Matches(HEX_COLOUR, { message: 'textColor must be #rrggbb' })
  textColor?: string;

  @ApiPropertyOptional({ enum: ThemeTextAlign, enumName: 'ThemeTextAlign' })
  @IsOptional()
  @IsEnum(ThemeTextAlign)
  textAlign?: ThemeTextAlign;

  /** Where the text is fitted, and where it sits in that box. */
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => TextBoxDto)
  textBox?: TextBoxDto;

  /**
   * What is drawn under the slide's text while it is on screen: a saved
   * background of this workspace, or `black`. The operator's live choice
   * still wins.
   */
  @ApiPropertyOptional({ type: String, example: 'black' })
  @IsOptional()
  @IsString()
  @Matches(UUID_OR_BLACK, {
    message: 'backgroundId must be a background id or "black"',
  })
  backgroundId?: string;
}

/** A valid style, as the plain JSON a section stores. */
export function isSlideStyle(entry: unknown): boolean {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    return false;
  }
  return (
    validateSync(plainToInstance(SlideStyleDto, entry), {
      whitelist: true,
      forbidNonWhitelisted: true,
    }).length === 0
  );
}

/**
 * A style as stored: its own fields only (a colour in lowercase), or null
 * when it sets nothing.
 */
export function storedSlideStyle(
  style: SlideStyleDto | null,
): SlideStyleDto | null {
  if (style === null) return null;
  const stored: SlideStyleDto = {
    ...(style.font !== undefined && { font: style.font }),
    ...(style.textScale !== undefined && { textScale: style.textScale }),
    ...(style.textColor !== undefined && {
      textColor: style.textColor.trim().toLowerCase(),
    }),
    ...(style.textAlign !== undefined && { textAlign: style.textAlign }),
    ...(style.textBox !== undefined && {
      textBox: {
        left: style.textBox.left,
        top: style.textBox.top,
        width: style.textBox.width,
        height: style.textBox.height,
        verticalAlign: style.textBox.verticalAlign,
      },
    }),
    ...(style.backgroundId !== undefined && {
      backgroundId: style.backgroundId.toLowerCase(),
    }),
  };
  return Object.keys(stored).length > 0 ? stored : null;
}

// An array whose every entry is a slide style or null: a list by slide
// position where a gap means "as the song style". Nested objects in a list with
// gaps are checked here, as class-validator's nested validation does not
// allow nulls.
export function IsSlideStyleOrNullArray(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string): void => {
    registerDecorator({
      name: 'isSlideStyleOrNullArray',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return (
            Array.isArray(value) &&
            value.every((entry) => entry === null || isSlideStyle(entry))
          );
        },
        defaultMessage(): string {
          return '$property must be an array of slide styles (any of font, textScale, textColor, textAlign, textBox, backgroundId) or nulls';
        },
      },
    });
  };
}

import { ApiProperty } from '@nestjs/swagger';
import { plainToInstance, Type } from 'class-transformer';
import {
  IsEnum,
  IsObject,
  registerDecorator,
  validateSync,
  ValidateNested,
  ValidationOptions,
} from 'class-validator';
import { ThemeTextAlign } from '../../../common/enums/theme.enum';
import { ThemeTextBoxDto } from '../../themes/dto/theme-text-box.dto';

/**
 * One slide's own text box and alignment, drawn instead of its theme's (the
 * theme still gives the font, size and colour). The box follows the same
 * rules as a theme's.
 */
export class SlideLayoutDto {
  @IsObject()
  @ValidateNested()
  @Type(() => ThemeTextBoxDto)
  textBox!: ThemeTextBoxDto;

  @ApiProperty({ enum: ThemeTextAlign, enumName: 'ThemeTextAlign' })
  @IsEnum(ThemeTextAlign)
  textAlign!: ThemeTextAlign;
}

/** A valid layout, as the plain JSON a section stores. */
export function isSlideLayout(entry: unknown): boolean {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    return false;
  }
  return (
    validateSync(plainToInstance(SlideLayoutDto, entry), {
      whitelist: true,
      forbidNonWhitelisted: true,
    }).length === 0
  );
}

// An array whose every entry is a slide layout or null: a list by slide
// position where a gap means "follow the theme". Nested objects in a list
// with gaps are checked here, as class-validator's nested validation does
// not allow nulls.
export function IsSlideLayoutOrNullArray(
  validationOptions?: ValidationOptions,
) {
  return (object: object, propertyName: string): void => {
    registerDecorator({
      name: 'isSlideLayoutOrNullArray',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return (
            Array.isArray(value) &&
            value.every((entry) => entry === null || isSlideLayout(entry))
          );
        },
        defaultMessage(): string {
          return '$property must be an array of slide layouts (a textBox and a textAlign) or nulls';
        },
      },
    });
  };
}

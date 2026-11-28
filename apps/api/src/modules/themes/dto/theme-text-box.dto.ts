import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsInt, Max, Min } from 'class-validator';
import { SumAtMost } from '../../../common/decorators/sum-at-most.decorator';
import { ThemeTextVerticalAlign } from '../../../common/enums/theme.enum';

/**
 * Where on the screen a theme's text is fitted, in whole percentages of the
 * screen, and where the text sits inside that box. Always written whole, so
 * the box is checked as one value.
 */
export class ThemeTextBoxDto {
  /** The box's left edge, from the screen's left. */
  @IsInt()
  @Min(0)
  @Max(90)
  left!: number;

  /** The box's top edge, from the screen's top. */
  @IsInt()
  @Min(0)
  @Max(90)
  top!: number;

  /** At most `100 - left`, so the box stays on the screen. */
  @IsInt()
  @Min(10)
  @Max(100)
  @SumAtMost('left', 100)
  width!: number;

  /** At most `100 - top`, so the box stays on the screen. */
  @IsInt()
  @Min(10)
  @Max(100)
  @SumAtMost('top', 100)
  height!: number;

  @ApiProperty({
    enum: ThemeTextVerticalAlign,
    enumName: 'ThemeTextVerticalAlign',
  })
  @IsEnum(ThemeTextVerticalAlign)
  verticalAlign!: ThemeTextVerticalAlign;
}

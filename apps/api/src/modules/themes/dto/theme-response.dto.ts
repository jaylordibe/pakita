import { ApiProperty, ApiHideProperty } from '@nestjs/swagger';
import { Exclude } from 'class-transformer';
import type { Theme } from '@prisma/client';
import {
  ThemeBackground,
  ThemeFont,
  ThemeTextAlign,
  ThemeTextVerticalAlign,
} from '../../../common/enums/theme.enum';
import { ThemeTextBoxDto } from './theme-text-box.dto';

export class ThemeResponseDto {
  id!: string;
  workspaceId!: string;
  name!: string;
  @ApiProperty({ enum: ThemeBackground, enumName: 'ThemeBackground' })
  background!: ThemeBackground;
  backgroundColor!: string;
  /** A background video (`Media`) looping under the text, or null. */
  backgroundMediaId!: string | null;
  textColor!: string;
  @ApiProperty({ enum: ThemeFont, enumName: 'ThemeFont' })
  font!: ThemeFont;
  textScale!: number;
  @ApiProperty({ enum: ThemeTextAlign, enumName: 'ThemeTextAlign' })
  textAlign!: ThemeTextAlign;
  textBox!: ThemeTextBoxDto;
  isDefault!: boolean;
  /** The workspace sync version of the theme's latest change. */
  syncVersion!: number;
  createdAt!: Date;
  updatedAt!: Date;

  @ApiHideProperty() @Exclude() createdBy!: string | null;
  @ApiHideProperty() @Exclude() updatedBy!: string | null;
  @ApiHideProperty() @Exclude() deletedAt!: Date | null;
  @ApiHideProperty() @Exclude() deletedBy!: string | null;
  // Published as `textBox`.
  @ApiHideProperty() @Exclude() textBoxLeft!: number;
  @ApiHideProperty() @Exclude() textBoxTop!: number;
  @ApiHideProperty() @Exclude() textBoxWidth!: number;
  @ApiHideProperty() @Exclude() textBoxHeight!: number;
  @ApiHideProperty() @Exclude() textVerticalAlign!: string;

  constructor(row: Theme) {
    Object.assign(this, row);
    this.background = row.background as ThemeBackground;
    this.font = row.font as ThemeFont;
    this.textAlign = row.textAlign as ThemeTextAlign;
    this.textBox = {
      left: row.textBoxLeft,
      top: row.textBoxTop,
      width: row.textBoxWidth,
      height: row.textBoxHeight,
      verticalAlign: row.textVerticalAlign as ThemeTextVerticalAlign,
    };
  }
}

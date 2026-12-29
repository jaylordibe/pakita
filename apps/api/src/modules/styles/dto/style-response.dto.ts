import { ApiHideProperty, ApiProperty } from '@nestjs/swagger';
import { Exclude } from 'class-transformer';
import type { Style } from '@prisma/client';
import { TextBoxDto } from '../../../common/dto/text-box.dto';
import {
  ThemeFont,
  ThemeTextAlign,
  ThemeTextVerticalAlign,
} from '../../../common/enums/theme.enum';

/** A style's look columns, as the API publishes them. */
export function lookOf(row: {
  readonly textColor: string;
  readonly font: string;
  readonly textScale: number;
  readonly textAlign: string;
  readonly textBoxLeft: number;
  readonly textBoxTop: number;
  readonly textBoxWidth: number;
  readonly textBoxHeight: number;
  readonly textVerticalAlign: string;
}) {
  return {
    textColor: row.textColor,
    font: row.font as ThemeFont,
    textScale: row.textScale,
    textAlign: row.textAlign as ThemeTextAlign,
    textBox: {
      left: row.textBoxLeft,
      top: row.textBoxTop,
      width: row.textBoxWidth,
      height: row.textBoxHeight,
      verticalAlign: row.textVerticalAlign as ThemeTextVerticalAlign,
    },
  };
}

export class StyleResponseDto {
  id!: string;
  workspaceId!: string;
  name!: string;
  /** `#rrggbb`. */
  textColor!: string;
  @ApiProperty({ enum: ThemeFont, enumName: 'ThemeFont' })
  font!: ThemeFont;
  textScale!: number;
  @ApiProperty({ enum: ThemeTextAlign, enumName: 'ThemeTextAlign' })
  textAlign!: ThemeTextAlign;
  @ApiProperty({ type: TextBoxDto })
  textBox!: TextBoxDto;
  /** The look of every song that names no style. */
  isSongDefault!: boolean;
  /** The look of every Bible passage. */
  isBibleDefault!: boolean;
  /** The workspace sync version of the style's latest change. */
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

  constructor(row: Style) {
    Object.assign(this, row, lookOf(row));
  }
}

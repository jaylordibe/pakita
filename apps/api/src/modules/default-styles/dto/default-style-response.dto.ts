import { ApiHideProperty, ApiProperty } from '@nestjs/swagger';
import { Exclude } from 'class-transformer';
import type { DefaultStyle } from '@prisma/client';
import { TextBoxDto } from '../../../common/dto/text-box.dto';
import { DefaultStyleKind } from '../../../common/enums/default-style-kind.enum';
import {
  ThemeFont,
  ThemeTextAlign,
  ThemeTextVerticalAlign,
} from '../../../common/enums/theme.enum';

/** The stored row, or the built-in look for a kind the workspace never set. */
export type DefaultStyleSource =
  | DefaultStyle
  | (Omit<
      DefaultStyle,
      'id' | 'createdAt' | 'updatedAt' | 'createdBy' | 'updatedBy'
    > & { readonly id: null });

export class DefaultStyleResponseDto {
  workspaceId!: string;
  @ApiProperty({ enum: DefaultStyleKind, enumName: 'DefaultStyleKind' })
  kind!: DefaultStyleKind;
  textColor!: string;
  @ApiProperty({ enum: ThemeFont, enumName: 'ThemeFont' })
  font!: ThemeFont;
  textScale!: number;
  @ApiProperty({ enum: ThemeTextAlign, enumName: 'ThemeTextAlign' })
  textAlign!: ThemeTextAlign;
  @ApiProperty({ type: TextBoxDto })
  textBox!: TextBoxDto;
  /** A saved background drawn under the text; null: black. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  backgroundId!: string | null;
  /**
   * The workspace sync version of the style's latest change; 0 for the
   * built-in look, which the workspace has never changed.
   */
  syncVersion!: number;

  @ApiHideProperty() @Exclude() id!: string | null;
  @ApiHideProperty() @Exclude() createdAt?: Date;
  @ApiHideProperty() @Exclude() updatedAt?: Date;
  @ApiHideProperty() @Exclude() createdBy?: string | null;
  @ApiHideProperty() @Exclude() updatedBy?: string | null;
  // Published as `textBox`.
  @ApiHideProperty() @Exclude() textBoxLeft!: number;
  @ApiHideProperty() @Exclude() textBoxTop!: number;
  @ApiHideProperty() @Exclude() textBoxWidth!: number;
  @ApiHideProperty() @Exclude() textBoxHeight!: number;
  @ApiHideProperty() @Exclude() textVerticalAlign!: string;

  constructor(row: DefaultStyleSource) {
    Object.assign(this, row);
    this.kind = row.kind as DefaultStyleKind;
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

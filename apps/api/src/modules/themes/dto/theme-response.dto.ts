import { ApiProperty, ApiHideProperty } from '@nestjs/swagger';
import { Exclude } from 'class-transformer';
import type { Background, Theme } from '@prisma/client';
import { BackgroundKind } from '../../../common/enums/background-kind.enum';
import {
  ThemeBackground,
  ThemeFont,
  ThemeTextAlign,
  ThemeTextVerticalAlign,
} from '../../../common/enums/theme.enum';
import { ThemeTextBoxDto } from './theme-text-box.dto';

/** A theme with its default background, which the response is built from. */
export type ThemeWithBackground = Theme & {
  defaultBackground: Background | null;
};

/** What every theme query loads with the theme. */
export const THEME_INCLUDE = { defaultBackground: true } as const;

export class ThemeResponseDto {
  id!: string;
  workspaceId!: string;
  name!: string;
  /**
   * A saved background drawn under the text when the theme is presented,
   * until the operator chooses another live; null: black.
   */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  defaultBackgroundId!: string | null;
  /**
   * Deprecated (API level 12): the default background as desktops before
   * 0.3.0 read it. Computed from `defaultBackgroundId`, never stored.
   */
  @ApiProperty({
    enum: ThemeBackground,
    enumName: 'ThemeBackground',
    deprecated: true,
  })
  background!: ThemeBackground;
  /** Deprecated (API level 12): see `background`. */
  @ApiProperty({ deprecated: true })
  backgroundColor!: string;
  /** Deprecated (API level 12): see `background`. */
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    deprecated: true,
  })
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

  @ApiHideProperty() @Exclude() defaultBackground!: Background | null;

  constructor(row: ThemeWithBackground) {
    Object.assign(this, row);
    const background = row.defaultBackground;
    const kind = background?.kind as BackgroundKind | undefined;
    this.background =
      kind === BackgroundKind.GRADIENT
        ? (background!.gradient as ThemeBackground)
        : ThemeBackground.SOLID;
    this.backgroundColor = background?.color ?? '#000000';
    this.backgroundMediaId = background?.mediaId ?? null;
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

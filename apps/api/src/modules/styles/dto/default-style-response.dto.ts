import { ApiProperty } from '@nestjs/swagger';
import type { Style } from '@prisma/client';
import { TextBoxDto } from '../../../common/dto/text-box.dto';
import { DefaultStyleKind } from '../../../common/enums/default-style-kind.enum';
import { ThemeFont, ThemeTextAlign } from '../../../common/enums/theme.enum';
import { lookOf } from './style-response.dto';

/** The look and version of the style that is a kind's default. */
export type DefaultStyleSource = Omit<
  Style,
  | 'id'
  | 'name'
  | 'isSongDefault'
  | 'isBibleDefault'
  | 'createdAt'
  | 'updatedAt'
  | 'createdBy'
  | 'updatedBy'
  | 'deletedAt'
  | 'deletedBy'
>;

/**
 * The look of a kind of slide, as desktops older than API level 19 read it:
 * the workspace's style that is that kind's default.
 */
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
  /**
   * The workspace sync version of the style's latest change; 0 for the
   * built-in look, in a workspace that has no default of this kind.
   */
  syncVersion!: number;

  constructor(row: DefaultStyleSource, kind: DefaultStyleKind) {
    Object.assign(this, lookOf(row));
    this.workspaceId = row.workspaceId;
    this.kind = kind;
    this.syncVersion = row.syncVersion;
  }
}

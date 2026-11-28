import { ApiHideProperty, ApiProperty } from '@nestjs/swagger';
import { Exclude } from 'class-transformer';
import type { Background } from '@prisma/client';
import { BackgroundKind } from '../../../common/enums/background-kind.enum';
import { ThemeBackground } from '../../../common/enums/theme.enum';

export class BackgroundResponseDto {
  id!: string;
  workspaceId!: string;
  name!: string;
  @ApiProperty({ enum: BackgroundKind, enumName: 'BackgroundKind' })
  kind!: BackgroundKind;
  /** `#rrggbb`. */
  color!: string;
  @ApiProperty({
    enum: ThemeBackground,
    enumName: 'ThemeBackground',
    nullable: true,
  })
  gradient!: ThemeBackground | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  mediaId!: string | null;
  /** The workspace sync version of the background's latest change. */
  syncVersion!: number;
  createdAt!: Date;
  updatedAt!: Date;

  @ApiHideProperty() @Exclude() createdBy!: string | null;
  @ApiHideProperty() @Exclude() updatedBy!: string | null;
  @ApiHideProperty() @Exclude() deletedAt!: Date | null;
  @ApiHideProperty() @Exclude() deletedBy!: string | null;

  constructor(row: Background) {
    Object.assign(this, row);
    this.kind = row.kind as BackgroundKind;
    this.gradient = row.gradient as ThemeBackground | null;
  }
}

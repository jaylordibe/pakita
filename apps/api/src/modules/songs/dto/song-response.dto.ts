import {
  ApiExtraModels,
  ApiHideProperty,
  ApiProperty,
  getSchemaPath,
} from '@nestjs/swagger';
import { Exclude } from 'class-transformer';
import type {
  Song,
  SongArrangement,
  SongArrangementItem,
  SongSection,
} from '@prisma/client';
import { SongSectionKind } from '../../../common/enums/song-section-kind.enum';
import { SlideStyleDto } from './slide-style.dto';

export type SongWithContent = Song & {
  sections: SongSection[];
  arrangements: Array<SongArrangement & { items: SongArrangementItem[] }>;
};

@ApiExtraModels(SlideStyleDto)
export class SongSectionResponseDto {
  id!: string;
  @ApiProperty({ enum: SongSectionKind, enumName: 'SongSectionKind' })
  kind!: SongSectionKind;
  label!: string;
  lyrics!: string;
  /**
   * How each slide of `lyrics` looks where it differs from the song's
   * style, by slide position (a blank line starts a slide); null, or no
   * entry: as the song's style.
   */
  @ApiProperty({
    type: 'array',
    items: { nullable: true, allOf: [{ $ref: getSchemaPath(SlideStyleDto) }] },
  })
  slideStyles!: Array<SlideStyleDto | null>;
  /**
   * Each slide's shortcut key, by slide position (1–9, 0, or a letter other
   * than B and T); null, or no entry: none.
   */
  @ApiProperty({
    type: 'array',
    items: { type: 'string', nullable: true },
  })
  slideShortcutKeys!: Array<string | null>;
  position!: number;

  constructor(row: SongSection) {
    this.id = row.id;
    this.kind = row.kind as SongSectionKind;
    this.label = row.label;
    this.lyrics = row.lyrics;
    this.slideStyles = Array.isArray(row.slideStyles)
      ? (row.slideStyles as unknown as Array<SlideStyleDto | null>)
      : [];
    this.slideShortcutKeys = Array.isArray(row.slideShortcutKeys)
      ? (row.slideShortcutKeys as Array<string | null>)
      : [];
    this.position = row.position;
  }
}

export class SongArrangementResponseDto {
  id!: string;
  name!: string;
  isDefault!: boolean;
  position!: number;
  /** Section ids in presentation order; an id may repeat. */
  sectionIds!: string[];

  constructor(row: SongArrangement & { items: SongArrangementItem[] }) {
    this.id = row.id;
    this.name = row.name;
    this.isDefault = row.isDefault;
    this.position = row.position;
    this.sectionIds = [...row.items]
      .sort((first, second) => first.position - second.position)
      .map((arrangementItem) => arrangementItem.songSectionId);
  }
}

export class SongResponseDto {
  id!: string;
  workspaceId!: string;
  title!: string;
  artist!: string | null;
  isArchived!: boolean;
  /**
   * The style its slides are drawn with where they set nothing of their
   * own. Null, or a style deleted since: the workspace's song default.
   */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  styleId!: string | null;
  /** The workspace sync version of the song's latest change. */
  syncVersion!: number;
  createdAt!: Date;
  updatedAt!: Date;
  sections!: SongSectionResponseDto[];
  arrangements!: SongArrangementResponseDto[];

  @ApiHideProperty() @Exclude() createdBy!: string | null;
  @ApiHideProperty() @Exclude() updatedBy!: string | null;
  @ApiHideProperty() @Exclude() deletedAt!: Date | null;
  @ApiHideProperty() @Exclude() deletedBy!: string | null;

  constructor(row: SongWithContent) {
    const { sections, arrangements, ...song } = row;
    Object.assign(this, song);
    this.sections = [...sections]
      .sort((first, second) => first.position - second.position)
      .map((section) => new SongSectionResponseDto(section));
    this.arrangements = [...arrangements]
      .sort((first, second) => first.position - second.position)
      .map((arrangement) => new SongArrangementResponseDto(arrangement));
  }
}

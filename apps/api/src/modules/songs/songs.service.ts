import { Injectable } from '@nestjs/common';
import { Prisma, type SongSection } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { AppAbility } from '../../common/authorization/app-ability';
import { buildOrderBy } from '../../common/dto/meta-query.dto';
import { PaginationMeta } from '../../common/dto/paginated-response.dto';
import { AuditService } from '../../common/audit/audit.service';
import { Errors } from '../../common/errors/errors';
import { rejectNullFields } from '../../common/util/reject-null-fields.util';
import { PrismaService } from '../../prisma/prisma.service';
import { AbilityScopedQueryService } from '../authorization/ability-scoped-query.service';
import { PermissionCheckService } from '../authorization/permission-check.service';
import { SyncVersionService } from '../sync/sync-version.service';
import { SongSectionKind } from '../../common/enums/song-section-kind.enum';
import { CreateSongDto } from './dto/create-song.dto';
import {
  SongArrangementInputDto,
  SongSectionInputDto,
} from './dto/song-content.dto';
import {
  BLACK_SLIDE_BACKGROUND,
  type SlideStyleDto,
  storedSlideStyle,
} from './dto/slide-style.dto';
import { SongListQueryDto } from './dto/song-list-query.dto';
import type { SongWithContent } from './dto/song-response.dto';
import { UpdateSongDto } from './dto/update-song.dto';

export const SONG_CONTENT_INCLUDE = {
  sections: true,
  arrangements: { include: { items: true } },
} as const satisfies Prisma.SongInclude;

const SONG_SORTABLE_COLUMNS = ['title', 'createdAt', 'updatedAt'] as const;

const DEFAULT_ARRANGEMENT_NAME = 'Default';

/**
 * A workspace's song library. Every write is one transaction that also claims
 * the workspace's next sync version, so desktops receive the song — sections
 * and arrangements included — as one consistent change.
 */
@Injectable()
export class SongsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly abilityScopedQueryService: AbilityScopedQueryService,
    private readonly permissionCheckService: PermissionCheckService,
    private readonly syncVersionService: SyncVersionService,
    private readonly auditService: AuditService,
  ) {}

  async create(
    workspaceId: string,
    dto: CreateSongDto,
    actorId: string,
  ): Promise<SongWithContent> {
    const arrangements = resolveArrangements(dto.sections, dto.arrangements);
    assertShortcutKeysUnique(dto.sections, []);
    await this.assertSlideBackgroundsValid(workspaceId, dto.sections);
    const songId = await this.prisma.$transaction(async (transaction) => {
      const syncVersion = await this.syncVersionService.claimNextVersion(
        transaction,
        workspaceId,
      );
      const song = await transaction.song.create({
        data: {
          workspaceId,
          title: dto.title,
          artist: dto.artist || null,
          syncVersion,
          createdBy: actorId,
          updatedBy: actorId,
        },
      });
      await writeContent(transaction, song.id, dto.sections, arrangements, []);
      return song.id;
    });
    return this.loadById(workspaceId, songId);
  }

  async findPaginated(
    workspaceId: string,
    query: SongListQueryDto,
    ability: AppAbility,
  ): Promise<{ data: SongWithContent[]; meta: PaginationMeta }> {
    // A stranger to the workspace gets 404, not an empty library.
    this.abilityScopedQueryService.assertWorkspaceReachable(
      ability,
      'read',
      'Song',
      workspaceId,
    );
    const { page, perPage } = query;
    const where = this.abilityScopedQueryService.buildWhereOrEmpty(
      ability,
      'read',
      'Song',
      {
        workspaceId,
        isArchived: query.isArchived ?? false,
        ...buildSearchFilter(query.search),
      },
    );
    const [data, total] = await this.prisma.$transaction([
      this.prisma.scoped.song.findMany({
        where,
        include: SONG_CONTENT_INCLUDE,
        orderBy: buildOrderBy(query, SONG_SORTABLE_COLUMNS, 'title'),
        skip: (page - 1) * perPage,
        take: perPage,
      }),
      this.prisma.scoped.song.count({ where }),
    ]);
    return {
      data,
      meta: { page, perPage, total, totalPages: Math.ceil(total / perPage) },
    };
  }

  /** A song the caller cannot read is not found (404), never forbidden. */
  async findById(
    workspaceId: string,
    songId: string,
    ability: AppAbility,
  ): Promise<SongWithContent> {
    const song = await this.prisma.scoped.song.findFirst({
      where: this.abilityScopedQueryService.buildWhereOrEmpty(
        ability,
        'read',
        'Song',
        { id: songId, workspaceId },
      ),
      include: SONG_CONTENT_INCLUDE,
    });
    if (!song) throw Errors.resourceNotFound('Song');
    return song;
  }

  async update(
    workspaceId: string,
    songId: string,
    dto: UpdateSongDto,
    ability: AppAbility,
    actorId: string,
  ): Promise<SongWithContent> {
    rejectNullFields(dto, ['title', 'isArchived', 'sections', 'arrangements']);
    const existing = await this.findById(workspaceId, songId, ability);
    this.assertMayAct(ability, 'update', existing);
    if (dto.arrangements && !dto.sections) {
      throw Errors.validationFailed([
        {
          field: 'arrangements',
          constraints: ['arrangements can only be sent together with sections'],
        },
      ]);
    }
    const arrangements = dto.sections
      ? resolveArrangements(dto.sections, dto.arrangements)
      : undefined;
    if (dto.sections) {
      assertShortcutKeysUnique(dto.sections, existing.sections);
      await this.assertSlideBackgroundsValid(
        workspaceId,
        dto.sections,
        existing.sections,
      );
    }

    await this.prisma.$transaction(async (transaction) => {
      const syncVersion = await this.syncVersionService.claimNextVersion(
        transaction,
        workspaceId,
      );
      await transaction.song.update({
        where: { id: songId },
        data: {
          ...(dto.title !== undefined && { title: dto.title }),
          ...(dto.artist !== undefined && { artist: dto.artist || null }),
          ...(dto.isArchived !== undefined && { isArchived: dto.isArchived }),
          syncVersion,
          updatedBy: actorId,
        },
      });
      if (dto.sections && arrangements) {
        // Content is replaced as a whole: arrangements refer to sections, so
        // the two are only ever consistent when written together.
        await transaction.songArrangement.deleteMany({ where: { songId } });
        await transaction.songSection.deleteMany({ where: { songId } });
        await writeContent(
          transaction,
          songId,
          dto.sections,
          arrangements,
          existing.sections,
        );
      }
    });
    return this.loadById(workspaceId, songId);
  }

  /**
   * Copies a song into another workspace (a church sharing with its other
   * branches). The copy is independent: editing either never changes the
   * other. The caller must read the song here and add songs there; a
   * workspace they do not belong to is not found (404).
   */
  async copy(
    workspaceId: string,
    songId: string,
    targetWorkspaceId: string,
    ability: AppAbility,
    actorId: string,
  ): Promise<SongWithContent> {
    const source = await this.findById(workspaceId, songId, ability);
    this.abilityScopedQueryService.assertWorkspaceReachable(
      ability,
      'read',
      'Song',
      targetWorkspaceId,
    );
    this.permissionCheckService.assertCan(ability, 'create', 'Song', {
      workspaceId: targetWorkspaceId,
    });
    // A platform administrator holds every grant, even over a workspace that
    // no longer exists: the target must be a live workspace.
    const target = await this.prisma.scoped.workspace.findFirst({
      where: { id: targetWorkspaceId },
      select: { id: true },
    });
    if (!target) throw Errors.resourceNotFound('Workspace');
    // The source's section ids serve as the keys its arrangements refer to.
    const sections = [...source.sections]
      .sort((first, second) => first.position - second.position)
      .map((section) => ({
        key: section.id,
        kind: section.kind as SongSectionKind,
        label: section.label,
        lyrics: section.lyrics,
        // A style and a shortcut key belong to the slide, not the church:
        // they go along. Backgrounds are this church's own, so a slide's
        // background does not.
        slideStyles: storedSlideStyles(section).map(withoutBackground),
        slideShortcutKeys: storedShortcutKeys(section),
      }));
    const arrangements = [...source.arrangements]
      .sort((first, second) => first.position - second.position)
      .map((arrangement) => ({
        name: arrangement.name,
        isDefault: arrangement.isDefault,
        sectionKeys: [...arrangement.items]
          .sort((first, second) => first.position - second.position)
          .map((arrangementItem) => arrangementItem.songSectionId),
      }));
    const copy = await this.create(
      targetWorkspaceId,
      {
        title: source.title,
        ...(source.artist !== null && { artist: source.artist }),
        sections,
        arrangements,
      },
      actorId,
    );
    // Content crossing between workspaces leaves a record of where it came
    // from (never the lyrics themselves).
    await this.auditService.record({
      action: 'song.copied',
      actorId,
      metadata: {
        sourceWorkspaceId: workspaceId,
        sourceSongId: source.id,
        targetWorkspaceId,
        songId: copy.id,
      },
    });
    return copy;
  }

  /** Soft delete, so the deletion still reaches desktops as a tombstone. */
  async remove(
    workspaceId: string,
    songId: string,
    ability: AppAbility,
    actorId: string,
  ): Promise<void> {
    const existing = await this.findById(workspaceId, songId, ability);
    this.assertMayAct(ability, 'delete', existing);
    await this.prisma.$transaction(async (transaction) => {
      const syncVersion = await this.syncVersionService.claimNextVersion(
        transaction,
        workspaceId,
      );
      await transaction.song.update({
        where: { id: songId },
        data: {
          deletedAt: new Date(),
          deletedBy: actorId,
          updatedBy: actorId,
          syncVersion,
        },
      });
    });
  }

  // Every slide background is a background of this workspace (or black),
  // never another's. One the song already names may have been deleted since:
  // it stays (laptops draw that slide on black).
  private async assertSlideBackgroundsValid(
    workspaceId: string,
    sections: readonly SongSectionInputDto[],
    heldSections: readonly SongSection[] = [],
  ): Promise<void> {
    const backgroundsOf = (styles: ReadonlyArray<SlideStyleDto | null>) =>
      styles.flatMap((style) =>
        style?.backgroundId &&
        style.backgroundId.toLowerCase() !== BLACK_SLIDE_BACKGROUND
          ? [style.backgroundId.toLowerCase()]
          : [],
      );
    const held = new Set(
      heldSections.flatMap((section) =>
        backgroundsOf(storedSlideStyles(section)),
      ),
    );
    const named = [
      ...new Set(
        sections.flatMap((section) => backgroundsOf(section.slideStyles ?? [])),
      ),
    ].filter((backgroundId) => !held.has(backgroundId));
    if (named.length === 0) return;
    const live = new Set(
      (
        await this.prisma.scoped.background.findMany({
          where: { workspaceId, id: { in: named } },
          select: { id: true },
        })
      ).map((background) => background.id),
    );
    const problems = sections.flatMap((section, index) =>
      backgroundsOf(section.slideStyles ?? []).some(
        (backgroundId) => !live.has(backgroundId) && !held.has(backgroundId),
      )
        ? [
            {
              field: `sections[${index}].slideStyles`,
              constraints: ['no such background in this workspace'],
            },
          ]
        : [],
    );
    if (problems.length > 0) throw Errors.validationFailed(problems);
  }

  // The caller can already read the song (findById passed), so refusing the
  // write is a 403, not a 404.
  private assertMayAct(
    ability: AppAbility,
    action: 'update' | 'delete',
    song: SongWithContent,
  ): void {
    this.permissionCheckService.assertCan(ability, action, 'Song', {
      id: song.id,
      workspaceId: song.workspaceId,
    });
  }

  // After a write, inside the caller's authority already proven by the write.
  private async loadById(
    workspaceId: string,
    songId: string,
  ): Promise<SongWithContent> {
    return this.prisma.scoped.song.findFirstOrThrow({
      where: { id: songId, workspaceId },
      include: SONG_CONTENT_INCLUDE,
    });
  }
}

interface ResolvedArrangement {
  readonly name: string;
  readonly isDefault: boolean;
  readonly sectionKeys: readonly string[];
}

/**
 * Checks what the DTO validators cannot see across fields: section keys are
 * unique, every arrangement names existing sections, and exactly one
 * arrangement is the default. Without arrangements, one default arrangement
 * presents every section once, in order.
 */
export function resolveArrangements(
  sections: readonly SongSectionInputDto[],
  arrangements: readonly SongArrangementInputDto[] | undefined,
): ResolvedArrangement[] {
  const problems: Array<{ field: string; constraints: string[] }> = [];
  const keys = new Set<string>();
  sections.forEach((section, index) => {
    if (keys.has(section.key)) {
      problems.push({
        field: `sections[${index}].key`,
        constraints: [`section key "${section.key}" is used more than once`],
      });
    }
    keys.add(section.key);
  });

  if (!arrangements) {
    if (problems.length > 0) throw Errors.validationFailed(problems);
    return [
      {
        name: DEFAULT_ARRANGEMENT_NAME,
        isDefault: true,
        sectionKeys: sections.map((section) => section.key),
      },
    ];
  }

  arrangements.forEach((arrangement, index) => {
    const unknownKeys = arrangement.sectionKeys.filter((key) => !keys.has(key));
    if (unknownKeys.length > 0) {
      problems.push({
        field: `arrangements[${index}].sectionKeys`,
        constraints: [`unknown section key(s): ${unknownKeys.join(', ')}`],
      });
    }
  });
  const defaultCount = arrangements.filter(
    (arrangement) => arrangement.isDefault,
  ).length;
  if (defaultCount !== 1) {
    problems.push({
      field: 'arrangements',
      constraints: [
        `exactly one arrangement must be the default (found ${defaultCount})`,
      ],
    });
  }
  if (problems.length > 0) throw Errors.validationFailed(problems);
  return arrangements.map((arrangement) => ({ ...arrangement }));
}

/**
 * Writes a song's sections and arrangements. `heldSections` are the ones
 * being replaced: a section that omits `slideStyles` or `slideShortcutKeys`
 * keeps those of the held section whose id is its key, so a client that does
 * not know the field never erases them.
 */
async function writeContent(
  transaction: Prisma.TransactionClient,
  songId: string,
  sections: readonly SongSectionInputDto[],
  arrangements: readonly ResolvedArrangement[],
  heldSections: readonly SongSection[],
): Promise<void> {
  const heldById = new Map(heldSections.map((held) => [held.id, held]));
  const sectionIdByKey = new Map(
    sections.map((section) => [section.key, randomUUID()]),
  );
  await transaction.songSection.createMany({
    data: sections.map((section, position) => ({
      id: sectionIdByKey.get(section.key)!,
      songId,
      kind: section.kind,
      label: section.label,
      lyrics: section.lyrics,
      slideStyles: (section.slideStyles === undefined
        ? storedSlideStyles(heldById.get(section.key))
        : withoutTrailingGaps(
            section.slideStyles.map(storedSlideStyle),
          )) as unknown as Prisma.InputJsonValue,
      slideShortcutKeys: withoutTrailingGaps(shortcutKeysOf(section, heldById)),
      position,
    })),
  });
  const arrangementIds = arrangements.map(() => randomUUID());
  await transaction.songArrangement.createMany({
    data: arrangements.map((arrangement, position) => ({
      id: arrangementIds[position]!,
      songId,
      name: arrangement.name,
      isDefault: arrangement.isDefault,
      position,
    })),
  });
  await transaction.songArrangementItem.createMany({
    data: arrangements.flatMap((arrangement, arrangementPosition) =>
      arrangement.sectionKeys.map((key, position) => ({
        songArrangementId: arrangementIds[arrangementPosition]!,
        songSectionId: sectionIdByKey.get(key)!,
        position,
      })),
    ),
  });
}

function buildSearchFilter(search: string | undefined): Prisma.SongWhereInput {
  if (!search) return {};
  return {
    OR: [
      { title: { contains: search, mode: 'insensitive' } },
      { artist: { contains: search, mode: 'insensitive' } },
    ],
  };
}

/** A by-slide list without the nulls after its last entry. */
function withoutTrailingGaps<T>(
  entries: ReadonlyArray<T | null>,
): Array<T | null> {
  const kept = [...entries];
  while (kept.length > 0 && kept.at(-1) === null) kept.pop();
  return kept;
}

/** A stored section's styles; none for a section that is not there. */
function storedSlideStyles(
  section: SongSection | undefined,
): Array<SlideStyleDto | null> {
  return section && Array.isArray(section.slideStyles)
    ? (section.slideStyles as unknown as Array<SlideStyleDto | null>)
    : [];
}

/** A style without its background (another church's), or null if empty. */
function withoutBackground(style: SlideStyleDto | null): SlideStyleDto | null {
  if (!style) return null;
  const rest = { ...style };
  delete rest.backgroundId;
  return Object.keys(rest).length > 0 ? rest : null;
}

/** A stored section's shortcut keys; none for a section that is not there. */
function storedShortcutKeys(
  section: SongSection | undefined,
): Array<string | null> {
  return section && Array.isArray(section.slideShortcutKeys)
    ? (section.slideShortcutKeys as Array<string | null>)
    : [];
}

/** The keys a section will have: as sent, else as it holds them. */
function shortcutKeysOf(
  section: SongSectionInputDto,
  heldById: ReadonlyMap<string, SongSection>,
): Array<string | null> {
  return (
    section.slideShortcutKeys ?? storedShortcutKeys(heldById.get(section.key))
  );
}

/**
 * A shortcut key shows one slide, so it is on one slide of a song at most
 * (a section sung twice is still one slide).
 */
function assertShortcutKeysUnique(
  sections: readonly SongSectionInputDto[],
  heldSections: readonly SongSection[],
): void {
  const heldById = new Map(heldSections.map((held) => [held.id, held]));
  const seen = new Set<string>();
  const problems: Array<{ field: string; constraints: string[] }> = [];
  sections.forEach((section, index) => {
    for (const key of shortcutKeysOf(section, heldById)) {
      if (key === null) continue;
      if (seen.has(key)) {
        problems.push({
          field: `sections[${index}].slideShortcutKeys`,
          constraints: [`shortcut key "${key}" is on more than one slide`],
        });
      }
      seen.add(key);
    }
  });
  if (problems.length > 0) throw Errors.validationFailed(problems);
}

import '../../src/config/app-timezone';
import { expand } from 'dotenv-expand';
import * as dotenv from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

expand(dotenv.config({ override: false }));

/**
 * What the `default_styles` migration will do to each church, read before it
 * runs. Writes nothing.
 *
 *   pnpm default-styles:dry-run
 *
 * Per church: the theme that becomes its default styles (songs and Bible),
 * how many slides get a theme's look written into their own style, and every
 * playlist whose own theme is dropped (its songs and passages then take the
 * default styles). Run it before updating; once the migration has run there
 * are no themes left to read.
 */
interface ChurchRow {
  readonly id: string;
  readonly name: string;
  readonly defaultTheme: string | null;
  readonly themedSlides: number;
}

interface PlaylistRow {
  readonly workspaceId: string;
  readonly playlist: string;
  readonly theme: string;
}

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set.');
  }
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    const [state] = await prisma.$queryRaw<
      Array<{ hasThemes: boolean }>
    >`SELECT to_regclass('public.themes') IS NOT NULL AS "hasThemes"`;
    if (!state?.hasThemes) {
      console.log('No themes table: the migration has already run.');
      return;
    }
    const churches = await prisma.$queryRaw<ChurchRow[]>`
      SELECT "workspace"."id", "workspace"."name",
             (SELECT "theme"."name" FROM "themes" AS "theme"
              WHERE "theme"."workspace_id" = "workspace"."id"
                AND "theme"."is_default" AND "theme"."deleted_at" IS NULL
              ORDER BY "theme"."updated_at" DESC LIMIT 1) AS "defaultTheme",
             (SELECT count(*)::int
              FROM "song_sections" AS "section"
              JOIN "songs" AS "song" ON "song"."id" = "section"."song_id"
              CROSS JOIN LATERAL jsonb_array_elements_text("section"."slide_theme_ids") AS "slide" ("themeId")
              JOIN "themes" AS "theme" ON "theme"."id"::text = "slide"."themeId"
               AND "theme"."workspace_id" = "song"."workspace_id"
               AND "theme"."deleted_at" IS NULL
              WHERE "song"."workspace_id" = "workspace"."id") AS "themedSlides"
      FROM "workspaces" AS "workspace"
      WHERE "workspace"."deleted_at" IS NULL
      ORDER BY "workspace"."name"`;
    const playlists = await prisma.$queryRaw<PlaylistRow[]>`
      SELECT "playlist"."workspace_id" AS "workspaceId",
             "playlist"."name" AS "playlist", "theme"."name" AS "theme"
      FROM "playlists" AS "playlist"
      JOIN "themes" AS "theme" ON "theme"."id" = "playlist"."theme_id"
      WHERE "playlist"."deleted_at" IS NULL
      ORDER BY "playlist"."name"`;
    for (const church of churches) {
      console.log(`\n${church.name}`);
      console.log(
        `  Default styles (songs and Bible): ${
          church.defaultTheme
            ? `from the theme "${church.defaultTheme}"`
            : 'the built-in look (no default theme)'
        }`,
      );
      console.log(
        `  Slides given their theme's look as their own style: ${church.themedSlides}`,
      );
      const lost = playlists.filter(
        (playlist) => playlist.workspaceId === church.id,
      );
      console.log(
        lost.length === 0
          ? '  Playlists losing their theme: none'
          : `  Playlists losing their theme (they take the default styles):\n${lost
              .map(
                (playlist) => `    - ${playlist.playlist} (${playlist.theme})`,
              )
              .join('\n')}`,
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(
    '[default-styles:dry-run] failed:',
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
});

import '../../src/config/app-timezone';
import { expand } from 'dotenv-expand';
import * as dotenv from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { isEnvFileIgnored } from '../../src/config/configuration';

// As prisma.config.ts: under test only `.env.test`'s values apply.
if (!isEnvFileIgnored()) {
  expand(dotenv.config({ override: false }));
}

/**
 * What the `delete_media_no_background_shows` migration will delete, read
 * before it runs. Writes nothing.
 *
 *   pnpm background-media:dry-run
 *
 * Per church: every image and video no live background shows, with its size,
 * and the storage it frees. Once the migration has run, it lists none.
 */
interface UnusedMediaRow {
  readonly church: string;
  readonly name: string;
  readonly kind: string;
  readonly sizeBytes: number;
}

const megabytes = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set.');
  }
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    const unused = await prisma.$queryRaw<UnusedMediaRow[]>`
      SELECT "workspace"."name" AS "church", "media"."name",
             "media"."kind", "media"."size_bytes" AS "sizeBytes"
      FROM "media"
      JOIN "workspaces" AS "workspace" ON "workspace"."id" = "media"."workspace_id"
      WHERE "media"."deleted_at" IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM "backgrounds" AS "background"
          WHERE "background"."media_id" = "media"."id"
            AND "background"."deleted_at" IS NULL
        )
      ORDER BY "workspace"."name", "media"."name"`;
    if (unused.length === 0) {
      console.log(
        'Every image and video is shown by a background: nothing is deleted.',
      );
      return;
    }
    const churches = [...new Set(unused.map((row) => row.church))];
    for (const church of churches) {
      const rows = unused.filter((row) => row.church === church);
      const total = rows.reduce((sum, row) => sum + row.sizeBytes, 0);
      console.log(
        `\n${church}: ${rows.length} deleted, ${megabytes(total)} freed`,
      );
      for (const row of rows) {
        console.log(
          `  - ${row.name} (${row.kind}, ${megabytes(row.sizeBytes)})`,
        );
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(
    '[background-media:dry-run] failed:',
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
});

-- Backgrounds become their own layer, and slides can each have a theme.
--
-- A background (a colour, a gradient, or an image or video from the media
-- library) is saved once and chosen anywhere: as a theme's default, or by the
-- operator while live. Every live theme's own background moves into one,
-- named after the theme and set as its default, so nothing looks different;
-- the theme columns that held it are then dropped. Each new background and
-- each moved theme claims the workspace's next sync versions, as
-- SyncVersionService does, and every workspace's sync epoch is rotated (as a
-- restore does), so every laptop rebuilds its copy with the new shapes.
--
-- A song section's slides (its lyrics, split at blank lines) can each name a
-- theme, by position. Existing sections name none.

-- CreateTable
CREATE TABLE "backgrounds" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" UUID,
    "workspace_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "gradient" TEXT,
    "media_id" UUID,
    "sync_version" INTEGER NOT NULL,

    CONSTRAINT "backgrounds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "backgrounds_media_id_idx" ON "backgrounds"("media_id");
CREATE INDEX "backgrounds_workspace_id_sync_version_idx" ON "backgrounds"("workspace_id", "sync_version");

-- AddForeignKey
ALTER TABLE "backgrounds" ADD CONSTRAINT "backgrounds_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "backgrounds" ADD CONSTRAINT "backgrounds_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Invariants Prisma cannot express ─────────────────────────────────────────
-- A gradient background names its gradient; an image or video one its media.
ALTER TABLE "backgrounds" ADD CONSTRAINT "backgrounds_gradient_when_gradient"
    CHECK (("kind" = 'gradient') = ("gradient" IS NOT NULL));
ALTER TABLE "backgrounds" ADD CONSTRAINT "backgrounds_media_when_image_or_video"
    CHECK (("kind" = 'image' OR "kind" = 'video') = ("media_id" IS NOT NULL));

-- Themes: a default background instead of a background of their own.
ALTER TABLE "themes" ADD COLUMN "default_background_id" UUID;
CREATE INDEX "themes_default_background_id_idx" ON "themes"("default_background_id");
ALTER TABLE "themes" ADD CONSTRAINT "themes_default_background_id_fkey" FOREIGN KEY ("default_background_id") REFERENCES "backgrounds"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Every live theme's background, numbered per workspace for its versions.
CREATE TEMPORARY TABLE "moved_backgrounds" AS
SELECT
    "themes"."id" AS "theme_id",
    "themes"."workspace_id",
    "themes"."name",
    gen_random_uuid() AS "background_id",
    CASE
        WHEN "media"."kind" IS NOT NULL THEN "media"."kind"
        WHEN "themes"."background" = 'solid' THEN 'solid'
        ELSE 'gradient'
    END AS "kind",
    "themes"."background_color" AS "color",
    CASE
        WHEN "themes"."background_media_id" IS NULL AND "themes"."background" <> 'solid'
            THEN "themes"."background"
    END AS "gradient",
    "themes"."background_media_id" AS "media_id",
    row_number() OVER (PARTITION BY "themes"."workspace_id" ORDER BY "themes"."id") AS "position",
    count(*) OVER (PARTITION BY "themes"."workspace_id") AS "total"
FROM "themes"
LEFT JOIN "media" ON "media"."id" = "themes"."background_media_id"
WHERE "themes"."deleted_at" IS NULL;

-- A workspace with themes has a counter (each theme write claimed a version);
-- make sure of it all the same.
INSERT INTO "workspace_sync_states" ("workspace_id", "version", "updated_at")
SELECT DISTINCT "workspace_id", 0, now() FROM "moved_backgrounds"
ON CONFLICT ("workspace_id") DO NOTHING;

-- Each background first, then its theme, after the workspace's last version.
INSERT INTO "backgrounds" ("id", "updated_at", "workspace_id", "name", "kind", "color", "gradient", "media_id", "sync_version")
SELECT "moved"."background_id", now(), "moved"."workspace_id", "moved"."name", "moved"."kind",
       "moved"."color", "moved"."gradient", "moved"."media_id",
       "states"."version" + "moved"."position"
FROM "moved_backgrounds" AS "moved"
JOIN "workspace_sync_states" AS "states" ON "states"."workspace_id" = "moved"."workspace_id";

UPDATE "themes"
SET "default_background_id" = "moved"."background_id",
    "sync_version" = "states"."version" + "moved"."total" + "moved"."position"
FROM "moved_backgrounds" AS "moved"
JOIN "workspace_sync_states" AS "states" ON "states"."workspace_id" = "moved"."workspace_id"
WHERE "themes"."id" = "moved"."theme_id";

UPDATE "workspace_sync_states"
SET "version" = "version" + "moved"."total" * 2, "updated_at" = now()
FROM (SELECT DISTINCT "workspace_id", "total" FROM "moved_backgrounds") AS "moved"
WHERE "workspace_sync_states"."workspace_id" = "moved"."workspace_id";

DROP TABLE "moved_backgrounds";

-- Every laptop rebuilds its copy, as after a restore.
UPDATE "workspace_sync_states" SET "epoch" = gen_random_uuid(), "updated_at" = now();

-- The theme's own background goes.
ALTER TABLE "themes" DROP CONSTRAINT "themes_background_media_id_fkey";
DROP INDEX "themes_background_media_id_idx";
ALTER TABLE "themes" DROP COLUMN "background",
    DROP COLUMN "background_color",
    DROP COLUMN "background_media_id";

-- Slide themes, by position in each section's lyrics.
ALTER TABLE "song_sections" ADD COLUMN "slide_theme_ids" JSONB NOT NULL DEFAULT '[]';

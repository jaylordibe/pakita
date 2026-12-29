-- Named styles replace the two default styles.
--
-- A workspace keeps any number of styles, which songs and the Bible share. A
-- song names the one it uses (none: the song default), and a flag marks the
-- default for songs and the default for Bible passages.
--
-- Each default style becomes a style called "Songs" or "Bible" with its flag
-- set and the look it has, and keeps its sync version. A kind a workspace
-- never set gets a style with the built-in look it was drawn with, under a
-- version of its own, so every workspace has both defaults. No song names a
-- style yet, so every slide looks as it did.
--
-- Laptops read the same changes as before in the feed (`defaultStyles` is
-- computed from the flags), so no sync epoch is rotated.

-- CreateTable
CREATE TABLE "styles" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" UUID,
    "workspace_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "text_color" TEXT NOT NULL,
    "font" TEXT NOT NULL,
    "text_scale" INTEGER NOT NULL,
    "text_align" TEXT NOT NULL,
    "text_box_left" INTEGER NOT NULL,
    "text_box_top" INTEGER NOT NULL,
    "text_box_width" INTEGER NOT NULL,
    "text_box_height" INTEGER NOT NULL,
    "text_vertical_align" TEXT NOT NULL,
    "is_song_default" BOOLEAN NOT NULL DEFAULT false,
    "is_bible_default" BOOLEAN NOT NULL DEFAULT false,
    "sync_version" INTEGER NOT NULL,

    CONSTRAINT "styles_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "styles_workspace_id_sync_version_idx" ON "styles"("workspace_id", "sync_version");

-- AddForeignKey
ALTER TABLE "styles" ADD CONSTRAINT "styles_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Invariants Prisma cannot express ─────────────────────────────────────────
-- One live default per kind; the size in range, the box on the screen.
CREATE UNIQUE INDEX "styles_one_song_default_per_workspace" ON "styles"("workspace_id") WHERE "is_song_default" AND "deleted_at" IS NULL;
CREATE UNIQUE INDEX "styles_one_bible_default_per_workspace" ON "styles"("workspace_id") WHERE "is_bible_default" AND "deleted_at" IS NULL;
ALTER TABLE "styles" ADD CONSTRAINT "styles_text_scale_range" CHECK ("text_scale" BETWEEN 50 AND 200);
ALTER TABLE "styles" ADD CONSTRAINT "styles_text_box_on_screen"
    CHECK ("text_box_left" BETWEEN 0 AND 90 AND "text_box_top" BETWEEN 0 AND 90
           AND "text_box_width" BETWEEN 10 AND 100
           AND "text_box_height" BETWEEN 10 AND 100
           AND "text_box_left" + "text_box_width" <= 100
           AND "text_box_top" + "text_box_height" <= 100);

-- ── The default styles become styles ────────────────────────────────────────
INSERT INTO "styles" (
    "id", "created_at", "updated_at", "created_by", "updated_by", "workspace_id",
    "name", "text_color", "font", "text_scale", "text_align",
    "text_box_left", "text_box_top", "text_box_width", "text_box_height",
    "text_vertical_align", "is_song_default", "is_bible_default", "sync_version")
SELECT "id", "created_at", "updated_at", "created_by", "updated_by", "workspace_id",
       CASE "kind" WHEN 'song' THEN 'Songs' ELSE 'Bible' END,
       "text_color", "font", "text_scale", "text_align",
       "text_box_left", "text_box_top", "text_box_width", "text_box_height",
       "text_vertical_align", "kind" = 'song', "kind" = 'bible', "sync_version"
FROM "default_styles";

DROP TABLE "default_styles";

-- ── The built-in look for each kind a workspace never set ───────────────────
-- A workspace nobody synchronised or wrote to has no counter yet.
INSERT INTO "workspace_sync_states" ("workspace_id", "version", "updated_at")
SELECT "id", 0, now() FROM "workspaces"
ON CONFLICT ("workspace_id") DO NOTHING;

WITH "missing" AS (
    SELECT "workspaces"."id" AS "workspace_id",
           "kinds"."kind",
           row_number() OVER (
               PARTITION BY "workspaces"."id"
               ORDER BY "kinds"."position"
           )::int AS "position"
    FROM "workspaces"
    CROSS JOIN (VALUES ('song', 1), ('bible', 2)) AS "kinds" ("kind", "position")
    WHERE NOT EXISTS (
        SELECT 1
        FROM "styles"
        WHERE "styles"."workspace_id" = "workspaces"."id"
          AND CASE "kinds"."kind"
                  WHEN 'song' THEN "styles"."is_song_default"
                  ELSE "styles"."is_bible_default"
              END
    )
),
"claimed" AS (
    UPDATE "workspace_sync_states"
    SET "version" = "workspace_sync_states"."version" + "counts"."count",
        "updated_at" = now()
    FROM (
        SELECT "workspace_id", count(*)::int AS "count"
        FROM "missing"
        GROUP BY "workspace_id"
    ) AS "counts"
    WHERE "workspace_sync_states"."workspace_id" = "counts"."workspace_id"
    RETURNING "workspace_sync_states"."workspace_id",
              "workspace_sync_states"."version" - "counts"."count" AS "base"
)
INSERT INTO "styles" (
    "id", "updated_at", "workspace_id", "name",
    "text_color", "font", "text_scale", "text_align",
    "text_box_left", "text_box_top", "text_box_width", "text_box_height",
    "text_vertical_align", "is_song_default", "is_bible_default", "sync_version")
SELECT gen_random_uuid(), now(), "missing"."workspace_id",
       CASE "missing"."kind" WHEN 'song' THEN 'Songs' ELSE 'Bible' END,
       '#ffffff', 'sans', 100, 'center',
       5, 5, 90, 90,
       'middle', "missing"."kind" = 'song', "missing"."kind" = 'bible',
       "claimed"."base" + "missing"."position"
FROM "missing"
JOIN "claimed" ON "claimed"."workspace_id" = "missing"."workspace_id";

-- ── A song's own style ──────────────────────────────────────────────────────
ALTER TABLE "songs" ADD COLUMN "style_id" UUID;
CREATE INDEX "songs_style_id_idx" ON "songs"("style_id");
ALTER TABLE "songs" ADD CONSTRAINT "songs_style_id_fkey" FOREIGN KEY ("style_id") REFERENCES "styles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

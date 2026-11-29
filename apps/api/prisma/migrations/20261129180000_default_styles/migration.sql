-- Default styles replace themes.
--
-- A workspace gets two default styles, one for songs and one for Bible
-- passages: how a slide looks where it sets nothing of its own. Both start as
-- the workspace's default theme (its look and its default background); a
-- workspace with no default theme gets no rows and keeps the built-in look,
-- as it has today.
--
-- Every slide that names a live theme gets that theme's text look (font,
-- size, colour, alignment and box) written into its own slide style, with the
-- slide's own settings winning, so it looks as it did. A slide theme's
-- background was never drawn, so none is written. A slide naming a deleted
-- theme was drawn with the song's look, and is left as it is.
--
-- Lost, by decision: a playlist's own theme. Its songs and passages take the
-- default styles. `pnpm default-styles:dry-run` lists them per church before
-- the update.
--
-- Themes, playlist themes and slide themes are then dropped, and every
-- workspace's sync epoch is rotated (as a restore does), so every laptop
-- rebuilds its copy with the new shapes.

-- CreateTable
CREATE TABLE "default_styles" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "workspace_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "text_color" TEXT NOT NULL,
    "font" TEXT NOT NULL,
    "text_scale" INTEGER NOT NULL,
    "text_align" TEXT NOT NULL,
    "text_box_left" INTEGER NOT NULL,
    "text_box_top" INTEGER NOT NULL,
    "text_box_width" INTEGER NOT NULL,
    "text_box_height" INTEGER NOT NULL,
    "text_vertical_align" TEXT NOT NULL,
    "background_id" UUID,
    "sync_version" INTEGER NOT NULL,

    CONSTRAINT "default_styles_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "default_styles_workspace_id_kind_key" ON "default_styles"("workspace_id", "kind");
CREATE INDEX "default_styles_background_id_idx" ON "default_styles"("background_id");
CREATE INDEX "default_styles_workspace_id_sync_version_idx" ON "default_styles"("workspace_id", "sync_version");

-- AddForeignKey
ALTER TABLE "default_styles" ADD CONSTRAINT "default_styles_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "default_styles" ADD CONSTRAINT "default_styles_background_id_fkey" FOREIGN KEY ("background_id") REFERENCES "backgrounds"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── Invariants Prisma cannot express ─────────────────────────────────────────
-- As a theme's were: the size in range, the box on the screen.
ALTER TABLE "default_styles" ADD CONSTRAINT "default_styles_text_scale_range" CHECK ("text_scale" BETWEEN 50 AND 200);
ALTER TABLE "default_styles" ADD CONSTRAINT "default_styles_text_box_on_screen"
    CHECK ("text_box_left" BETWEEN 0 AND 90 AND "text_box_top" BETWEEN 0 AND 90
           AND "text_box_width" BETWEEN 10 AND 100
           AND "text_box_height" BETWEEN 10 AND 100
           AND "text_box_left" + "text_box_width" <= 100
           AND "text_box_top" + "text_box_height" <= 100);

-- ── Each workspace's default theme becomes both its default styles ──────────
CREATE TEMPORARY TABLE "default_themes" AS
SELECT DISTINCT ON ("workspace_id") *
FROM "themes"
WHERE "is_default" AND "deleted_at" IS NULL
ORDER BY "workspace_id", "updated_at" DESC;

-- A workspace with themes has a counter (each theme write claimed a version);
-- make sure of it all the same.
INSERT INTO "workspace_sync_states" ("workspace_id", "version", "updated_at")
SELECT "workspace_id", 0, now() FROM "default_themes"
ON CONFLICT ("workspace_id") DO NOTHING;

-- Songs first, then Bible, after the workspace's last version.
INSERT INTO "default_styles" (
    "id", "updated_at", "created_by", "updated_by", "workspace_id", "kind",
    "text_color", "font", "text_scale", "text_align",
    "text_box_left", "text_box_top", "text_box_width", "text_box_height",
    "text_vertical_align", "background_id", "sync_version")
SELECT gen_random_uuid(), now(), "theme"."updated_by", "theme"."updated_by",
       "theme"."workspace_id", "kinds"."kind",
       "theme"."text_color", "theme"."font", "theme"."text_scale", "theme"."text_align",
       "theme"."text_box_left", "theme"."text_box_top", "theme"."text_box_width", "theme"."text_box_height",
       "theme"."text_vertical_align", "theme"."default_background_id",
       "states"."version" + "kinds"."position"
FROM "default_themes" AS "theme"
JOIN "workspace_sync_states" AS "states" ON "states"."workspace_id" = "theme"."workspace_id"
CROSS JOIN (VALUES ('song', 1), ('bible', 2)) AS "kinds" ("kind", "position");

UPDATE "workspace_sync_states"
SET "version" = "version" + 2, "updated_at" = now()
FROM "default_themes"
WHERE "workspace_sync_states"."workspace_id" = "default_themes"."workspace_id";

DROP TABLE "default_themes";

-- ── Slide themes become slide styles ────────────────────────────────────────
-- Position by position over the longer of the two arrays: a live theme of
-- the song's workspace gives its look, under the slide's own style.
UPDATE "song_sections"
SET "slide_styles" = "merged"."styles"
FROM (
    SELECT "slides"."section_id",
           jsonb_agg("slides"."style" ORDER BY "slides"."position") AS "styles"
    FROM (
        SELECT "section"."id" AS "section_id",
               "positions"."position",
               CASE
                   WHEN "theme"."id" IS NULL
                       THEN COALESCE("section"."slide_styles" -> "positions"."position", 'null'::jsonb)
                   ELSE jsonb_build_object(
                            'font', "theme"."font",
                            'textScale', "theme"."text_scale",
                            'textColor', "theme"."text_color",
                            'textAlign', "theme"."text_align",
                            'textBox', jsonb_build_object(
                                'left', "theme"."text_box_left",
                                'top', "theme"."text_box_top",
                                'width', "theme"."text_box_width",
                                'height', "theme"."text_box_height",
                                'verticalAlign', "theme"."text_vertical_align"))
                        || CASE
                               WHEN jsonb_typeof("section"."slide_styles" -> "positions"."position") = 'object'
                                   THEN "section"."slide_styles" -> "positions"."position"
                               ELSE '{}'::jsonb
                           END
               END AS "style"
        FROM "song_sections" AS "section"
        JOIN "songs" AS "song" ON "song"."id" = "section"."song_id"
        CROSS JOIN LATERAL generate_series(
            0,
            GREATEST(jsonb_array_length("section"."slide_theme_ids"),
                     jsonb_array_length("section"."slide_styles")) - 1
        ) AS "positions" ("position")
        LEFT JOIN "themes" AS "theme"
            ON "theme"."id"::text = ("section"."slide_theme_ids" -> "positions"."position") #>> '{}'
           AND "theme"."workspace_id" = "song"."workspace_id"
           AND "theme"."deleted_at" IS NULL
        WHERE jsonb_array_length("section"."slide_theme_ids") > 0
    ) AS "slides"
    GROUP BY "slides"."section_id"
) AS "merged"
WHERE "song_sections"."id" = "merged"."section_id";

-- Every laptop rebuilds its copy, as after a restore.
UPDATE "workspace_sync_states" SET "epoch" = gen_random_uuid(), "updated_at" = now();

-- ── Themes go ───────────────────────────────────────────────────────────────
ALTER TABLE "song_sections" DROP COLUMN "slide_theme_ids";
ALTER TABLE "playlists" DROP CONSTRAINT "playlists_theme_id_fkey";
ALTER TABLE "playlists" DROP COLUMN "theme_id";
DROP TABLE "themes";

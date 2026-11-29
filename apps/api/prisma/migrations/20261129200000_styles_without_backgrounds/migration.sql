-- A background is chosen live, never by a style.
--
-- The operator picks what is drawn under the text while presenting (and it
-- stays until they change it), so neither a default style nor a slide names
-- one: every presentation starts on black. The default styles' background
-- goes, and so does `backgroundId` in every slide style (a style left with
-- nothing else becomes null, as an empty style is stored). Every workspace's
-- sync epoch is rotated, so every laptop rebuilds its copy without them.

-- Default styles: no background.
ALTER TABLE "default_styles" DROP CONSTRAINT "default_styles_background_id_fkey";
DROP INDEX "default_styles_background_id_idx";
ALTER TABLE "default_styles" DROP COLUMN "background_id";

-- Slide styles: no background.
UPDATE "song_sections"
SET "slide_styles" = (
    SELECT jsonb_agg(
               CASE
                   WHEN jsonb_typeof("style"."entry") = 'object'
                       THEN COALESCE(NULLIF("style"."entry" - 'backgroundId', '{}'::jsonb), 'null'::jsonb)
                   ELSE "style"."entry"
               END
               ORDER BY "style"."position")
    FROM jsonb_array_elements("song_sections"."slide_styles") WITH ORDINALITY AS "style" ("entry", "position")
)
WHERE jsonb_path_exists("slide_styles", '$[*].backgroundId');

-- Every laptop rebuilds its copy, as after a restore.
UPDATE "workspace_sync_states" SET "epoch" = gen_random_uuid(), "updated_at" = now();

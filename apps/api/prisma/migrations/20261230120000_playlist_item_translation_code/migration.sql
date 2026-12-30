-- A playlist passage keeps its translation's code as well as its id.
--
-- Correcting a translation means deleting it and importing it again, which
-- gives it a new id: every passage that named the old one stayed "not ready"
-- for good. With the code kept, publishing it again points those passages at
-- the new translation. A passage whose translation is already gone keeps no
-- code: nothing says which one it was.
ALTER TABLE "playlist_items" ADD COLUMN "bible_translation_code" TEXT;

UPDATE "playlist_items"
SET "bible_translation_code" = "bible_translations"."code"
FROM "bible_translations"
WHERE "playlist_items"."bible_translation_id" = "bible_translations"."id";

CREATE INDEX "playlist_items_bible_translation_code_idx" ON "playlist_items"("bible_translation_code");

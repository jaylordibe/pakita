-- A song section's slides can each set their own text box and alignment, by
-- position (a blank line starts a slide), drawn instead of their theme's.
-- An entry is null, or no entry at all, to follow the theme. Existing
-- sections set none, so nothing looks different.
ALTER TABLE "song_sections" ADD COLUMN "slide_layouts" JSONB NOT NULL DEFAULT '[]';

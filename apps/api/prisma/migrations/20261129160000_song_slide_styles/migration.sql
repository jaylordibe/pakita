-- A slide's own look grows from a text box and alignment to any of its
-- theme's settings and a background, so the column takes that name. The
-- layouts already stored are valid styles as they are.
ALTER TABLE "song_sections" RENAME COLUMN "slide_layouts" TO "slide_styles";

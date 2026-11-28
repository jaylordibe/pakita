-- A theme's text box: where on the screen the text is fitted, in whole
-- percentages of the screen, and where the text sits inside it.
--
-- The defaults are the whole screen less a 5% margin, with the text in the
-- middle: what every theme looked like before, so existing rows keep their
-- look and an older desktop that sends no box still creates a valid theme.

-- AlterTable
ALTER TABLE "themes"
    ADD COLUMN "text_box_left" INTEGER NOT NULL DEFAULT 5,
    ADD COLUMN "text_box_top" INTEGER NOT NULL DEFAULT 5,
    ADD COLUMN "text_box_width" INTEGER NOT NULL DEFAULT 90,
    ADD COLUMN "text_box_height" INTEGER NOT NULL DEFAULT 90,
    ADD COLUMN "text_vertical_align" TEXT NOT NULL DEFAULT 'middle';

-- ── Invariants Prisma cannot express ─────────────────────────────────────────
-- The box stays on the screen and never shrinks to nothing.
ALTER TABLE "themes" ADD CONSTRAINT "themes_text_box_on_screen"
    CHECK ("text_box_left" BETWEEN 0 AND 90 AND "text_box_top" BETWEEN 0 AND 90
           AND "text_box_width" BETWEEN 10 AND 100
           AND "text_box_height" BETWEEN 10 AND 100
           AND "text_box_left" + "text_box_width" <= 100
           AND "text_box_top" + "text_box_height" <= 100);

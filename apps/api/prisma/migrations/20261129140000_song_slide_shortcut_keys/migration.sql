-- A song section's slides can each have a shortcut key, by position (a
-- blank line starts a slide): one press, while the song is live, shows that
-- slide. An entry is null, or no entry at all, for none. Existing sections
-- have none, so their automatic numbered keys stay as they are.
ALTER TABLE "song_sections" ADD COLUMN "slide_shortcut_keys" JSONB NOT NULL DEFAULT '[]';

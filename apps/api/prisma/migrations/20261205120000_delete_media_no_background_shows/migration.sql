-- A background owns its image or video.
--
-- A background's file is uploaded for it and deleted with it (or when it is
-- given another), so the app no longer offers a library of files to choose
-- from. A file no live background shows would sit unseen, counting toward
-- the church's storage: each is deleted here, as a delete through the API
-- does it. The row is marked deleted with a sync version of its own (claimed
-- from its workspace's counter), so laptops receive its tombstone and drop
-- their copy, and its stored file is marked for the reclaim sweep.
-- `pnpm background-media:dry-run` lists them first.
WITH "unused" AS (
    SELECT "media"."id",
           "media"."workspace_id",
           "media"."file_asset_id",
           row_number() OVER (
               PARTITION BY "media"."workspace_id"
               ORDER BY "media"."created_at", "media"."id"
           )::int AS "position"
    FROM "media"
    WHERE "media"."deleted_at" IS NULL
      AND NOT EXISTS (
          SELECT 1
          FROM "backgrounds"
          WHERE "backgrounds"."media_id" = "media"."id"
            AND "backgrounds"."deleted_at" IS NULL
      )
),
"claimed" AS (
    UPDATE "workspace_sync_states"
    SET "version" = "workspace_sync_states"."version" + "counts"."count",
        "updated_at" = now()
    FROM (
        SELECT "workspace_id", count(*)::int AS "count"
        FROM "unused"
        GROUP BY "workspace_id"
    ) AS "counts"
    WHERE "workspace_sync_states"."workspace_id" = "counts"."workspace_id"
    RETURNING "workspace_sync_states"."workspace_id",
              "workspace_sync_states"."version" - "counts"."count" AS "base"
),
"released" AS (
    UPDATE "file_assets"
    SET "status" = 'deleting',
        "expires_at" = NULL,
        "updated_at" = now()
    FROM "unused"
    WHERE "file_assets"."id" = "unused"."file_asset_id"
    RETURNING "file_assets"."id"
)
UPDATE "media"
SET "deleted_at" = now(),
    "file_asset_id" = NULL,
    "updated_at" = now(),
    "sync_version" = "claimed"."base" + "unused"."position"
FROM "unused"
JOIN "claimed" ON "claimed"."workspace_id" = "unused"."workspace_id"
WHERE "media"."id" = "unused"."id";

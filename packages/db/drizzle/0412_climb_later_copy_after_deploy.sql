-- Runs the copy of 0411 once more (#6002, see docs/product/climb-later.md).
--
-- 0411 ran before its server was live. Until it was, the old server still saved
-- into `user_climb_later`, from the browser app and test builds, and those climbs
-- were missing from the list. The server now running writes `user_favorites` only,
-- so this run is the last one needed.
--
-- The same statement as 0411: it adds the rows that are missing, and changes or
-- deletes none. A climb taken off through the new server has lost its row in the
-- old table too (`deleteSavedClimb`), so it does not come back.
INSERT INTO "user_favorites" ("user_id", "board_name", "climb_uuid", "angle", "created_at", "updated_at")
SELECT "saved"."user_id", "saved"."board_type", "saved"."climb_uuid", COALESCE("saved"."angle", 0), "saved"."saved_at", now()
FROM "user_climb_later" "saved"
WHERE NOT EXISTS (
  SELECT 1 FROM "user_favorites" "kept"
  WHERE "kept"."user_id" = "saved"."user_id" AND "kept"."climb_uuid" = "saved"."climb_uuid"
)
ON CONFLICT DO NOTHING;

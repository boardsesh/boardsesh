-- Climb later is the climber's favourites from here on (#6002, see
-- docs/product/climb-later.md). Every climb saved in `user_climb_later`, which
-- test builds and the browser app have written since 25 December 2026, becomes a
-- favourite where the climber has none for it. The mirror is given up; an unknown
-- angle is 0, as a favourite stores it.
--
-- Adds rows, and changes or deletes none. It walks `user_climb_later`, so its cost
-- follows that small table, not the size of `user_favorites`. `updated_at` is now,
-- not the save time: the phones pull favourites by it.
--
-- Safe to run again, and it has to be, once, after the deploy of the server that
-- writes favourites: until then the old server still saves into the old table. See
-- "Release step" in docs/product/climb-later.md. A climb the new server took off the
-- list has lost its row here too (`deleteSavedClimb`), so a second run does not
-- bring it back. A heart taken off through the old server after this ran can.
INSERT INTO "user_favorites" ("user_id", "board_name", "climb_uuid", "angle", "created_at", "updated_at")
SELECT "saved"."user_id", "saved"."board_type", "saved"."climb_uuid", COALESCE("saved"."angle", 0), "saved"."saved_at", now()
FROM "user_climb_later" "saved"
WHERE NOT EXISTS (
  SELECT 1 FROM "user_favorites" "kept"
  WHERE "kept"."user_id" = "saved"."user_id" AND "kept"."climb_uuid" = "saved"."climb_uuid"
)
ON CONFLICT DO NOTHING;

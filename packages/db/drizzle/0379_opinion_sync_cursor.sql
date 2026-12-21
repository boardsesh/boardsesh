-- Build before enabling opinion writes or loading tick history. This locks
-- out existing Kilter writes until commit. Only schedule a transactional build
-- if that pause is acceptable. See docs/data/climb-opinions.md before rollout.
CREATE INDEX "board_climb_ratings_sync_cursor_idx" ON "board_climb_ratings" USING btree ("user_id","updated_at","id");

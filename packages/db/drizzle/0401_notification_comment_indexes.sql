-- For deleting a comment, and a video with its comments. Both delete the notices about each
-- comment first, and the foreign key on "comment_id" empties that column for every comment
-- that goes. Without an index each of those reads the whole table: on a million notices,
-- deleting a video with 50 comments took 4.6 s. With them it still reads the table once,
-- for the notices about the video itself.
--
-- The migrator wraps this in a transaction, so CREATE INDEX CONCURRENTLY is not possible
-- here, and a plain one holds back every write to "notifications" while it builds. When
-- the table is large in production, build both there by hand first, one at a time and
-- outside a transaction. This is then a no-op there, and still builds them everywhere else:
--
--   CREATE INDEX CONCURRENTLY "notifications_comment_idx"
--     ON "notifications" USING btree ("comment_id");
--   CREATE INDEX CONCURRENTLY "notifications_comment_entity_idx"
--     ON "notifications" USING btree ("entity_id") WHERE "notifications"."entity_type" = 'comment';
--
-- One that failed stays behind as INVALID, and this would not replace it: drop it first.
-- See "Indexes on a large, write-hot table" in docs/operations/db-migrations.md.
CREATE INDEX IF NOT EXISTS "notifications_comment_idx" ON "notifications" USING btree ("comment_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notifications_comment_entity_idx" ON "notifications" USING btree ("entity_id") WHERE "notifications"."entity_type" = 'comment';

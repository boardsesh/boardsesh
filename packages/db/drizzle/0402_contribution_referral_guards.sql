CREATE TABLE "contribution_override_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"source_id" text NOT NULL,
	"action" text NOT NULL,
	"reason" text NOT NULL,
	"admin_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contribution_override_events_action_check" CHECK ("contribution_override_events"."action" IN ('vetoed', 'restored'))
);
--> statement-breakpoint
CREATE INDEX "contribution_override_events_identity_idx" ON "contribution_override_events" USING btree ("user_id","kind","source_id","created_at");--> statement-breakpoint
CREATE INDEX "contribution_override_events_source_idx" ON "contribution_override_events" USING btree ("source_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "contribution_points_referral_once_idx" ON "contribution_points" USING btree ("kind","source_id") WHERE "contribution_points"."revoked_at" IS NULL AND "contribution_points"."kind" IN ('community_referral_activation', 'community_referral_retention');
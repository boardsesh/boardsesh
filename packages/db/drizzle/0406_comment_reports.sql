CREATE TABLE "comment_reports" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"comment_uuid" text NOT NULL,
	"author_id" text NOT NULL,
	"entity_type" "social_entity_type" NOT NULL,
	"entity_id" text NOT NULL,
	"reporter_id" text,
	"reason" text NOT NULL,
	"note" text,
	"seen_body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	"outcome" text,
	CONSTRAINT "comment_reports_not_own" CHECK ("comment_reports"."author_id" <> "comment_reports"."reporter_id")
);
--> statement-breakpoint
ALTER TABLE "comment_reports" ADD CONSTRAINT "comment_reports_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_reports" ADD CONSTRAINT "comment_reports_reporter_id_users_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_reports" ADD CONSTRAINT "comment_reports_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "comment_reports_reporter_idx" ON "comment_reports" USING btree ("reporter_id","comment_uuid") WHERE "comment_reports"."reporter_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "comment_reports_comment_idx" ON "comment_reports" USING btree ("comment_uuid","id");--> statement-breakpoint
CREATE INDEX "comment_reports_author_idx" ON "comment_reports" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "comment_reports_waiting_idx" ON "comment_reports" USING btree ("id") WHERE "comment_reports"."resolved_at" IS NULL;
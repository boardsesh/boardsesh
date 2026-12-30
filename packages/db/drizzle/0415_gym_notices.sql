CREATE TABLE "gym_notice_reports" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"notice_id" uuid NOT NULL,
	"reporter_id" text,
	"reason" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	"outcome" text
);
--> statement-breakpoint
CREATE TABLE "gym_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"gym_id" bigint NOT NULL,
	"author_user_id" text,
	"posted_by_staff" boolean NOT NULL,
	"body" varchar(280) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" text,
	"removal_reason" text,
	CONSTRAINT "gym_notices_removal_check" CHECK (("gym_notices"."removed_at" IS NULL) = ("gym_notices"."removal_reason" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "gym_notice_reports" ADD CONSTRAINT "gym_notice_reports_notice_id_gym_notices_id_fk" FOREIGN KEY ("notice_id") REFERENCES "public"."gym_notices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gym_notice_reports" ADD CONSTRAINT "gym_notice_reports_reporter_id_users_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gym_notice_reports" ADD CONSTRAINT "gym_notice_reports_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gym_notices" ADD CONSTRAINT "gym_notices_gym_id_gyms_id_fk" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gym_notices" ADD CONSTRAINT "gym_notices_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gym_notices" ADD CONSTRAINT "gym_notices_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "gym_notice_reports_reporter_idx" ON "gym_notice_reports" USING btree ("reporter_id","notice_id") WHERE "gym_notice_reports"."reporter_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "gym_notice_reports_notice_idx" ON "gym_notice_reports" USING btree ("notice_id","id");--> statement-breakpoint
CREATE INDEX "gym_notice_reports_waiting_idx" ON "gym_notice_reports" USING btree ("id") WHERE "gym_notice_reports"."resolved_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "gym_notices_live_idx" ON "gym_notices" USING btree ("gym_id") WHERE "gym_notices"."removed_at" IS NULL;--> statement-breakpoint
CREATE INDEX "gym_notices_gym_created_idx" ON "gym_notices" USING btree ("gym_id","created_at");
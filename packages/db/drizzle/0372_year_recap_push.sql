ALTER TYPE "public"."notification_type" ADD VALUE 'year_recap_ready';--> statement-breakpoint
CREATE TABLE "user_year_recap_pushes" (
	"user_id" text NOT NULL,
	"recap_year" integer NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"sends" integer,
	"send_hour_utc" smallint,
	"claimed_at" timestamp with time zone,
	CONSTRAINT "user_year_recap_pushes_user_id_recap_year_pk" PRIMARY KEY("user_id","recap_year")
);
--> statement-breakpoint
ALTER TABLE "user_year_recap_pushes" ADD CONSTRAINT "user_year_recap_pushes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "user_year_recap_pushes_due_idx" ON "user_year_recap_pushes" USING btree ("recap_year","send_hour_utc") WHERE "user_year_recap_pushes"."claimed_at" IS NULL;
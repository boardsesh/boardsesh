ALTER TYPE "public"."notification_type" ADD VALUE 'year_recap_ready';--> statement-breakpoint
CREATE TABLE "user_year_recap_pushes" (
	"user_id" text NOT NULL,
	"recap_year" integer NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_year_recap_pushes_user_id_recap_year_pk" PRIMARY KEY("user_id","recap_year")
);
--> statement-breakpoint
ALTER TABLE "user_year_recap_pushes" ADD CONSTRAINT "user_year_recap_pushes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
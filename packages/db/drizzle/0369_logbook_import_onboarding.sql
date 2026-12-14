ALTER TYPE "public"."notification_type" ADD VALUE 'logbook_import_arrived';--> statement-breakpoint
CREATE TABLE "user_logbook_imports" (
	"user_id" text NOT NULL,
	"board_type" text NOT NULL,
	"arrival_notified_at" timestamp with time zone,
	"arrival_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_logbook_imports_user_id_board_type_pk" PRIMARY KEY("user_id","board_type")
);
--> statement-breakpoint
ALTER TABLE "user_profiles" ADD COLUMN "logbook_import_offer_shown_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user_profiles" ADD COLUMN "logbook_import_offer_outcome" text;--> statement-breakpoint
ALTER TABLE "user_logbook_imports" ADD CONSTRAINT "user_logbook_imports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
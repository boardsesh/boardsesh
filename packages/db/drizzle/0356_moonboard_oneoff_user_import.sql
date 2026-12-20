CREATE TABLE "moonboard_import_jobs" (
	"user_id" text NOT NULL,
	"account_id" text NOT NULL,
	"credential_version" text NOT NULL,
	"request_id" text NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"owner" text,
	"lease_until" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"retry_at" timestamp with time zone,
	"last_error" text,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "moonboard_import_jobs_user_id_account_id_pk" PRIMARY KEY("user_id","account_id"),
	CONSTRAINT "moonboard_import_jobs_status_check" CHECK ("moonboard_import_jobs"."status" IN ('pending', 'running', 'retryable', 'needs-attention', 'cancelled', 'complete')),
	CONSTRAINT "moonboard_import_jobs_attempts_check" CHECK ("moonboard_import_jobs"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "moonboard_logbook_entries" (
	"user_id" text NOT NULL,
	"account_id" text NOT NULL,
	"entry_id" text NOT NULL,
	"tick_uuid" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "moonboard_logbook_entries_user_id_account_id_entry_id_pk" PRIMARY KEY("user_id","account_id","entry_id")
);
--> statement-breakpoint
ALTER TABLE "moonboard_import_jobs" ADD CONSTRAINT "moonboard_import_jobs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moonboard_logbook_entries" ADD CONSTRAINT "moonboard_logbook_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "moonboard_jobs_pending_idx" ON "moonboard_import_jobs" USING btree ("status","retry_at");--> statement-breakpoint
CREATE INDEX "moonboard_entries_tick_idx" ON "moonboard_logbook_entries" USING btree ("tick_uuid");
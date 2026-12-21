ALTER TYPE "public"."tick_origin" ADD VALUE 'comp';--> statement-breakpoint
CREATE TABLE "comp_logbook_ticks" (
	"tick_uuid" text PRIMARY KEY NOT NULL,
	"entrant_id" bigint NOT NULL,
	"rung_id" bigint NOT NULL,
	"user_id" text NOT NULL,
	"recorded_by" text,
	"content_stamp" timestamp NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "comp_logbook_ticks" ADD CONSTRAINT "comp_logbook_ticks_entrant_id_comp_entrants_id_fk" FOREIGN KEY ("entrant_id") REFERENCES "public"."comp_entrants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comp_logbook_ticks" ADD CONSTRAINT "comp_logbook_ticks_rung_id_comp_rungs_id_fk" FOREIGN KEY ("rung_id") REFERENCES "public"."comp_rungs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comp_logbook_ticks" ADD CONSTRAINT "comp_logbook_ticks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comp_logbook_ticks" ADD CONSTRAINT "comp_logbook_ticks_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "comp_logbook_ticks_entrant_rung_idx" ON "comp_logbook_ticks" USING btree ("entrant_id","rung_id");--> statement-breakpoint
CREATE INDEX "comp_logbook_ticks_user_idx" ON "comp_logbook_ticks" USING btree ("user_id");
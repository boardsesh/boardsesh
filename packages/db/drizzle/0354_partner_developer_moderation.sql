CREATE TABLE "partner_app_registrations" (
	"client_id" text PRIMARY KEY NOT NULL,
	"developer_user_id" text NOT NULL,
	"registered_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "partner_app_suspension_audit" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"owner_user_id" text,
	"action" text NOT NULL,
	"actor_user_id" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_app_suspension_audit_action" CHECK ("partner_app_suspension_audit"."action" IN ('suspend', 'unsuspend'))
);
--> statement-breakpoint
CREATE TABLE "partner_developer_bans" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"reason" text NOT NULL,
	"banned_by" text NOT NULL,
	"banned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lifted_at" timestamp with time zone,
	"lifted_by" text,
	"lift_reason" text,
	CONSTRAINT "partner_developer_bans_lift_complete" CHECK (("partner_developer_bans"."lifted_at" IS NULL) = ("partner_developer_bans"."lifted_by" IS NULL) AND ("partner_developer_bans"."lifted_at" IS NULL) = ("partner_developer_bans"."lift_reason" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "partner_app_registrations" ADD CONSTRAINT "partner_app_registrations_developer_user_id_users_id_fk" FOREIGN KEY ("developer_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_developer_bans" ADD CONSTRAINT "partner_developer_bans_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "partner_app_registrations_developer_idx" ON "partner_app_registrations" USING btree ("developer_user_id","registered_at");--> statement-breakpoint
CREATE INDEX "partner_app_suspension_audit_client_history_idx" ON "partner_app_suspension_audit" USING btree ("client_id","created_at");--> statement-breakpoint
CREATE INDEX "partner_app_suspension_audit_owner_idx" ON "partner_app_suspension_audit" USING btree ("owner_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "partner_developer_bans_in_force_idx" ON "partner_developer_bans" USING btree ("user_id") WHERE "partner_developer_bans"."lifted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "partner_developer_bans_user_history_idx" ON "partner_developer_bans" USING btree ("user_id","banned_at");
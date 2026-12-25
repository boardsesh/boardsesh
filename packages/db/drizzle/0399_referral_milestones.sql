ALTER TYPE "public"."notification_type" ADD VALUE 'referral_milestone';--> statement-breakpoint
CREATE TABLE "referral_accounts" (
	"user_id" text PRIMARY KEY NOT NULL,
	"username" text,
	"generated_name" text,
	"short_name" text,
	"reminders" boolean DEFAULT false NOT NULL,
	"celebrations" boolean DEFAULT false NOT NULL,
	"credited" boolean DEFAULT false NOT NULL,
	"dismissed" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "referral_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"items" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"queued_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "referral_bonuses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deal_id" uuid NOT NULL,
	"rule_id" uuid NOT NULL,
	"occurrence" integer NOT NULL,
	"amount_cents" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"below_target" boolean DEFAULT false NOT NULL,
	"reason" text,
	"reference" text,
	"paid_at" timestamp with time zone,
	CONSTRAINT "referral_payment_details" CHECK ("referral_bonuses"."status" <> 'paid' or ("referral_bonuses"."reference" is not null and "referral_bonuses"."paid_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "referral_deals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text,
	"instagram" text NOT NULL,
	"name" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"currency" text NOT NULL,
	"budget_cents" integer NOT NULL,
	"rules" jsonb NOT NULL,
	"apple_page_id" uuid,
	CONSTRAINT "referral_positive_budget" CHECK ("referral_deals"."budget_cents" > 0 and "referral_deals"."ends_at" > "referral_deals"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "referral_names" (
	"name" text PRIMARY KEY NOT NULL,
	"user_id" text,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referral_name_format" CHECK ("referral_names"."name" ~ '^[a-z0-9]{1,32}$')
);
--> statement-breakpoint
CREATE TABLE "referral_progress" (
	"user_id" text PRIMARY KEY NOT NULL,
	"stages" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "referral_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_id" text,
	"referred_user_id" text,
	"deal_id" uuid NOT NULL,
	"bonus_id" uuid,
	"action" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "referrals" (
	"user_id" text PRIMARY KEY NOT NULL,
	"referrer_id" text NOT NULL,
	"deal_id" uuid,
	"signed_up_at" timestamp with time zone NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"activated_at" timestamp with time zone,
	"retained_at" timestamp with time zone,
	"excluded" boolean DEFAULT false NOT NULL,
	"needs_review" boolean DEFAULT false NOT NULL,
	"check_after" timestamp with time zone DEFAULT now(),
	CONSTRAINT "no_self_referrals" CHECK ("referrals"."user_id" <> "referrals"."referrer_id")
);
--> statement-breakpoint
ALTER TABLE "referral_accounts" ADD CONSTRAINT "referral_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_alerts" ADD CONSTRAINT "referral_alerts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_bonuses" ADD CONSTRAINT "referral_bonuses_deal_id_referral_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."referral_deals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_deals" ADD CONSTRAINT "referral_deals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_names" ADD CONSTRAINT "referral_names_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_progress" ADD CONSTRAINT "referral_progress_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_reviews" ADD CONSTRAINT "referral_reviews_admin_id_users_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_reviews" ADD CONSTRAINT "referral_reviews_referred_user_id_users_id_fk" FOREIGN KEY ("referred_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_reviews" ADD CONSTRAINT "referral_reviews_deal_id_referral_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."referral_deals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_reviews" ADD CONSTRAINT "referral_reviews_bonus_id_referral_bonuses_id_fk" FOREIGN KEY ("bonus_id") REFERENCES "public"."referral_bonuses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_referrer_id_users_id_fk" FOREIGN KEY ("referrer_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_deal_id_referral_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."referral_deals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "referral_alerts_due" ON "referral_alerts" USING btree ("created_at") WHERE "referral_alerts"."queued_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "referral_occurrence" ON "referral_bonuses" USING btree ("deal_id","rule_id","occurrence");--> statement-breakpoint
CREATE INDEX "referral_deals_owner_idx" ON "referral_deals" USING btree ("user_id","starts_at");--> statement-breakpoint
CREATE INDEX "referral_deals_creator_idx" ON "referral_deals" USING btree ("instagram","starts_at");--> statement-breakpoint
CREATE INDEX "referral_names_owner_idx" ON "referral_names" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "referral_audit_deal" ON "referral_reviews" USING btree ("deal_id");--> statement-breakpoint
CREATE INDEX "referrals_by_owner" ON "referrals" USING btree ("referrer_id","deal_id");--> statement-breakpoint
CREATE INDEX "referrals_by_deal" ON "referrals" USING btree ("deal_id");--> statement-breakpoint
CREATE INDEX "referrals_due" ON "referrals" USING btree ("check_after");--> statement-breakpoint
CREATE INDEX "board_climb_events_climber_time_idx" ON "board_climb_events" USING btree ("user_id","confirmed_at") WHERE "board_climb_events"."source" = 'boardsesh' AND "board_climb_events"."user_id" IS NOT NULL;
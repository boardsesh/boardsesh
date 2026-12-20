CREATE TABLE "partner_developer_email_vouches" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"email_digest" text NOT NULL,
	"previous_proof" text NOT NULL,
	"actor_user_id" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_developer_email_vouches_previous_proof" CHECK ("partner_developer_email_vouches"."previous_proof" IN ('none', 'requested', 'other_address'))
);
--> statement-breakpoint
ALTER TABLE "partner_developer_emails" ALTER COLUMN "requested_at" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "partner_developer_email_vouches_user_history_idx" ON "partner_developer_email_vouches" USING btree ("user_id","created_at");
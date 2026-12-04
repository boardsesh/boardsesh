CREATE TABLE "partner_developer_email_sends" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"recipient_hash" text NOT NULL,
	"address_hash" text NOT NULL,
	"domain_hash" text NOT NULL,
	"network_hash" text,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_developer_email_sends_recipient_hash" CHECK ("partner_developer_email_sends"."recipient_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "partner_developer_email_sends_address_hash" CHECK ("partner_developer_email_sends"."address_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "partner_developer_email_sends_domain_hash" CHECK ("partner_developer_email_sends"."domain_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "partner_developer_email_sends_network_hash" CHECK ("partner_developer_email_sends"."network_hash" IS NULL OR "partner_developer_email_sends"."network_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE INDEX "partner_developer_email_sends_recipient_idx" ON "partner_developer_email_sends" USING btree ("recipient_hash","sent_at");--> statement-breakpoint
CREATE INDEX "partner_developer_email_sends_address_idx" ON "partner_developer_email_sends" USING btree ("address_hash","sent_at");--> statement-breakpoint
CREATE INDEX "partner_developer_email_sends_domain_idx" ON "partner_developer_email_sends" USING btree ("domain_hash","sent_at");--> statement-breakpoint
CREATE INDEX "partner_developer_email_sends_network_idx" ON "partner_developer_email_sends" USING btree ("network_hash","sent_at");--> statement-breakpoint
CREATE INDEX "partner_developer_email_sends_sent_at_idx" ON "partner_developer_email_sends" USING btree ("sent_at");
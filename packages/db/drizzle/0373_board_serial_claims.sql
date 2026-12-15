CREATE TABLE "board_serial_claims" (
	"uuid" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"gym_id" bigint,
	"board_id" bigint,
	"claimant_id" text,
	"serial_number" text,
	"has_photo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"reviewed_by" text,
	"reviewed_at" timestamp,
	CONSTRAINT "board_serial_claims_serial_pending" CHECK (("board_serial_claims"."reviewed_at" IS NULL) = ("board_serial_claims"."serial_number" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "board_serial_claims" ADD CONSTRAINT "board_serial_claims_gym_id_gyms_id_fk" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_serial_claims" ADD CONSTRAINT "board_serial_claims_board_id_user_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."user_boards"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_serial_claims" ADD CONSTRAINT "board_serial_claims_claimant_id_users_id_fk" FOREIGN KEY ("claimant_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_serial_claims" ADD CONSTRAINT "board_serial_claims_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "board_serial_claims_one_pending" ON "board_serial_claims" USING btree ("gym_id","board_id","claimant_id") WHERE "board_serial_claims"."reviewed_at" IS NULL;--> statement-breakpoint
CREATE INDEX "board_serial_claims_pending" ON "board_serial_claims" USING btree ("created_at") WHERE "board_serial_claims"."reviewed_at" IS NULL;
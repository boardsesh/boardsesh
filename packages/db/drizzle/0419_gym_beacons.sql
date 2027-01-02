CREATE TABLE "gym_beacons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"gym_id" bigint NOT NULL,
	"board_id" bigint,
	"kind" text NOT NULL,
	"identity" varchar(64) NOT NULL,
	"device_name" varchar(64),
	"added_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gym_beacons" ADD CONSTRAINT "gym_beacons_gym_id_gyms_id_fk" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gym_beacons" ADD CONSTRAINT "gym_beacons_board_id_user_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."user_boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gym_beacons" ADD CONSTRAINT "gym_beacons_added_by_user_id_users_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "gym_beacons_gym_identity_idx" ON "gym_beacons" USING btree ("gym_id","kind","identity");--> statement-breakpoint
CREATE INDEX "gym_beacons_board_idx" ON "gym_beacons" USING btree ("board_id");
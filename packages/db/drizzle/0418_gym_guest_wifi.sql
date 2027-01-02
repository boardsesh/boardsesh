CREATE TABLE "gym_guest_wifi" (
	"gym_id" bigint PRIMARY KEY NOT NULL,
	"ssid" text NOT NULL,
	"password_access" text NOT NULL,
	"password_encrypted" text,
	"saved_by" text,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gym_guest_wifi_ssid_check" CHECK (octet_length("gym_guest_wifi"."ssid") BETWEEN 1 AND 32),
	CONSTRAINT "gym_guest_wifi_access_check" CHECK ("gym_guest_wifi"."password_access" IN ('open', 'shared', 'ask_staff')),
	CONSTRAINT "gym_guest_wifi_password_check" CHECK (("gym_guest_wifi"."password_access" = 'shared') = ("gym_guest_wifi"."password_encrypted" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "gym_guest_wifi" ADD CONSTRAINT "gym_guest_wifi_gym_id_gyms_id_fk" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gym_guest_wifi" ADD CONSTRAINT "gym_guest_wifi_saved_by_users_id_fk" FOREIGN KEY ("saved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
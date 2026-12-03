CREATE TABLE "moonboard_list_item_receipts" (
	"user_id" text NOT NULL,
	"account_id" text NOT NULL,
	"list_item_id" text NOT NULL,
	"list_id" text NOT NULL,
	"climb_uuid" text NOT NULL,
	"angle" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "moonboard_list_item_receipts_user_id_account_id_list_item_id_pk" PRIMARY KEY("user_id","account_id","list_item_id")
);
--> statement-breakpoint
CREATE TABLE "moonboard_list_receipts" (
	"user_id" text NOT NULL,
	"account_id" text NOT NULL,
	"list_id" text NOT NULL,
	"playlist_uuid" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "moonboard_list_receipts_user_id_account_id_list_id_pk" PRIMARY KEY("user_id","account_id","list_id")
);
--> statement-breakpoint
ALTER TABLE "moonboard_list_item_receipts" ADD CONSTRAINT "moonboard_list_item_receipts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moonboard_list_receipts" ADD CONSTRAINT "moonboard_list_receipts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
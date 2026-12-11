CREATE TABLE "native_release_policies" (
	"platform" varchar(10) NOT NULL,
	"native_version" varchar(50) NOT NULL,
	"bad" boolean DEFAULT false NOT NULL,
	"first_fixed_version" varchar(50),
	"reason" varchar(1000),
	"set_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "native_release_policies_platform_native_version_pk" PRIMARY KEY("platform","native_version"),
	CONSTRAINT "native_release_policies_platform_check" CHECK ("native_release_policies"."platform" IN ('ios', 'android')),
	CONSTRAINT "native_release_policies_native_version_check" CHECK ("native_release_policies"."native_version" ~ '^(0|[1-9][0-9]*)[.](0|[1-9][0-9]*)[.](0|[1-9][0-9]*)$'),
	CONSTRAINT "native_release_policies_fixed_version_check" CHECK ("native_release_policies"."first_fixed_version" IS NULL OR "native_release_policies"."first_fixed_version" ~ '^(0|[1-9][0-9]*)[.](0|[1-9][0-9]*)[.](0|[1-9][0-9]*)$')
);
--> statement-breakpoint
ALTER TABLE "native_release_policies" ADD CONSTRAINT "native_release_policies_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
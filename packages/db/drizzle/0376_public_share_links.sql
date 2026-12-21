CREATE TABLE "public_share_links" (
	"code" text PRIMARY KEY NOT NULL,
	"target" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "public_share_links_target_unique" UNIQUE("target")
);

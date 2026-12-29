-- One `cv` for all documents of a space per version (their answers hold what they link to, reference and show), in place of
-- one per document.
CREATE TABLE "content_versions" (
	"space_id" uuid NOT NULL,
	"version" text NOT NULL,
	"changed_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "content_versions_space_id_version_pk" PRIMARY KEY("space_id","version"),
	CONSTRAINT "content_versions_version_check" CHECK ("content_versions"."version" in ('draft', 'published'))
);
--> statement-breakpoint
ALTER TABLE "content_versions" ADD CONSTRAINT "content_versions_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Every space starts under a new `cv`: caches ask again once after the upgrade, and no answer from before it is reused.
INSERT INTO "content_versions" ("space_id", "version", "changed_at")
SELECT "id", "version", now() FROM "spaces" CROSS JOIN (VALUES ('draft'), ('published')) AS "versions" ("version");

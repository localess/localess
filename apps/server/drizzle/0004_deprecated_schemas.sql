ALTER TABLE "schemas" ADD COLUMN "deprecated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "schemas" ADD COLUMN "deprecated_description" text;--> statement-breakpoint
-- The placeholders of a preview URL are {locale} and {slug}, now the document's full slug (it was its last part). A URL is
-- rewritten where it opens the same page: {parentSlug}/{slug} and {fullSlug} are {slug}, and one that ends in
-- {locale/}{fullSlug} needs neither. The others are left for someone to edit.
UPDATE "space_environments" SET "url" = replace(
	regexp_replace(replace("url", '{parentSlug}/{slug}', '{fullSlug}'), '^([^{}]*)\{locale/\}\{fullSlug\}$', '\1'),
	'{fullSlug}', '{slug}'
) WHERE "url" LIKE '%{parentSlug}/{slug}%' OR "url" LIKE '%{fullSlug}%';

ALTER TABLE "schemas" ADD COLUMN "deprecated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "schemas" ADD COLUMN "deprecated_description" text;--> statement-breakpoint
-- The placeholders of a preview URL are {locale} and {slug}, now the document's full slug (it was its last part). A URL is
-- rewritten where it opens the same page: {parentSlug}/{slug} and {fullSlug} are {slug}, and one that ends in
-- {locale/}{fullSlug} needs neither. The others are left for someone to edit.
UPDATE "space_environments" SET "url" = replace(
	regexp_replace(replace("url", '{parentSlug}/{slug}', '{fullSlug}'), '^([^{}]*)\{locale/\}\{fullSlug\}$', '\1'),
	'{fullSlug}', '{slug}'
) WHERE "url" LIKE '%{parentSlug}/{slug}%' OR "url" LIKE '%{fullSlug}%';--> statement-breakpoint
-- A display name has no spaces around it, which a save or a push of 5.4 refuses: 5.3 took them from a push and from
-- Firebase. The characters are those of JavaScript's `trim`.
UPDATE "schemas" SET "display_name" = btrim("display_name", E' \t\n\u000b\f\r\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff')
	WHERE "display_name" IS NOT NULL;--> statement-breakpoint
UPDATE "schemas" SET "fields" = (
	SELECT jsonb_agg(CASE WHEN jsonb_typeof("field"->'displayName') = 'string'
		THEN jsonb_set("field", '{displayName}', to_jsonb(btrim("field"->>'displayName', E' \t\n\u000b\f\r\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff')))
		ELSE "field" END ORDER BY "position")
	FROM jsonb_array_elements("fields") WITH ORDINALITY AS "it"("field", "position")
) WHERE "fields" <> '[]'::jsonb;

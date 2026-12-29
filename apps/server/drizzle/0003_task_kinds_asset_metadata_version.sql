-- The zip exports and imports are gone: their tasks go, whatever their status, with their logs (cascade). Their stored
-- files are queued for the storage sweeper first, under the task's id: no asset has it, so nothing owns them.
INSERT INTO "storage_deletions" ("prefix", "space_id", "asset_id")
SELECT 'spaces/' || "space_id" || '/tasks/' || "id" || '/', "space_id", "id" FROM "tasks"
WHERE "kind" IN ('schema_export', 'schema_import', 'translation_export')
	OR ("kind" = 'translation_import' AND "params"->>'type' IS DISTINCT FROM 'translation-json-flat')
ON CONFLICT ("prefix") DO NOTHING;--> statement-breakpoint
-- Metadata is read again by the server itself (assets.metadata_version) and Translate Locale is run by the browser, step
-- by step: their tasks go too; they have no files.
DELETE FROM "tasks"
WHERE "kind" IN ('schema_export', 'schema_import', 'translation_export', 'asset_regen_metadata', 'translation_translate')
	OR ("kind" = 'translation_import' AND "params"->>'type' IS DISTINCT FROM 'translation-json-flat');--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_kind_check";--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "metadata_version" integer;--> statement-breakpoint
-- Extraction has not changed since 5.0.0: what an upload read is version 1. Not marked, so read once in the background:
-- assets from Firebase (they may keep the metadata Firebase had read) and those without metadata.
UPDATE "assets" SET "metadata_version" = 1
WHERE "metadata" IS NOT NULL AND "legacy_id" IS NULL AND ("type" LIKE 'image/%' OR "type" LIKE 'video/%');--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_kind_check" CHECK ("tasks"."kind" in ('translation_import'));

-- The zip exports and imports are gone: their tasks go, whatever their status, with their logs (cascade). Their stored
-- files are queued for the storage sweeper first, under the task's id: no asset has it, so nothing owns them.
INSERT INTO "storage_deletions" ("prefix", "space_id", "asset_id")
SELECT 'spaces/' || "space_id" || '/tasks/' || "id" || '/', "space_id", "id" FROM "tasks"
WHERE "kind" IN ('schema_export', 'schema_import', 'translation_export')
	OR ("kind" = 'translation_import' AND "params"->>'type' IS DISTINCT FROM 'translation-json-flat')
ON CONFLICT ("prefix") DO NOTHING;--> statement-breakpoint
DELETE FROM "tasks"
WHERE "kind" IN ('schema_export', 'schema_import', 'translation_export')
	OR ("kind" = 'translation_import' AND "params"->>'type' IS DISTINCT FROM 'translation-json-flat');--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_kind_check";--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_kind_check" CHECK ("tasks"."kind" in ('asset_regen_metadata', 'translation_import', 'translation_translate'));
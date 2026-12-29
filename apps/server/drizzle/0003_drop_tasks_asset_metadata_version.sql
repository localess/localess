-- The background tasks are gone, with their history: exports download directly, a translation import runs in its request,
-- Translate Locale in the browser, and metadata is read again by the server itself (assets.metadata_version). The files of
-- the exports and imports are queued for the storage sweeper first, under the task's id: no asset has it, so nothing owns
-- them. The other two kinds have no files.
INSERT INTO "storage_deletions" ("prefix", "space_id", "asset_id")
SELECT 'spaces/' || "space_id" || '/tasks/' || "id" || '/', "space_id", "id" FROM "tasks"
WHERE "kind" NOT IN ('asset_regen_metadata', 'translation_translate')
ON CONFLICT ("prefix") DO NOTHING;--> statement-breakpoint
DROP TABLE "task_logs" CASCADE;--> statement-breakpoint
DROP TABLE "tasks" CASCADE;--> statement-breakpoint
-- What the server does by itself: one row per job, with the time of its next run. The first instance there claims it.
CREATE TABLE "background_jobs" (
	"name" text PRIMARY KEY NOT NULL,
	"next_run_at" timestamp with time zone NOT NULL,
	"claimed_by" uuid NOT NULL,
	"last_started_at" timestamp with time zone NOT NULL,
	"last_finished_at" timestamp with time zone,
	"last_error" text
);--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "metadata_version" integer;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "metadata_tries" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Extraction has not changed since 5.0.0: what an upload read is version 1. Not marked, so read once in the background:
-- assets from Firebase (they may keep the metadata Firebase had read) and those without metadata.
UPDATE "assets" SET "metadata_version" = 1
WHERE "metadata" IS NOT NULL AND "legacy_id" IS NULL AND ("type" LIKE 'image/%' OR "type" LIKE 'video/%');

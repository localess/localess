ALTER TABLE "schemas" ADD COLUMN "deprecated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "schemas" ADD COLUMN "deprecated_description" text;
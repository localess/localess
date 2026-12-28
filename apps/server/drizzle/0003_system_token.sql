ALTER TABLE "tokens" ADD COLUMN "system" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "tokens_system_idx" ON "tokens" USING btree ("space_id") WHERE "tokens"."system";--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_system_check" CHECK (not "tokens"."system" or "tokens"."type" = 'preview');
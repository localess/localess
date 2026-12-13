-- Webhook secrets and header values are encrypted with the secret key: a delivery whose values this server can't
-- decrypt (the key changed) sends nothing and is logged as a SECRET failure.
ALTER TABLE "webhook_logs" DROP CONSTRAINT "webhook_logs_error_type_check";--> statement-breakpoint
ALTER TABLE "webhook_logs" ADD CONSTRAINT "webhook_logs_error_type_check" CHECK ("webhook_logs"."error_type" in ('TIMEOUT', 'NETWORK', 'HTTP', 'SECRET'));
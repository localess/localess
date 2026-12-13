-- Google and Microsoft sign-in were removed from the community edition in 5.0.0: their links go, and so do the sessions
-- of the users who can no longer sign in (no password). An admin gives them one with a password reset link.
DROP TABLE "user_identities" CASCADE;--> statement-breakpoint
DELETE FROM "sessions" WHERE "user_id" NOT IN (SELECT "user_id" FROM "user_credentials");

ALTER TABLE "invites" ADD COLUMN "expires_at" timestamp;--> statement-breakpoint
ALTER TABLE "invites" ADD COLUMN "any_email" boolean;--> statement-breakpoint
-- What is open now was sent under the old rules: whoever has the link can use it, for fourteen more days.
UPDATE "invites" SET "expires_at" = (now() AT TIME ZONE 'UTC') + interval '14 days', "any_email" = true WHERE "accepted_at" IS NULL;
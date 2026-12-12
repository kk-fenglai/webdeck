ALTER TABLE "users" ADD COLUMN "lang" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "pending_email" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "pending_email_hash" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "pending_email_expires" timestamp;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_pending_email_hash_unique" UNIQUE("pending_email_hash");
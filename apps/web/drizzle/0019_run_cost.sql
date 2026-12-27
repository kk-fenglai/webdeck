ALTER TABLE "generations" ADD COLUMN "cache_read_tokens" integer;--> statement-breakpoint
ALTER TABLE "generations" ADD COLUMN "cache_write_tokens" integer;--> statement-breakpoint
ALTER TABLE "generations" ADD COLUMN "cost_micros" integer;
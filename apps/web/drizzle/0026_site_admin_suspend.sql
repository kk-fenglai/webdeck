CREATE TABLE IF NOT EXISTS "site_admin_logs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"actor_user_id" text NOT NULL,
	"actor_email" text NOT NULL,
	"action" text NOT NULL,
	"target_user_id" text NOT NULL,
	"target_email" text,
	"reason" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "site_admin_logs_action" CHECK ("site_admin_logs"."action" in ('suspend', 'restore')),
	CONSTRAINT "site_admin_logs_reason" CHECK (btrim("site_admin_logs"."reason") <> '')
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "suspended_at" timestamp;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "suspended_reason" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "suspended_by" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "site_admin_logs_created" ON "site_admin_logs" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "site_admin_logs_target" ON "site_admin_logs" USING btree ("target_user_id","id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "users_suspended_at" ON "users" USING btree ("suspended_at") WHERE "users"."suspended_at" is not null;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "site_admin_logs_append_only"() RETURNS trigger AS $$
BEGIN
	RAISE EXCEPTION 'site_admin_logs is append-only: % is not allowed', TG_OP USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS "site_admin_logs_no_update_delete" ON "site_admin_logs";--> statement-breakpoint
CREATE TRIGGER "site_admin_logs_no_update_delete"
BEFORE UPDATE OR DELETE ON "site_admin_logs"
FOR EACH ROW EXECUTE FUNCTION "site_admin_logs_append_only"();--> statement-breakpoint
DROP TRIGGER IF EXISTS "site_admin_logs_no_truncate" ON "site_admin_logs";--> statement-breakpoint
CREATE TRIGGER "site_admin_logs_no_truncate"
BEFORE TRUNCATE ON "site_admin_logs"
FOR EACH STATEMENT EXECUTE FUNCTION "site_admin_logs_append_only"();
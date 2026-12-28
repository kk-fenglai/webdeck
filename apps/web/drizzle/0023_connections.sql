CREATE TABLE "connection_secrets" (
	"hash" text PRIMARY KEY NOT NULL,
	"connection_id" text NOT NULL,
	"kind" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"used_at" timestamp,
	"redirect_uri" text,
	"challenge" text
);
--> statement-breakpoint
CREATE TABLE "connections" (
	"id" text PRIMARY KEY NOT NULL,
	"member_id" text NOT NULL,
	"session_version" integer NOT NULL,
	"client_id" text NOT NULL,
	"app" text NOT NULL,
	"resource" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"last_used_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "connection_secrets" ADD CONSTRAINT "connection_secrets_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "connection_secrets_connection" ON "connection_secrets" USING btree ("connection_id");--> statement-breakpoint
CREATE INDEX "connection_secrets_expires" ON "connection_secrets" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "connections_member" ON "connections" USING btree ("member_id");
CREATE TABLE "page_responses" (
	"id" text PRIMARY KEY NOT NULL,
	"deck_id" text NOT NULL,
	"version" integer NOT NULL,
	"name" text NOT NULL,
	"answers" jsonb NOT NULL,
	"ip_hash" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "page_responses" ADD CONSTRAINT "page_responses_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "page_responses_deck_created" ON "page_responses" USING btree ("deck_id","created_at");
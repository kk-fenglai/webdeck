CREATE TABLE "page_images" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"deck_id" text NOT NULL,
	"key" text NOT NULL,
	"mime" text NOT NULL,
	"source" text NOT NULL,
	"prompt" text,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "decks" ADD COLUMN "locked_by" text;--> statement-breakpoint
ALTER TABLE "decks" ADD COLUMN "locked_until" timestamp;--> statement-breakpoint
ALTER TABLE "page_images" ADD CONSTRAINT "page_images_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_images" ADD CONSTRAINT "page_images_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "page_images_org_created" ON "page_images" USING btree ("org_id","created_at");--> statement-breakpoint
ALTER TABLE "decks" ADD CONSTRAINT "decks_locked_by_users_id_fk" FOREIGN KEY ("locked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
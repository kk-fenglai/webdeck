CREATE TABLE "blobs" (
	"key" text PRIMARY KEY NOT NULL,
	"mime" text,
	"data" text NOT NULL,
	"size" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deck_translations" (
	"id" text PRIMARY KEY NOT NULL,
	"deck_id" text NOT NULL,
	"lang" text NOT NULL,
	"markdown" text NOT NULL,
	"source_version_id" text,
	"stale" boolean DEFAULT false NOT NULL,
	"provider" text,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "generations" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"deck_id" text,
	"user_id" text,
	"kind" text NOT NULL,
	"input" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"model" text,
	"input_tokens" integer,
	"output_tokens" integer,
	"duration_ms" integer,
	"status" text NOT NULL,
	"error" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "glossary" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"term" text NOT NULL,
	"translations" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"note" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_files" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"mime" text,
	"size" integer DEFAULT 0 NOT NULL,
	"storage_key" text,
	"source_url" text,
	"pages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"page_count" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"error" text,
	"cards_extracted" integer DEFAULT 0 NOT NULL,
	"uploaded_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_cards" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"file_id" text,
	"model" text NOT NULL,
	"name" text NOT NULL,
	"category" text,
	"description" text,
	"specs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"price_range" jsonb,
	"moq" jsonb,
	"certs" jsonb,
	"lead_time" jsonb,
	"packing" jsonb,
	"images" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"approved" boolean DEFAULT false NOT NULL,
	"approved_by" text,
	"approved_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "publication_langs" (
	"id" text PRIMARY KEY NOT NULL,
	"publication_id" text NOT NULL,
	"lang" text NOT NULL,
	"html" text NOT NULL,
	"version" integer NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "deck_translations" ADD CONSTRAINT "deck_translations_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "glossary" ADD CONSTRAINT "glossary_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_files" ADD CONSTRAINT "knowledge_files_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_files" ADD CONSTRAINT "knowledge_files_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_cards" ADD CONSTRAINT "product_cards_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_cards" ADD CONSTRAINT "product_cards_file_id_knowledge_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."knowledge_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication_langs" ADD CONSTRAINT "publication_langs_publication_id_publications_id_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."publications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "deck_translations_deck_lang" ON "deck_translations" USING btree ("deck_id","lang");--> statement-breakpoint
CREATE INDEX "generations_org_created" ON "generations" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "glossary_org_term" ON "glossary" USING btree ("org_id","term");--> statement-breakpoint
CREATE INDEX "knowledge_files_org" ON "knowledge_files" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "product_cards_org" ON "product_cards" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "product_cards_file" ON "product_cards" USING btree ("file_id");--> statement-breakpoint
CREATE UNIQUE INDEX "publication_langs_pub_lang" ON "publication_langs" USING btree ("publication_id","lang");
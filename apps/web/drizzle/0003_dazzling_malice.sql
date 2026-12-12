CREATE TABLE "deck_charts" (
	"deck_id" text NOT NULL,
	"key" text NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "deck_charts_deck_id_key_pk" PRIMARY KEY("deck_id","key")
);
--> statement-breakpoint
CREATE TABLE "deck_messages" (
	"id" text PRIMARY KEY NOT NULL,
	"deck_id" text NOT NULL,
	"user_id" text,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"slide_index" integer,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deck_permissions" (
	"id" text PRIMARY KEY NOT NULL,
	"deck_id" text NOT NULL,
	"principal_kind" text NOT NULL,
	"principal_id" text NOT NULL,
	"level" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deck_sources" (
	"deck_id" text NOT NULL,
	"file_id" text NOT NULL,
	"added_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "deck_sources_deck_id_file_id_pk" PRIMARY KEY("deck_id","file_id")
);
--> statement-breakpoint
CREATE TABLE "deck_values" (
	"deck_id" text NOT NULL,
	"key" text NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "deck_values_deck_id_key_pk" PRIMARY KEY("deck_id","key")
);
--> statement-breakpoint
CREATE TABLE "department_members" (
	"department_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	CONSTRAINT "department_members_department_id_user_id_pk" PRIMARY KEY("department_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "departments" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"cadence" text DEFAULT 'weekly' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "space_settings" (
	"department_id" text PRIMARY KEY NOT NULL,
	"default_member_level" text DEFAULT 'view' NOT NULL,
	"allow_external_share" boolean DEFAULT true NOT NULL,
	"allow_download" boolean DEFAULT true NOT NULL,
	"watermark" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "deck_versions" ADD COLUMN "data" jsonb;--> statement-breakpoint
ALTER TABLE "decks" ADD COLUMN "kind" text DEFAULT 'proposal' NOT NULL;--> statement-breakpoint
ALTER TABLE "decks" ADD COLUMN "department_id" text;--> statement-breakpoint
ALTER TABLE "decks" ADD COLUMN "period" text;--> statement-breakpoint
ALTER TABLE "decks" ADD COLUMN "submitted_at" timestamp;--> statement-breakpoint
ALTER TABLE "decks" ADD COLUMN "visibility" text DEFAULT 'inherit' NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge_files" ADD COLUMN "purpose" text DEFAULT 'knowledge' NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge_files" ADD COLUMN "sheets" jsonb;--> statement-breakpoint
ALTER TABLE "deck_charts" ADD CONSTRAINT "deck_charts_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deck_messages" ADD CONSTRAINT "deck_messages_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deck_messages" ADD CONSTRAINT "deck_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deck_permissions" ADD CONSTRAINT "deck_permissions_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deck_sources" ADD CONSTRAINT "deck_sources_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deck_sources" ADD CONSTRAINT "deck_sources_file_id_knowledge_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."knowledge_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deck_values" ADD CONSTRAINT "deck_values_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_members" ADD CONSTRAINT "department_members_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_members" ADD CONSTRAINT "department_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "departments" ADD CONSTRAINT "departments_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_settings" ADD CONSTRAINT "space_settings_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deck_messages_deck_created" ON "deck_messages" USING btree ("deck_id","created_at");--> statement-breakpoint
CREATE INDEX "deck_permissions_deck" ON "deck_permissions" USING btree ("deck_id");--> statement-breakpoint
CREATE INDEX "departments_org" ON "departments" USING btree ("org_id");--> statement-breakpoint
ALTER TABLE "decks" ADD CONSTRAINT "decks_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE no action ON UPDATE no action;
CREATE TABLE "deck_activity" (
	"user_id" text NOT NULL,
	"deck_id" text NOT NULL,
	"last_opened_at" timestamp,
	"last_edited_at" timestamp,
	CONSTRAINT "deck_activity_user_id_deck_id_pk" PRIMARY KEY("user_id","deck_id")
);
--> statement-breakpoint
ALTER TABLE "deck_activity" ADD CONSTRAINT "deck_activity_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deck_activity" ADD CONSTRAINT "deck_activity_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "decks" ALTER COLUMN "kind" SET DEFAULT 'slides';--> statement-breakpoint
-- former proposals were open to the whole company; slides with no department keep that as visibility org
UPDATE "decks" SET "visibility" = 'org' WHERE "kind" = 'proposal' AND "department_id" IS NULL AND "visibility" = 'inherit';--> statement-breakpoint
UPDATE "decks" SET "kind" = 'slides' WHERE "kind" IN ('report', 'proposal');

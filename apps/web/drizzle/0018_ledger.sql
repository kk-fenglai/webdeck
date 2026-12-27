CREATE TABLE "balances" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"micros" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "balances_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "ledger" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"balance_id" bigint NOT NULL,
	"kind" text NOT NULL,
	"micros" bigint NOT NULL,
	"balance_after" bigint NOT NULL,
	"key" text NOT NULL,
	"reason" text NOT NULL,
	"ref" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_key_unique" UNIQUE("key"),
	CONSTRAINT "ledger_sign" CHECK (case "ledger"."kind" when 'topup' then "ledger"."micros" > 0 when 'refund' then "ledger"."micros" > 0 when 'charge' then "ledger"."micros" < 0 when 'adjustment' then "ledger"."micros" <> 0 else false end),
	CONSTRAINT "ledger_named" CHECK ("ledger"."key" <> '' and "ledger"."reason" <> '' and ("ledger"."kind" = 'adjustment' or coalesce("ledger"."ref", '') <> ''))
);
--> statement-breakpoint
ALTER TABLE "balances" ADD CONSTRAINT "balances_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger" ADD CONSTRAINT "ledger_balance_id_balances_id_fk" FOREIGN KEY ("balance_id") REFERENCES "public"."balances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ledger_balance" ON "ledger" USING btree ("balance_id","id");--> statement-breakpoint
CREATE FUNCTION "ledger_is_final"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION 'the ledger is only added to: put a mistake right with another entry';
END $$;--> statement-breakpoint
CREATE TRIGGER "ledger_is_final" BEFORE UPDATE OR DELETE ON "ledger" FOR EACH ROW EXECUTE FUNCTION "ledger_is_final"();--> statement-breakpoint
-- The one way to change a balance. Everything it does is one statement for the caller: all of it happens or none.
-- WD001: not enough balance. WD002: the key already names something else.
CREATE FUNCTION "post_to_ledger"(p_user text, p_kind text, p_micros bigint, p_key text, p_reason text, p_ref text, p_allow_negative boolean DEFAULT false, OUT entry_id bigint, OUT entry_after bigint, OUT repeated boolean) LANGUAGE plpgsql AS $$
DECLARE
	held "balances";
	old "ledger";
BEGIN
	-- makes the balance or locks it: from here on, whoever else wants this balance waits
	INSERT INTO "balances" ("user_id") VALUES (p_user)
		ON CONFLICT ("user_id") DO UPDATE SET "micros" = "balances"."micros" RETURNING * INTO held;
	SELECT * INTO old FROM "ledger" WHERE "key" = p_key;
	IF FOUND THEN
		IF (old."balance_id", old."kind", old."micros", old."ref") IS DISTINCT FROM (held."id", p_kind, p_micros, p_ref) THEN
			RAISE EXCEPTION 'this ledger key already names another entry' USING ERRCODE = 'WD002';
		END IF;
		entry_id := old."id"; entry_after := old."balance_after"; repeated := true;
		RETURN;
	END IF;
	entry_after := held."micros" + p_micros;
	IF p_micros < 0 AND entry_after < 0 AND NOT (p_kind = 'adjustment' AND p_allow_negative) THEN
		RAISE EXCEPTION 'not enough balance' USING ERRCODE = 'WD001';
	END IF;
	UPDATE "balances" SET "micros" = entry_after WHERE "id" = held."id";
	INSERT INTO "ledger" ("balance_id", "kind", "micros", "balance_after", "key", "reason", "ref")
		VALUES (held."id", p_kind, p_micros, entry_after, p_key, p_reason, p_ref) RETURNING "id" INTO entry_id;
	repeated := false;
END $$;--> statement-breakpoint
-- For whoever runs the site, by hand in the database's own console (docs/deploy-vercel.md). No code of the site calls it.
CREATE FUNCTION "adjust_balance"(p_email text, p_dollars numeric, p_reason text, p_name text, p_allow_negative boolean DEFAULT false, OUT account text, OUT changed_by numeric, OUT balance_after numeric, OUT already_done boolean) LANGUAGE plpgsql AS $$
DECLARE
	who text;
	done record;
BEGIN
	SELECT "id", "email" INTO who, account FROM "users" WHERE "email" = lower(trim(p_email));
	IF who IS NULL THEN RAISE EXCEPTION 'there is no account with this email'; END IF;
	IF p_dollars IS NULL OR p_dollars * 1000000 <> trunc(p_dollars * 1000000) THEN RAISE EXCEPTION 'at most six decimals'; END IF;
	IF coalesce(trim(p_name), '') = '' THEN RAISE EXCEPTION 'give this change a name of its own'; END IF;
	SELECT * INTO done FROM post_to_ledger(who, 'adjustment', (p_dollars * 1000000)::bigint, 'manual:' || trim(p_name), p_reason, NULL, p_allow_negative);
	changed_by := p_dollars; balance_after := round(done.entry_after / 1000000.0, 6); already_done := done.repeated;
END $$;

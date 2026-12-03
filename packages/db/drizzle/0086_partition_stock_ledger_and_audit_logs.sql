-- P4-20: partition stock_ledger and audit_logs by month (section 5).
-- drizzle-kit cannot express PARTITION BY itself, so this migration is
-- hand-written rather than generated — the schema snapshot was still
-- regenerated via `drizzle-kit generate --custom` so future `generate`
-- calls diff correctly from this point forward.
--
-- Postgres has no "ALTER TABLE ... PARTITION BY" — converting an existing,
-- populated table to a partitioned one means: rename the old table aside,
-- create a new partitioned table with the same shape, copy the data across,
-- then drop the old one. Both tables are small (low hundreds / tens of
-- thousands of rows as of this migration), so a single-transaction copy is
-- safe; a much larger table would need a batched backfill instead.
--
-- orders is deliberately NOT partitioned by this migration: 7 other tables
-- hold a foreign key into orders.id, and a partial unique index
-- (orders_table_occupancy_idx, "one open/held order per table") doesn't
-- include created_at — partitioning would either break that global
-- guarantee or require redesigning it and every dependent FK. Scoped out
-- as a documented gap (see docs/task-log.md#p4-20), not attempted here.

-- ============================================================
-- stock_ledger
-- ============================================================

ALTER TABLE "stock_ledger" RENAME TO "stock_ledger_old";
-- A table rename does NOT rename its indexes — rename these out of the
-- way too so the new partitioned table can reuse the original index
-- names (both get dropped anyway when stock_ledger_old is dropped below).
ALTER INDEX "stock_ledger_location_item_created_idx" RENAME TO "stock_ledger_old_location_item_created_idx";--> statement-breakpoint
ALTER INDEX "stock_ledger_branch_created_idx" RENAME TO "stock_ledger_old_branch_created_idx";--> statement-breakpoint

CREATE TABLE "stock_ledger" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"storage_location_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"movement_type" text NOT NULL,
	"quantity_delta" numeric(18, 6) NOT NULL,
	"transfer_group_id" uuid,
	"production_batch_id" uuid,
	"invoice_id" uuid,
	"batch_id" uuid,
	"unit_cost_minor" bigint,
	"currency" text,
	"note" text,
	"actor_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_ledger_id_created_at_pk" PRIMARY KEY ("id", "created_at")
) PARTITION BY RANGE ("created_at");
--> statement-breakpoint

ALTER TABLE "stock_ledger" ADD CONSTRAINT "stock_ledger_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_ledger" ADD CONSTRAINT "stock_ledger_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_ledger" ADD CONSTRAINT "stock_ledger_storage_location_id_storage_locations_id_fk" FOREIGN KEY ("storage_location_id") REFERENCES "public"."storage_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_ledger" ADD CONSTRAINT "stock_ledger_item_id_inventory_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inventory_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_ledger" ADD CONSTRAINT "stock_ledger_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_ledger" ADD CONSTRAINT "stock_ledger_batch_id_inventory_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."inventory_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_ledger" ADD CONSTRAINT "stock_ledger_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

CREATE INDEX "stock_ledger_location_item_created_idx" ON "stock_ledger" USING btree ("storage_location_id","item_id","created_at");--> statement-breakpoint
CREATE INDEX "stock_ledger_branch_created_idx" ON "stock_ledger" USING btree ("branch_id","created_at");--> statement-breakpoint

ALTER TABLE "stock_ledger" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "stock_ledger_tenant_isolation" ON "stock_ledger" AS PERMISSIVE FOR ALL TO public USING (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true') WITH CHECK (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true');--> statement-breakpoint

-- One partition per calendar month, covering stock_ledger_old's own real
-- data range plus a 3-month forward buffer (PartitionMaintenanceService
-- keeps extending this going forward so the buffer never runs out).
DO $$
DECLARE
	min_month date;
	max_month date;
	cur_month date;
	partition_name text;
BEGIN
	SELECT date_trunc('month', COALESCE(MIN(created_at), now()))::date
	INTO min_month
	FROM "stock_ledger_old";

	max_month := date_trunc('month', now())::date + interval '3 months';

	cur_month := min_month;
	WHILE cur_month <= max_month LOOP
		partition_name := 'stock_ledger_' || to_char(cur_month, 'YYYY_MM');
		IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname = partition_name) THEN
			EXECUTE format(
				'CREATE TABLE %I PARTITION OF stock_ledger FOR VALUES FROM (%L) TO (%L)',
				partition_name, cur_month, cur_month + interval '1 month'
			);
		END IF;
		cur_month := cur_month + interval '1 month';
	END LOOP;
END $$;
--> statement-breakpoint

INSERT INTO "stock_ledger" (
	"id", "restaurant_id", "branch_id", "storage_location_id", "item_id", "movement_type",
	"quantity_delta", "transfer_group_id", "production_batch_id", "invoice_id", "batch_id",
	"unit_cost_minor", "currency", "note", "actor_user_id", "created_at"
)
SELECT
	"id", "restaurant_id", "branch_id", "storage_location_id", "item_id", "movement_type",
	"quantity_delta", "transfer_group_id", "production_batch_id", "invoice_id", "batch_id",
	"unit_cost_minor", "currency", "note", "actor_user_id", "created_at"
FROM "stock_ledger_old";
--> statement-breakpoint

-- negative_stock_flags' FK into stock_ledger must become composite too
-- (the new primary key is (id, created_at), not id alone) — backfill the
-- new column from the row stock_ledger_old still has before dropping it.
ALTER TABLE "negative_stock_flags" ADD COLUMN "stock_ledger_created_at" timestamp with time zone;--> statement-breakpoint
UPDATE "negative_stock_flags" nsf
SET "stock_ledger_created_at" = sl."created_at"
FROM "stock_ledger_old" sl
WHERE sl."id" = nsf."stock_ledger_id";
--> statement-breakpoint
ALTER TABLE "negative_stock_flags" ALTER COLUMN "stock_ledger_created_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "negative_stock_flags" DROP CONSTRAINT "negative_stock_flags_stock_ledger_id_stock_ledger_id_fk";--> statement-breakpoint
ALTER TABLE "negative_stock_flags" ADD CONSTRAINT "negative_stock_flags_stock_ledger_fk" FOREIGN KEY ("stock_ledger_id","stock_ledger_created_at") REFERENCES "public"."stock_ledger"("id","created_at") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- Row-count sanity check before dropping the old table — abort the whole
-- migration (rolling back everything above) rather than silently losing
-- rows if the copy didn't match.
DO $$
DECLARE
	old_count bigint;
	new_count bigint;
BEGIN
	SELECT count(*) INTO old_count FROM "stock_ledger_old";
	SELECT count(*) INTO new_count FROM "stock_ledger";
	IF old_count <> new_count THEN
		RAISE EXCEPTION 'stock_ledger partition migration row-count mismatch: old=%, new=%', old_count, new_count;
	END IF;
END $$;
--> statement-breakpoint

DROP TABLE "stock_ledger_old";
--> statement-breakpoint

-- ============================================================
-- audit_logs
-- ============================================================

ALTER TABLE "audit_logs" RENAME TO "audit_logs_old";

CREATE TABLE "audit_logs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"branch_id" uuid,
	"actor_user_id" uuid,
	"device_id" uuid,
	"action" text NOT NULL,
	"target_type" text,
	"target_id" text,
	"metadata" jsonb,
	"acting_as_super_admin" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_logs_id_created_at_pk" PRIMARY KEY ("id", "created_at")
) PARTITION BY RANGE ("created_at");
--> statement-breakpoint

ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "audit_logs_tenant_isolation" ON "audit_logs" AS PERMISSIVE FOR ALL TO public USING (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true') WITH CHECK (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true');--> statement-breakpoint

DO $$
DECLARE
	min_month date;
	max_month date;
	cur_month date;
	partition_name text;
BEGIN
	SELECT date_trunc('month', COALESCE(MIN(created_at), now()))::date
	INTO min_month
	FROM "audit_logs_old";

	max_month := date_trunc('month', now())::date + interval '3 months';

	cur_month := min_month;
	WHILE cur_month <= max_month LOOP
		partition_name := 'audit_logs_' || to_char(cur_month, 'YYYY_MM');
		IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname = partition_name) THEN
			EXECUTE format(
				'CREATE TABLE %I PARTITION OF audit_logs FOR VALUES FROM (%L) TO (%L)',
				partition_name, cur_month, cur_month + interval '1 month'
			);
		END IF;
		cur_month := cur_month + interval '1 month';
	END LOOP;
END $$;
--> statement-breakpoint

INSERT INTO "audit_logs" (
	"id", "restaurant_id", "branch_id", "actor_user_id", "device_id", "action",
	"target_type", "target_id", "metadata", "acting_as_super_admin", "created_at"
)
SELECT
	"id", "restaurant_id", "branch_id", "actor_user_id", "device_id", "action",
	"target_type", "target_id", "metadata", "acting_as_super_admin", "created_at"
FROM "audit_logs_old";
--> statement-breakpoint

DO $$
DECLARE
	old_count bigint;
	new_count bigint;
BEGIN
	SELECT count(*) INTO old_count FROM "audit_logs_old";
	SELECT count(*) INTO new_count FROM "audit_logs";
	IF old_count <> new_count THEN
		RAISE EXCEPTION 'audit_logs partition migration row-count mismatch: old=%, new=%', old_count, new_count;
	END IF;
END $$;
--> statement-breakpoint

DROP TABLE "audit_logs_old";
